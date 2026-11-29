import path from 'node:path';
import { stat } from './filesystem.mjs';
import { inspectHome, locate, scopedLayout } from './preflight.mjs';
import { failed, note, shellQuote, summarize } from './report.mjs';
import { runTasks } from './tasks.mjs';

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

// Runs a step in each project that a command that runs in `here` works on,
// several at once, and sums up how it went with `past`, such as "Pulled",
// or with `summary(results)`, which returns the exit code.
// Each item for `task` and `retry` (see tasks.mjs) has the project's `id`,
// its `checkout` path and `spec`, and `gitHere`, the Git command for the
// checkout, for messages. A project that isn't cloned yet, or whose path
// holds something else, fails without running the step.
export async function eachProject(
  root,
  here,
  { past, summary, task, ...options },
) {
  const { layout, conflicts } = inspectHome(root);
  const items = projectsFrom(layout, here).map((id) => ({
    id,
    checkout: path.join(root, id),
    spec: layout.repos.get(id),
    gitHere: gitIn(here, id),
  }));
  if (!items.length) {
    note('No projects here');
    return 0;
  }
  const results = await runTasks(items, {
    ...options,
    task(item, ...context) {
      if (conflicts.has(item.id)) return failed(conflicts.get(item.id));
      if (!stat(item.checkout)?.isDirectory())
        return failed('not cloned yet. Run npx ultrahome setup.');
      return task(item, ...context);
    },
  });
  return summary ? summary(results) : summarize(results, past);
}
