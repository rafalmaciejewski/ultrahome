// Where a folder is in an Ultrahome home, and what a space there is called.
// Plain JavaScript with no imports, so the Herdr.app mod, the herdr plugin,
// and Node's tests all load the same file. herdr/tui/place.js is a copy:
// keep the two the same.

// A POSIX sh script, run as `sh -c FIND_HOME sh <folder>` on the folder's
// machine. It resolves links (a space's projects are links), then looks up
// from there for a home's .ultrahome.json, or for a worktree of a home at
// <home>.worktrees/<name>. A worktree of the whole home has a copy of the
// home's .ultrahome.json, so worktrees are looked for first. It prints
// NUL-separated fields: kind ("home" or "worktree"), the home, the folder
// that stands for the home (the worktree's, for a worktree), the resolved
// folder, Git's top folder there (empty outside Git), and the worktree's
// record (empty for a home). It prints nothing outside a home.
export const FIND_HOME = `cd -- "$1" 2>/dev/null || exit 0
here=$(pwd -P) || exit 0
top=$(git rev-parse --show-toplevel 2>/dev/null) || top=
d=$here
while :; do
  p=$(dirname -- "$d")
  case $p in
    *?.worktrees)
      h=\${p%.worktrees}
      if [ -f "$h/.ultrahome.json" ]; then
        r=$(cat -- "$h/.ultrahome/worktrees/\${d##*/}.json" 2>/dev/null)
        printf 'worktree\\0%s\\0%s\\0%s\\0%s\\0%s' "$h" "$d" "$here" "$top" "$r"
        exit 0
      fi;;
  esac
  if [ -f "$d/.ultrahome.json" ]; then
    printf 'home\\0%s\\0%s\\0%s\\0%s\\0' "$d" "$d" "$here" "$top"
    exit 0
  fi
  [ "$d" = "$p" ] && exit 0
  d=$p
done
`;

// FIND_HOME's output as { kind, home, dir, here, top, record }, or null
// outside a home.
export function parseFound(stdout) {
  const [kind, home, dir, here, top, record] = stdout.split('\0');
  if ((kind !== 'home' && kind !== 'worktree') || !home || !dir || !here)
    return null;
  let parsed = null;
  try {
    parsed = record ? JSON.parse(record) : null;
  } catch {}
  return { kind, home, dir, here, top: top || null, record: parsed };
}

const base = (path) => path.replace(/\/+$/, '').split('/').pop() || path;

// `to` from `from` ("" when they're the same), or null when it's outside.
function within(from, to) {
  if (to === from) return '';
  const prefix = from.endsWith('/') ? from : `${from}/`;
  return to.startsWith(prefix) ? to.slice(prefix.length) : null;
}

// What a folder FIND_HOME found is, from what it printed:
// - kind: "root" (the home itself), "space", "project", or "worktree" (a
//   space's folder in one of the home's worktrees)
// - name: what a space there is called: the home's folder name, a space's
//   path in the home ("checkout/web"), a project's ID, and in a worktree
//   one of those, then the worktree's name ("checkout · feat-x")
// - folder: where that root, space, or project starts
// - space: the space's path in the home ("." for the root), for a root or
//   space; project: the project's ID, for a project
// - worktree: the worktree's name, or null outside one
// - branch: the branch a project in a worktree starts on, or null
// Returns null when `found` is null.
export function describe(found) {
  if (!found) return null;
  const { home, dir, here, top, record } = found;
  const worktree = found.kind === 'worktree' ? base(dir) : null;
  const suffix = worktree ? ` · ${worktree}` : '';
  const common = { home, worktree, branch: null };
  // Inside a Git checkout other than the home's own: a project.
  const checkout = top ? within(dir, top) : null;
  if (checkout) {
    const entry = (record?.projects ?? []).find((p) => p.path === checkout);
    const project = entry?.id ?? base(top);
    return {
      ...common,
      kind: 'project',
      name: project + suffix,
      folder: top,
      project,
      branch: worktree ? (record?.branch ?? `worktree-${worktree}`) : null,
    };
  }
  // A space's path stops at a hidden folder such as .claude.
  const parts = (within(dir, here) ?? '').split('/').filter(Boolean);
  const hidden = parts.findIndex((part) => part.startsWith('.'));
  const inner = hidden < 0 ? parts : parts.slice(0, hidden);
  const scope = worktree ? (record?.scope ?? '.') : '.';
  const space = [scope, ...inner].filter((p) => p && p !== '.').join('/');
  return {
    ...common,
    kind: worktree ? 'worktree' : space ? 'space' : 'root',
    name: (space || base(home)) + suffix,
    folder: inner.length ? `${dir}/${inner.join('/')}` : dir,
    space: space || '.',
  };
}

// The config's node for `space` ("." for the root), or null. Reads the old
// `groups` name for spaces too.
function spaceNode(config, space) {
  let node = config;
  for (const name of space === '.' ? [] : space.split('/')) {
    node = (node?.spaces ?? node?.groups ?? {})[name];
    if (!node || typeof node !== 'object') return null;
  }
  return node;
}

// What "Open project" offers in `space` of the home at `home`, from its
// parsed .ultrahome.json: from the root, every project and the top spaces;
// from a space, the projects it links and its subspaces. Each is
// { kind: "project" | "space", name, folder }.
export function openable(config, home, space) {
  const node = spaceNode(config, space);
  if (!node) return [];
  const at = space === '.' ? home : `${home}/${space}`;
  const projects =
    space === '.'
      ? Object.keys(config.projects ?? {})
      : Array.isArray(node.projects)
        ? node.projects
        : [];
  const spaces = Object.keys(node.spaces ?? node.groups ?? {});
  const path = (name) => (space === '.' ? name : `${space}/${name}`);
  return [
    ...projects.map((name) => ({
      kind: 'project',
      name,
      folder: `${home}/${name}`,
    })),
    ...spaces.map((name) => ({
      kind: 'space',
      name: path(name),
      folder: `${at}/${name}`,
    })),
  ];
}

// What to do about a space's name, given what Herdr shows (`name`, and
// `named` when someone set it), the name Ultrahome wants there (`want`, or
// null outside a home) and the name Ultrahome last set (`ours`, or
// undefined). Returns { rename } with the name to set ("" gives Herdr's own
// name back), { release: true } when the person renamed the space and
// Ultrahome should forget it, or null to leave it.
export function nameStep({ name, named, want, ours }) {
  if (!named) {
    // Herdr's own name already says it, and it keeps following the space.
    if (want === null || want === name) return null;
    return { rename: want };
  }
  if (ours === undefined) return null;
  if (name !== ours) return { release: true };
  if (want === null) return { rename: '' };
  return want === ours ? null : { rename: want };
}
