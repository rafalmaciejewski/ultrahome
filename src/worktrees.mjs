import * as fs from 'node:fs';
import path from 'node:path';
import { withoutCheckouts } from './agents.mjs';
import { META, isName } from './config.mjs';
import { atomic, stat } from './filesystem.mjs';
import { git } from './git.mjs';
import { findHome, inspectHome, locate, scopedLayout } from './preflight.mjs';
import { done, skipped } from './report.mjs';

// A worktree of a space is a directory shaped like the space, with a Git
// worktree of each project the space links, on a branch of the worktree's
// name, and copies of the space's own files, such as its AGENTS.md and
// Claude Code settings. Claude Code refuses a directory inside a repository
// unless it's a Git worktree of its own, so a home's worktrees go beside it.
export function worktreesDir(root) {
  return `${root}.worktrees`;
}

// Each worktree's record, in the home's local state.
function recordsDir(root) {
  return path.join(root, META, 'worktrees');
}

function recordFile(root, name) {
  return path.join(recordsDir(root), `${name}.json`);
}

function readRecord(root, name) {
  try {
    return JSON.parse(fs.readFileSync(recordFile(root, name), 'utf8'));
  } catch {
    return undefined;
  }
}

function writeRecord(root, record) {
  fs.mkdirSync(recordsDir(root), { recursive: true });
  atomic(recordFile(root, record.name), JSON.stringify(record, null, 2) + '\n');
}

// The home's worktrees.
export function listWorktrees(root) {
  if (!stat(recordsDir(root))) return [];
  return fs
    .readdirSync(recordsDir(root))
    .filter((file) => file.endsWith('.json'))
    .map((file) => readRecord(root, file.slice(0, -'.json'.length)))
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Where the projects of `scope` go in its worktree, as paths from the
// worktree's top: each project's first path gets its Git worktree, and any
// other path links to that one. From the home root, every project goes
// where its checkout is, and the spaces link to them.
function placements(layout, scope) {
  const { links, repos } = scopedLayout(layout, scope);
  const first = new Map();
  const worktrees = [];
  const shortcuts = [];
  const place = (entry, id) => {
    const at = path.relative(scope, entry);
    if (first.has(id)) shortcuts.push([at, first.get(id)]);
    else {
      first.set(id, at);
      worktrees.push([at, id]);
    }
  };
  if (scope === '.') for (const id of repos.keys()) place(id, id);
  for (const [entry, id] of links) place(entry, id);
  return { worktrees, shortcuts };
}

// The space's own files, from the home root: what Git tracks under `scope`
// and what it would track, but not what it ignores, such as the checkouts,
// links, and local settings.
function spaceFiles(root, scope) {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard'];
  return git(root, [...args, '--', scope])
    .stdout.split('\0')
    .filter((file) => file && stat(path.join(root, file)));
}

// Copies the files of `scope` into `dir`. Copied Claude Code settings lose
// the entries that let the space edit the home's checkouts, since the
// projects are inside the worktree. Returns the copies, from `dir`.
function copyFiles(root, scope, dir, checkouts) {
  const copied = [];
  for (const file of spaceFiles(root, scope)) {
    const source = path.join(root, file);
    const at = path.relative(scope, file);
    const target = path.join(dir, at);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (stat(source).isSymbolicLink())
      fs.symlinkSync(fs.readlinkSync(source), target);
    else if (
      path.basename(file) === 'settings.json' &&
      path.basename(path.dirname(file)) === '.claude'
    ) {
      const space = path.dirname(path.dirname(file));
      const text = fs.readFileSync(source, 'utf8');
      fs.writeFileSync(target, withoutCheckouts(root, space, text, checkouts));
    } else fs.copyFileSync(source, target);
    copied.push(at);
  }
  return copied;
}

// Creates worktree `name` for a session in `here`, a path from the root of
// the home at `root`, or finds the one that's there. Returns its path and
// the projects it couldn't include, such as one that isn't cloned.
export function createWorktree(root, here, name) {
  if (!isName(name))
    throw new Error(`Invalid worktree name ${JSON.stringify(name)}`);
  const existing = readRecord(root, name);
  if (existing && stat(existing.path))
    return { path: existing.path, skipped: [] };
  const { layout, conflicts } = inspectHome(root);
  const { space, project } = locate(layout, here);
  if (project)
    throw new Error(
      `Create worktrees from the home or a space, not from project ${project}`,
    );
  const dir = path.join(worktreesDir(root), name);
  if (stat(dir)) throw new Error(`${dir} is already there`);
  const branch = `worktree-${name}`;
  const record = { name, path: dir, scope: space, branch, projects: [] };
  const skipped = [];
  fs.mkdirSync(dir, { recursive: true });
  try {
    record.files = copyFiles(root, space, dir, new Set(layout.repos.keys()));
    const { worktrees, shortcuts } = placements(layout, space);
    for (const [at, id] of worktrees) {
      const checkout = path.join(root, id);
      const verify = (ref) =>
        git(checkout, ['rev-parse', '-q', '--verify', ref], false).status === 0;
      if (
        conflicts.has(id) ||
        !stat(checkout)?.isDirectory() ||
        !verify('HEAD')
      ) {
        skipped.push(id);
        continue;
      }
      const target = path.join(dir, at);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      // A branch of this name that's there already, such as one a removed
      // worktree kept, carries on.
      const args = verify(`refs/heads/${branch}`)
        ? [target, branch]
        : ['-b', branch, target, 'HEAD'];
      git(checkout, ['worktree', 'add', '-q', ...args]);
      const base = git(target, ['rev-parse', 'HEAD']).stdout.trim();
      record.projects.push({ id, path: at, base });
      writeRecord(root, record);
    }
    const placed = new Set(record.projects.map((entry) => entry.path));
    for (const [at, to] of shortcuts) {
      if (!placed.has(to)) continue;
      const link = path.join(dir, at);
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(
        path.relative(path.dirname(link), path.join(dir, to)),
        link,
      );
    }
    writeRecord(root, record);
  } catch (error) {
    removeRecorded(root, record);
    throw error;
  }
  return { path: dir, skipped };
}

// Files that Claude Code writes in a session's directory, such as the
// permissions you allow for good, which removing a worktree may drop.
const SESSION_FILES = new Set([path.join('.claude', 'settings.local.json')]);

// The files of worktree `record`, outside its projects, that aren't the
// copies it started with, or that differ from the home's originals.
function changedFiles(root, record) {
  const projects = new Set(record.projects.map((entry) => entry.path));
  const copies = new Set(record.files ?? []);
  // A link to a project's worktree, which the worktree made.
  const shortcut = (file) =>
    fs.existsSync(file) &&
    projects.has(path.relative(record.path, fs.realpathSync(file)));
  const edited = (rel) => {
    const original = path.join(root, record.scope, rel);
    return (
      !stat(original)?.isFile() ||
      !fs
        .readFileSync(path.join(record.path, rel))
        .equals(fs.readFileSync(original))
    );
  };
  const changed = [];
  const walk = (at) => {
    const dir = path.join(record.path, at);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = path.join(at, entry.name);
      if (projects.has(rel) || SESSION_FILES.has(rel)) continue;
      if (entry.isDirectory()) walk(rel);
      else if (!copies.has(rel)) {
        if (!entry.isSymbolicLink() || !shortcut(path.join(dir, entry.name)))
          changed.push(rel);
      } else if (entry.isFile() && path.basename(rel) !== 'settings.json') {
        // Copied settings were rewritten, so only other files compare.
        if (edited(rel)) changed.push(rel);
      }
    }
  };
  if (stat(record.path)) walk('');
  return changed;
}

// Removes the projects' worktrees of `record` that have no uncommitted
// changes, with their branches when nothing new was committed on them.
// Returns the projects it kept, and the ones whose branches it kept.
function removeProjects(root, record) {
  const kept = [];
  const branches = [];
  for (const entry of record.projects) {
    const checkout = path.join(root, entry.id);
    const at = path.join(record.path, entry.path);
    if (stat(at)) {
      if (git(at, ['status', '--porcelain'], false).stdout.trim()) {
        kept.push(entry);
        continue;
      }
      git(checkout, ['worktree', 'remove', at]);
    } else git(checkout, ['worktree', 'prune'], false);
    const ref = `refs/heads/${record.branch}`;
    const tip = git(
      checkout,
      ['rev-parse', '-q', '--verify', ref],
      false,
    ).stdout.trim();
    if (tip && tip === entry.base)
      git(checkout, ['branch', '-q', '-D', record.branch]);
    else if (tip) branches.push(entry.id);
  }
  return { kept, branches };
}

// Undoes a worktree that couldn't be created.
function removeRecorded(root, record) {
  removeProjects(root, record);
  fs.rmSync(record.path, { recursive: true, force: true });
  fs.rmSync(recordFile(root, record.name), { force: true });
}

// Removes worktree `name` of the home at `root`, unless a project in it has
// uncommitted changes, or files outside its projects are new or changed: it
// keeps those, so nothing is lost. Returns what it kept: projects, files,
// and branches with new commits.
export function removeWorktree(root, name) {
  const record = readRecord(root, name);
  if (!record) throw new Error(`This home has no worktree ${name}`);
  const files = changedFiles(root, record);
  if (files.length) return { projects: [], files, branches: [] };
  const { kept, branches } = removeProjects(root, record);
  if (kept.length) {
    writeRecord(root, { ...record, projects: kept });
    return { projects: kept.map(({ id }) => id), files: [], branches };
  }
  fs.rmSync(record.path, { recursive: true, force: true });
  fs.rmSync(recordFile(root, name), { force: true });
  // The last one takes the directory beside the home with it.
  try {
    fs.rmdirSync(worktreesDir(root));
  } catch {
    // Other worktrees are still there.
  }
  return { projects: [], files: [], branches };
}

// What worktree `record` has that removing it would keep or put at risk:
// projects with uncommitted changes, changed files outside its projects,
// and projects whose branches have new commits.
function pending(root, record) {
  const dirty = [];
  const committed = [];
  for (const entry of record.projects) {
    const at = path.join(record.path, entry.path);
    if (stat(at) && git(at, ['status', '--porcelain'], false).stdout.trim())
      dirty.push(entry.id);
    const ref = `refs/heads/${record.branch}`;
    const checkout = path.join(root, entry.id);
    const tip = git(
      checkout,
      ['rev-parse', '-q', '--verify', ref],
      false,
    ).stdout.trim();
    if (tip && tip !== entry.base) committed.push(entry.id);
  }
  return { dirty, files: changedFiles(root, record), committed };
}

// Removes each of the home's worktrees that has nothing in it yet: no
// uncommitted changes, no new commits, and no changed files. Returns each
// worktree's result by name, removed or kept and why.
export function pruneWorktrees(root) {
  const results = new Map();
  for (const record of listWorktrees(root)) {
    const { dirty, files, committed } = pending(root, record);
    const reasons = [
      ...dirty.map((id) => `${id} has uncommitted changes`),
      ...(files.length ? [`${files.join(', ')} changed`] : []),
      ...(committed.length ? [`new commits in ${committed.join(', ')}`] : []),
    ];
    if (reasons.length) {
      results.set(record.name, skipped(`kept: ${reasons.join(', ')}`));
      continue;
    }
    removeWorktree(root, record.name);
    results.set(record.name, done('removed'));
  }
  return results;
}

// Why removing a worktree kept it, if it did, and the branches it kept.
export function removalMessages(name, { projects, files, branches }) {
  const reasons = [
    ...projects.map((id) => `${id} has uncommitted changes`),
    ...(files.length ? [`${files.join(', ')} changed`] : []),
  ];
  return {
    kept: reasons.length
      ? `Kept worktree ${name}, since ${reasons.join(', and ')}. Commit or move them, then remove it again.`
      : undefined,
    branches: branches.length
      ? `Kept branch worktree-${name}, which has new commits, in ${branches.join(', ')}`
      : undefined,
  };
}

// Answers Claude Code's WorktreeCreate and WorktreeRemove hooks, given the
// hook's input. Only the worktree's path goes to standard output, as Claude
// Code reads it from there. Returns the exit code.
export function worktreeHook(input) {
  const event = input.hook_event_name;
  if (event === 'WorktreeCreate') {
    const { root, here } = findHome(input.cwd);
    const { path: dir, skipped } = createWorktree(root, here, input.name);
    if (skipped.length)
      console.error(`Left out ${skipped.join(', ')}, which isn't cloned.`);
    process.stdout.write(dir + '\n');
    return 0;
  }
  if (event === 'WorktreeRemove') {
    const at = input.worktree_path;
    const parent = path.dirname(at);
    if (!parent.endsWith('.worktrees'))
      throw new Error(`${at} isn't a worktree that Ultrahome created`);
    const root = parent.slice(0, -'.worktrees'.length);
    const name = path.basename(at);
    const messages = removalMessages(name, removeWorktree(root, name));
    for (const message of [messages.kept, messages.branches])
      if (message) console.error(message);
    return messages.kept ? 1 : 0;
  }
  throw new Error(`Ultrahome doesn't handle the ${event} hook`);
}
