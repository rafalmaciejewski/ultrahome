import * as fs from 'node:fs';
import path from 'node:path';
import { CONFIG, configEditor, Layout, parseEntry } from './config.mjs';
import { atomic, stat } from './filesystem.mjs';
import { inspectHome } from './preflight.mjs';
import { note, report, shellQuote } from './report.mjs';
import { disconnectProject, disconnectSpace } from './setup.mjs';
import { withLock } from './state.mjs';

// A list such as "a, b, and c".
function list(items) {
  return items.length < 3
    ? items.join(' and ')
    : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`;
}

// Removes `space` and its subspaces from the config of the home at `root`,
// with their links and Ultrahome's entries in their Claude Code settings.
// Their checkouts stay at the home root, and anything else in their
// directories, such as an AGENTS.md, stays too.
function removeSpace(root, current, space) {
  const { keys } = current.declaration(space);
  const editor = configEditor(current.source);
  editor.remove(keys);
  const updated = editor.toString();
  const home = inspectHome(root, updated);
  atomic(current.file, updated);
  const spaces = [...current.spaces].filter(
    (other) => other === space || other.startsWith(space + path.sep),
  );
  const { errors, removed, updated: settings } = disconnectSpace(home, spaces);
  if (removed.length) note(`Removed ${removed.join(', ')}`);
  if (settings.length) note(`Updated ${settings.join(', ')}`);
  // The checkouts that only these spaces linked to are at the home root.
  const targets = new Set(home.layout.links.values());
  const unlinked = [
    ...new Set(
      [...current.links]
        .filter(([entry]) => entry.startsWith(space + path.sep))
        .map(([, target]) => target),
    ),
  ].filter((target) => !targets.has(target));
  if (unlinked.length === 1)
    note(
      `No space links ${unlinked[0]} now, and its checkout stays at the home root. To remove that too, run npx ultrahome remove ${unlinked[0]} from the home root.`,
    );
  else if (unlinked.length)
    note(
      `No space links ${list(unlinked)} now, and their checkouts stay at the home root. To remove those too, run npx ultrahome remove with each one from the home root.`,
    );
  const dir = path.join(root, space);
  const left = stat(dir)?.isDirectory()
    ? fs
        .readdirSync(dir, { withFileTypes: true })
        .map((file) => file.name + (file.isDirectory() ? '/' : ''))
        .sort()
    : [];
  if (left.length)
    note(
      `${space} still has ${list(left)}, which Ultrahome leaves to you. To remove ${left.length === 1 ? 'it' : 'them'} too, run rm -rf ${shellQuote(space)} from the home root, then commit the change.`,
    );
  return report(errors, `Removed the space ${space}`);
}

// Removes the project, link, or space at `projectPath`, a path from the home
// root, for a command that runs in `here`, also from the home root.
export function remove(root, projectPath, here = '.') {
  const { space, project, entry } = parseEntry(projectPath);
  return withLock(root, () => {
    const current = new Layout(root);
    if (current.spaces.has(entry)) {
      // Like rm with . and .., which would leave the shell in a directory
      // that's gone.
      if (here === entry || here.startsWith(entry + path.sep))
        throw new Error(
          `You're in ${entry}. To remove that space, run npx ultrahome remove ${entry} from the home root.`,
        );
      return removeSpace(root, current, entry);
    }
    if (!current.entries.has(entry)) {
      throw new Error(`${entry} is not a project or space in ${CONFIG}`);
    }
    const users = [...current.links]
      .filter(([, target]) => target === entry)
      .map(([link]) => link);
    if (users.length) {
      throw new Error(
        `Spaces link to ${entry}: ${users.join(', ')}. Remove those links first.`,
      );
    }

    const { keys, node } = current.declaration(space);
    // The root keys its projects by ID, and a space lists the IDs it links.
    const key = space === '.' ? project : node.projects.indexOf(project);
    const editor = configEditor(current.source);
    editor.remove([...keys, 'projects', key]);
    const updated = editor.toString();
    const home = inspectHome(root, updated);
    atomic(current.file, updated);
    // A link's checkout stays at the home root, which can still use it.
    const target = current.links.get(entry);
    let summary = `Removed ${entry}`;
    if (target && ![...home.layout.links.values()].includes(target))
      summary += `, and kept its checkout at ${target}. To remove that too, run npx ultrahome remove ${target} from the home root.`;
    else if (!target && stat(path.join(root, entry)))
      summary += `, and kept its checkout, since Ultrahome doesn't delete checkouts. Push or copy anything you need from it, then run rm -rf ${shellQuote(entry)}.`;
    return report(disconnectProject(home, entry), summary);
  });
}
