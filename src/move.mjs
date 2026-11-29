import path from 'node:path';
import {
  ancestors,
  checkSpaceName,
  configEditor,
  Layout,
  parseEntry,
} from './config.mjs';
import { atomic, stat } from './filesystem.mjs';
import { inspectHome } from './preflight.mjs';
import { report } from './report.mjs';
import {
  disconnectProject,
  linkFailure,
  linkProject,
  restoreConfig,
} from './setup.mjs';
import { withLock } from './state.mjs';

const where = (space) => (space === '.' ? 'the home root' : space);

// Whether `dir`, a path from the home root, is a space: the config declares
// it, or it's a directory that isn't a project.
function isSpace(layout, dir) {
  if (layout.spaces.has(dir)) return true;
  if (layout.entries.has(dir)) return false;
  const info = stat(path.join(layout.root, dir));
  return info?.isDirectory() && !stat(path.join(layout.root, dir, '.git'));
}

// The space that `destination`, a path from the home root, moves project
// `id` into. A path that ends with a slash, or names a space that's there,
// is that space, which `move` creates if it's new. Any other path ends with
// the project's ID, since links are named after their project.
function destinationSpace(layout, destination, id) {
  const dir = destination.replace(/\/+$/, '') || '.';
  if (dir === '..' || dir.startsWith('../'))
    throw new Error(`${destination} is outside the home`);
  if (destination.endsWith('/') || isSpace(layout, dir)) return dir;
  const { space, project } = parseEntry(dir);
  if (project === id) return space;
  throw new Error(
    `Spaces link projects under their IDs, so ${id} can't be called ${project}. To move it into a space ${dir}, end the path with a slash: ${dir}/`,
  );
}

// Moves the project at `source` into another space, given by `destination`.
// Both are paths from the home root. A link moves from its space; a
// project at the root, where every checkout stays, gets linked.
export function move(root, source, destination) {
  const { space: from, project, entry } = parseEntry(source);
  return withLock(root, async () => {
    const current = new Layout(root);
    if (!current.entries.has(entry))
      throw new Error(
        current.spaces.has(entry)
          ? `${entry} is a space. move moves one project at a time.`
          : `${entry} is not a project in this home`,
      );
    const to = destinationSpace(current, destination, project);
    checkSpaceName(to);
    const inside = [to, ...ancestors(to)].find((scope) =>
      current.entries.has(scope),
    );
    if (inside) throw new Error(`${inside} is a project, not a space`);
    if (to === from)
      return report([], `${project} is already in ${where(from)}`);
    // Every project is at the home root, so moving one there only removes
    // its link.
    const target = path.join(to, project);
    if (to !== '.' && current.entries.has(target))
      throw new Error(
        from === '.'
          ? `${to} already links ${project}`
          : `${to} already links ${project}. To remove it from ${from}, run npx ultrahome remove ${entry} from the home root.`,
      );
    const created = !isSpace(current, to);

    // The root keys its projects by ID and keeps them, and a space lists
    // the IDs it links.
    const editor = configEditor(current.source);
    if (from !== '.') {
      const { keys, node } = current.declaration(from);
      editor.remove([...keys, 'projects', node.projects.indexOf(project)]);
    }
    if (to !== '.') {
      const { keys, node } = current.declaration(to);
      const links = [...keys, 'projects'];
      if (node?.projects === undefined) editor.set(links, [project]);
      else editor.append(links, project);
    }
    const updated = editor.toString();
    const home = inspectHome(root, updated);
    const conflict = home.conflicts.get(target);
    if (conflict) throw new Error(conflict);
    atomic(current.file, updated);

    // The new link comes first, so that removing the old one leaves the
    // ignore rules up to date.
    if (to !== '.') {
      const undo = () => restoreConfig(root, current.file, current.source);
      const linked = await linkProject(home, target);
      const failure = linkFailure(project, linked, undo);
      if (failure !== undefined) return failure;
    }
    const errors = from === '.' ? [] : disconnectProject(home, entry);
    const space = created ? `the new space ${to}` : where(to);
    return report(
      errors,
      from === '.'
        ? `Linked ${project} in ${space}`
        : `Moved ${project} from ${from} to ${space}`,
    );
  });
}
