import * as fs from 'node:fs';
import path from 'node:path';
import { atomic, pathInHome, stat } from './filesystem.mjs';

// The AGENTS.md that init writes at the home root.
export const HOME_INSTRUCTIONS = `# Home repo

This repo collects Git projects and organizes them into spaces. A space is a
directory of links to the projects that one area of work needs.

- For work in one area, open its space and read the space's AGENTS.md first.
- Each project is its own Git repository. Run Git commands inside the
  project, not from this repo, and follow the project's own instructions there.
- A space's projects are symbolic links. If a search from a space finds
  nothing, follow links (\`rg --follow\`) or search the project's path.
- Run \`npx ultrahome setup\` from this repo's root to connect projects and
  validate the home.
`;

// What earlier versions wrote there, word for word. When the text above
// changes, add the previous one here. 1.0.x called spaces groups, so agents
// in a home it created read about groups until the file is replaced.
const OLD_HOME_INSTRUCTIONS = [
  `# Home repo

This repo collects Git projects and organizes them into groups. A group is a
directory of links to the projects that one area of work needs.

- For work in one area, open its group and read the group's AGENTS.md first.
- Each project is its own Git repository. Run Git commands inside the
  project, not from this repo, and follow the project's own instructions there.
- A group's projects are symbolic links. If a search from a group finds
  nothing, follow links (\`rg --follow\`) or search the project's path.
- Run \`npx ultrahome setup\` from this repo's root to connect projects and
  validate the home.
`,
];

// Replaces the home's AGENTS.md only if it still holds what an earlier
// version wrote, so no one's own guidance is lost.
export function updateHomeInstructions(root) {
  const file = path.join(root, 'AGENTS.md');
  if (!stat(file)?.isFile()) return;
  if (!OLD_HOME_INSTRUCTIONS.includes(fs.readFileSync(file, 'utf8'))) return;
  atomic(file, HOME_INSTRUCTIONS);
  console.log("Updated AGENTS.md, which held an earlier Ultrahome's text");
}

// Claude Code reads AGENTS.md only while no CLAUDE.md exists in the working
// directory or above it, and some sessions read CLAUDE.md only. So one
// CLAUDE.md anywhere up the tree would hide every space's AGENTS.md. A
// CLAUDE.md beside each AGENTS.md that links to it loads it in every case.
// A CLAUDE.md that imports it works too.
const CLAUDE_FILES = ['CLAUDE.md', path.join('.claude', 'CLAUDE.md')];

// The path that imports `agents` into the CLAUDE.md at `file`. Claude Code
// resolves an import from the file that holds it, so .claude/CLAUDE.md
// imports ../AGENTS.md.
function importPath(file, agents) {
  return path.relative(path.dirname(file), agents).split(path.sep).join('/');
}

function loadsAgents(file, agents) {
  try {
    if (fs.realpathSync(file) === fs.realpathSync(agents)) return true;
    const target = importPath(file, agents).replaceAll('.', '\\.');
    return new RegExp(`(?:^|\\s)@(?:\\./)?${target}(?=\\s|$)`).test(
      fs.readFileSync(file, 'utf8'),
    );
  } catch {
    return false;
  }
}

// How `dir` loads its AGENTS.md: `missing` names the CLAUDE.md to add, and
// `unlinked` names a CLAUDE.md that neither links to nor imports it.
function inspect(root, dir) {
  const agents = path.join(root, dir, 'AGENTS.md');
  if (!stat(agents)?.isFile()) return {};
  const existing = CLAUDE_FILES.map((name) => path.join(dir, name)).filter(
    (file) => stat(path.join(root, file)),
  );
  if (!existing.length) return { missing: path.join(dir, 'CLAUDE.md') };
  if (existing.some((file) => loadsAgents(path.join(root, file), agents)))
    return {};
  return { unlinked: existing[0] };
}

// Links each missing CLAUDE.md to its AGENTS.md and returns their paths.
export function syncInstructions(root, dirs) {
  const added = [];
  for (const dir of new Set(dirs)) {
    const { missing } = inspect(root, dir);
    if (!missing) continue;
    fs.symlinkSync('AGENTS.md', pathInHome(root, missing));
    added.push(missing);
  }
  return added;
}

export function instructionIssues(root, dirs) {
  const issues = [];
  const warnings = [];
  for (const dir of new Set(dirs)) {
    const { missing, unlinked } = inspect(root, dir);
    const agents = path.join(dir, 'AGENTS.md');
    if (missing)
      issues.push(
        `Missing ${missing}, so some Claude Code sessions skip ${agents}. Run npx ultrahome setup.`,
      );
    if (unlinked)
      warnings.push(
        `${unlinked} doesn't link to or import AGENTS.md, so Claude Code skips ${agents} by default. Add a line with @${importPath(unlinked, agents)} to it.`,
      );
  }
  return { issues, warnings };
}
