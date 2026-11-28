import * as fs from 'node:fs';
import path from 'node:path';
import { stat } from './filesystem.mjs';
import { inspectHome, locate, scopedLayout } from './preflight.mjs';
import { printable, report, shellQuote } from './report.mjs';

// Prints a line before the output of Git, which writes to the terminal on
// its own. A synchronous write keeps the two in order.
export function say(text) {
  fs.writeSync(1, printable(text) + '\n');
}

// The Git command for the user to run in the checkout at `entry` from
// `here`, both paths from the home root.
export function gitIn(here, entry) {
  const dir = path.relative(here, entry);
  return dir ? `git -C ${shellQuote(dir)}` : 'git';
}

// The projects a command that runs in `here` works on: every project from
// the home root, the projects a space and its subspaces link to, or the
// project whose checkout holds `here`.
function projectsFrom(layout, here) {
  const { space, project } = locate(layout, here);
  if (project) return [project];
  return [...scopedLayout(layout, space).repos.keys()];
}

// Runs `step(id, checkout, spec, gitHere)` in each project that a command
// that runs in `here` works on, and reports what it returns: why it skipped
// the project or failed, if it did. `gitHere` is the Git command for the
// checkout, for messages. A project that isn't cloned yet, or whose path
// holds something else, is reported without running `step`.
export function eachProject(root, here, action, step) {
  const { layout, conflicts } = inspectHome(root);
  const issues = [];
  for (const id of projectsFrom(layout, here)) {
    const checkout = path.join(root, id);
    const issue =
      conflicts.get(id) ??
      (stat(checkout)?.isDirectory()
        ? step(id, checkout, layout.repos.get(id), gitIn(here, id))
        : `Missing checkout ${id}. Run npx ultrahome setup.`);
    if (issue) issues.push(issue);
  }
  return report(action, issues);
}
