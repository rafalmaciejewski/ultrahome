import path from 'node:path';
import {
  ancestors,
  checkRemote,
  checkSpaceName,
  cloneRemote,
  configEditor,
  isLocalPath,
  isName,
  Layout,
  parseEntry,
  repositoryName,
  sameRemote,
} from './config.mjs';
import { atomic } from './filesystem.mjs';
import { findRepository, parseShortForm } from './gh.mjs';
import { inspectHome } from './preflight.mjs';
import { note } from './report.mjs';
import { connectProject, restoreConfig } from './setup.mjs';
import { withLock } from './state.mjs';

// A relative path starts with ./ or ../, so that OWNER/REPO always names a
// GitHub repository.
const RELATIVE = /^\.\.?(?:\/|$)/;

// The clone URL or local path that `add` clones `source` from. A clone URL,
// an absolute path, or a relative path stays as it is. Anything else names
// a GitHub repository, as OWNER/REPO or HOST/OWNER/REPO, and becomes the
// clone URL that gh finds for it.
function resolveSource(source) {
  if (
    !source.trim() ||
    !isLocalPath(source) ||
    path.isAbsolute(source) ||
    RELATIVE.test(source)
  )
    return source;
  const short = parseShortForm(source);
  if (!short)
    throw new Error(
      `${source} isn't a clone URL or a GitHub repository (OWNER/REPO). Start a local path with ./ or ../, such as ./${source}`,
    );
  const { name, host, remote } = findRepository(short);
  note(`Found ${name} on ${host}`);
  return remote;
}

// `add` takes a local path relative to where it runs. Configs store it
// relative to the home root, which is where setup resolves it from, and
// starting with ./ or ../ as `add` takes it.
function configRemote(root, cwd, source) {
  if (!isLocalPath(source) || path.isAbsolute(source)) return source;
  const relative = path
    .relative(root, path.resolve(cwd, source))
    .split(path.sep)
    .join('/');
  return RELATIVE.test(relative) ? relative : `./${relative}`;
}

// Without a project ID, the project goes in the space that `projectPath`
// names with a trailing slash, or else in the space at `cwd`, under the name
// that git clone would give its directory.
function defaultPath(root, projectPath, cwd, source) {
  const space =
    projectPath?.replace(/\/+$/, '') || path.relative(root, cwd) || '.';
  checkSpaceName(space);
  const name = repositoryName(source);
  // A repository the home already has keeps its ID, which `add` checks again
  // once it holds the lock. That also names one whose name couldn't be an ID.
  const id = isName(name) ? name : existingId(root, cwd, source);
  if (id === undefined)
    throw new Error(
      "Can't tell what to name this project. Give it a name: npx ultrahome add <source> <name>",
    );
  return path.join(space, id).split(path.sep).join('/');
}

// The ID of the project that the home already has for `source`, if any.
function existingId(root, cwd, source) {
  const resolved = cloneRemote(root, configRemote(root, cwd, source));
  const found = [...new Layout(root).repos].find(([, spec]) =>
    sameRemote(spec.remote, resolved),
  );
  return found?.[0];
}

// Adds the project from `source` at `projectPath`, a path from the home root.
// A path that ends with a slash names only the space, and without a path,
// the project goes in the space at `cwd`.
export function add(root, given, projectPath, cwd = root) {
  const source = resolveSource(given);
  const named = projectPath !== undefined && !projectPath.endsWith('/');
  const parsed = parseEntry(
    named ? projectPath : defaultPath(root, projectPath, cwd, source),
  );
  const { space } = parsed;
  checkRemote(parsed.project, source);
  const remote = configRemote(root, cwd, source);
  checkRemote(parsed.project, remote);
  const resolved = cloneRemote(root, remote);

  return withLock(root, () => {
    const current = new Layout(root);
    const inside = [space, ...ancestors(space)].find((scope) =>
      current.entries.has(scope),
    );
    if (inside)
      throw new Error(
        `${inside} is a project, not a space. Add projects from the home root or a space directory.`,
      );
    const sameSource = (id) => {
      const spec = current.repos.get(id);
      return spec !== undefined && sameRemote(spec.remote, resolved);
    };
    // Projects are cloned at the home root, and spaces link to them under
    // their IDs. A repository the home already has is linked instead of
    // cloned again, and keeps its ID when `add` got no name for it.
    const existing = [...current.repos.keys()].find(sameSource);
    const project = named ? parsed.project : (existing ?? parsed.project);
    const entry = path.join(space, project);
    if (current.entries.has(entry)) {
      if (sameSource(project)) return connectProject(inspectHome(root), entry);
      throw new Error(
        `Project path ${entry} already belongs to another source`,
      );
    }
    if (existing !== undefined && existing !== project)
      throw new Error(
        `The home already has this repository as ${existing}. Use that name.`,
      );
    if (existing === undefined && current.repos.has(project))
      throw new Error(
        `The home already has a project ${project} from another source. Choose a different name.`,
      );
    const { keys, node } = current.declaration(space);
    const editor = configEditor(current.source);
    if (existing === undefined) editor.set(['projects', project], { remote });
    if (space !== '.') {
      const links = [...keys, 'projects'];
      if (node?.projects === undefined) editor.set(links, [project]);
      else editor.append(links, project);
    }
    const updated = editor.toString();
    const home = inspectHome(root, updated);
    const conflict =
      home.conflicts.get(entry) ??
      home.conflicts.get(home.layout.links.get(entry));
    if (conflict) throw new Error(conflict);
    atomic(current.file, updated);
    // A project that can't be cloned leaves the config as it was, so setup
    // and validate don't keep failing on it.
    return connectProject(home, entry, () =>
      restoreConfig(root, current.file, current.source),
    );
  });
}
