import * as fs from 'node:fs';
import path from 'node:path';
import {
  LOCAL_SETTINGS,
  spacesOf,
  syncAgentSettings,
  syncWorktreeBase,
  syncWorktreeHooks,
} from './agents.mjs';
import { cloneProjects } from './clone.mjs';
import { CONFIG, META } from './config.mjs';
import { atomic, stat, temporary } from './filesystem.mjs';
import { syncGuard } from './guard.mjs';
import {
  droppedSpaces,
  ignoredPaths,
  keptCheckouts,
  linkValue,
  matchesLink,
  inspectHome,
} from './preflight.mjs';
import { saveState, withLock } from './state.mjs';
import { checkedIgnore } from './ignore.mjs';
import { syncInstructions, updateHomeInstructions } from './instructions.mjs';
import { fail, note, report } from './report.mjs';
import { validationIssues } from './validate.mjs';

// Clones the projects of `repos` that are missing, and records each one
// that's there. It prints the result of each clone, unless `rows` is off.
// Returns the projects that are available, and each clone's result.
async function connectProjects(root, repos, state, conflicts, errors, rows) {
  const available = new Set();
  const missing = [];
  for (const [entry, spec] of repos) {
    if (conflicts.has(entry)) errors.push(conflicts.get(entry));
    else if (!stat(path.join(root, entry))) missing.push([entry, spec]);
    else {
      if (state.repos.get(entry)?.remote !== spec.remote) {
        state.repos.set(entry, { remote: spec.remote });
        saveState(root, state);
      }
      available.add(entry);
    }
  }
  // The fetch guard protects each checkout as soon as it lands, so one that
  // was cloned before an interruption is protected too.
  const clones = await cloneProjects(
    root,
    missing,
    (entry, spec) => {
      state.repos.set(entry, { remote: spec.remote });
      saveState(root, state);
      syncGuard(root, state);
      available.add(entry);
    },
    { rows },
  );
  return { available, clones };
}

// Creates the links whose checkouts are available, and returns the ones it
// created.
function connectLinks(root, links, state, available, conflicts, errors) {
  const created = [];
  for (const [entry, target] of links) {
    if (conflicts.has(entry)) {
      errors.push(conflicts.get(entry));
      continue;
    }
    // A link waits for its checkout.
    if (!available.has(target)) continue;
    const expected = linkValue(entry, target);
    const link = path.join(root, entry);
    if (!matchesLink(link, expected)) {
      temporary(path.join(root, META), '.staging-', (dir) => {
        const staged = path.join(dir, 'link');
        fs.symlinkSync(expected, staged);
        fs.renameSync(staged, link);
      });
      created.push(entry);
    }
    if (state.links.get(entry) !== expected) {
      state.links.set(entry, expected);
      saveState(root, state);
    }
  }
  return created;
}

// Removes the links that the layout no longer has, and returns them.
function removeObsoleteLinks(root, state, desired, errors, selected) {
  const removed = [];
  for (const [entry, value] of state.links) {
    if (desired.has(entry) || !selected(entry)) continue;
    const link = path.join(root, entry);
    if (matchesLink(link, value)) {
      fs.unlinkSync(link);
      removed.push(entry);
    } else if (stat(link)) {
      errors.push(
        `${entry}: obsolete path was changed locally. Inspect it before removing it`,
      );
      continue;
    }
    state.links.delete(entry);
    saveState(root, state);
  }
  return removed;
}

// Ultrahome never deletes checkouts. It forgets the ones the layout dropped
// once they're gone. Until then they stay ignored and guarded, and validate
// says how to delete them.
function forgetRemovedCheckouts(layout, state, selected) {
  const kept = new Set(keptCheckouts(layout, state, selected));
  for (const entry of state.repos.keys()) {
    if (layout.repos.has(entry)) continue;
    if (!selected(entry) || kept.has(entry)) continue;
    state.repos.delete(entry);
    saveState(layout.root, state);
  }
}

// Removes the directories of dropped spaces that nothing is left in, and
// returns them. Files such as an AGENTS.md keep theirs.
function removeEmptySpaces(root, spaces) {
  const removed = [];
  for (const space of spaces) {
    try {
      fs.rmdirSync(path.join(root, space));
      removed.push(`${space}/`);
    } catch (error) {
      if (!['ENOENT', 'ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes(error.code))
        throw error;
    }
  }
  return removed;
}

function writeIgnores(root, ignore, search) {
  atomic(path.join(root, '.gitignore'), ignore);
  atomic(path.join(root, '.ignore'), search);
}

// Connects the project at `entry`, which the layout just added: clones it if
// it's missing, and links it there if `entry` is in a space. Returns the
// clone's result if it had to clone the project, whether it created the
// link, and what else went wrong.
export async function linkProject(
  { layout, state, conflicts, ignore, search },
  entry,
) {
  const { root } = layout;
  writeIgnores(root, ignore, search);
  const target = layout.links.get(entry) ?? entry;
  fs.mkdirSync(path.join(root, path.dirname(entry)), { recursive: true });
  const repos = new Map([[target, layout.repos.get(target)]]);
  const errors = [];
  const { available, clones } = await connectProjects(
    root,
    repos,
    state,
    conflicts,
    errors,
    false,
  );
  const clone = clones.get(target);
  // Without its checkout, the project gets no link or settings, and the
  // caller can put the config back.
  if (clone?.status === 'failed') return { clone, linked: false, errors };
  const link = entry === target ? [] : [[entry, target]];
  const linked = connectLinks(root, link, state, available, conflicts, errors);
  syncAgentSettings(layout, state, spacesOf([entry]));
  syncGuard(root, state);
  return { clone, linked: linked.length > 0, errors };
}

// Puts back `source`, the config's text before a change that couldn't be
// finished, and the ignore rules that go with it.
export function restoreConfig(root, file, source) {
  atomic(file, source);
  const { ignore, search } = inspectHome(root);
  writeIgnores(root, ignore, search);
}

// Reports a clone that `linkProject` couldn't make, after calling `undo` to
// put the config back, and the other errors. Returns the exit code, or
// undefined if nothing went wrong.
export function linkFailure(target, { clone, errors }, undo) {
  if (clone?.status === 'failed') {
    undo?.();
    const kept = undo ? `, so ${CONFIG} stays as it was` : '';
    fail(`Couldn't clone ${target}${kept}`, clone.details || clone.text);
    report(errors);
    return 1;
  }
  if (errors.length) return report(errors);
}

// Connects the project at `entry`, which `add` just added, and says in one
// line what that took. If the clone fails, `undo` puts the config back.
export async function connectProject(home, entry, undo) {
  const target = home.layout.links.get(entry) ?? entry;
  const result = await linkProject(home, entry);
  const failure = linkFailure(target, result, undo);
  if (failure !== undefined) return failure;
  const space = path.dirname(entry);
  const { clone, linked } = result;
  let summary;
  if (clone && entry !== target)
    summary = `Cloned ${target} and linked it in ${space}`;
  else if (clone) summary = `Cloned ${target}`;
  else if (linked) summary = `Linked ${target} in ${space}`;
  else
    summary = `${target} is already in ${entry === target ? 'the home' : space}`;
  return report([], summary);
}

// Removes the link at `entry`, which the layout no longer has. For a checkout,
// it only stops managing it: Ultrahome never deletes checkouts. Returns what
// went wrong, if anything.
export function disconnectProject({ layout, state, search }, entry) {
  const { root } = layout;
  const errors = [];
  const only = (path) => path === entry;
  // Before removal, while state still lists the checkout as Ultrahome's.
  syncAgentSettings(layout, state, spacesOf([entry]));
  removeObsoleteLinks(root, state, layout.links, errors, only);
  forgetRemovedCheckouts(layout, state, only);
  // A dropped checkout stays ignored until it's deleted.
  writeIgnores(root, checkedIgnore(root, ignoredPaths(layout, state)), search);
  syncGuard(root, state);
  return errors;
}

// Removes the links of `spaces`, a space and its subspaces that the layout no
// longer has, and Ultrahome's entries in their Claude Code settings and in
// their parents'. Removes their directories once nothing else is in them, as
// setup does for dropped spaces. Returns what went wrong, and what it
// removed.
export function disconnectSpace({ layout, state, search }, spaces) {
  const { root } = layout;
  const errors = [];
  const within = (entry) =>
    spaces.some((space) => entry.startsWith(space + path.sep));
  const links = [...state.links.keys()].filter(within);
  // Before removal, while state still lists the links.
  const settings = syncAgentSettings(layout, state, [
    ...spaces,
    ...spacesOf(links),
  ]);
  const removed = [
    ...removeObsoleteLinks(root, state, layout.links, errors, within),
    ...settings.removed,
  ];
  const depth = (space) => space.split(path.sep).length;
  const deepest = [...spaces].sort((a, b) => depth(b) - depth(a));
  removed.push(...removeEmptySpaces(root, deepest));
  writeIgnores(root, checkedIgnore(root, ignoredPaths(layout, state)), search);
  syncGuard(root, state);
  return { errors, removed, updated: settings.updated };
}

// Brings the whole home in line with its config. It runs only from the home
// root, since parent spaces' settings and the shared checkouts depend on
// every space.
async function applySetup({ layout, state, conflicts, ignore, search }) {
  const { root, links, repos, spaces } = layout;
  const all = () => true;
  const updated = [];
  writeIgnores(root, ignore, search);
  for (const space of spaces)
    fs.mkdirSync(path.join(root, space), { recursive: true });
  if (updateHomeInstructions(root)) updated.push('AGENTS.md');
  updated.push(...syncInstructions(root, spaces));
  // Before removals, while state still lists dropped checkouts and spaces.
  const dropped = droppedSpaces(layout, state);
  const settings = syncAgentSettings(layout, state, [...spaces, ...dropped]);
  updated.push(...settings.updated);
  const errors = [];
  const removed = [
    ...removeObsoleteLinks(root, state, links, errors, all),
    ...settings.removed,
  ];
  const { available, clones } = await connectProjects(
    root,
    repos,
    state,
    conflicts,
    errors,
    true,
  );
  const linked = connectLinks(root, links, state, available, conflicts, errors);
  forgetRemovedCheckouts(layout, state, all);
  removed.push(...removeEmptySpaces(root, dropped));
  writeIgnores(root, checkedIgnore(root, ignoredPaths(layout, state)), search);
  syncGuard(root, state);
  const base = syncWorktreeBase(root);
  if (syncWorktreeHooks(root) || base) updated.push(LOCAL_SETTINGS);
  if (linked.length) note(`Linked ${linked.join(', ')}`);
  if (removed.length) note(`Removed ${removed.join(', ')}`);
  if (updated.length) note(`Updated ${updated.join(', ')}`);
  // Clones print their own failures.
  const failed = [...clones.values()].some(({ status }) => status !== 'done');
  if (errors.length || failed) {
    report(errors);
    return 1;
  }
  return report(validationIssues(root), 'Home is set up');
}

export function setup(root) {
  return withLock(root, () => applySetup(inspectHome(root)));
}
