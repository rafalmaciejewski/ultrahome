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
//
// With `only`, a list of project IDs, it works on just those, which have to
// be among the projects it would work on from `here`.
//
// With `json` set, it prints each project's result as JSON instead, in the
// config's order, and returns the same exit code: 1 when a project was
// skipped or failed.
export async function eachProject(
  root,
  here,
  { past, summary, json, only, task, ...options },
) {
  const { layout, conflicts } = inspectHome(root);
  const items = selected(projectsFrom(layout, here), here, only).map((id) => ({
    id,
    checkout: path.join(root, id),
    spec: layout.repos.get(id),
    gitHere: gitIn(here, id),
  }));
  if (!items.length) {
    if (json) printJson({ ok: true, projects: [] });
    else note('No projects here');
    return 0;
  }
  const results = await runTasks(items, {
    ...options,
    quiet: json,
    task(item, ...context) {
      if (conflicts.has(item.id)) return failed(conflicts.get(item.id));
      if (!stat(item.checkout)?.isDirectory())
        return failed('not cloned yet. Run npx ultrahome setup.');
      return task(item, ...context);
    },
  });
  if (json) return projectsJson(items, results);
  return summary ? summary(results) : summarize(results, past);
}

// The projects of `ids` that `only` names, if it names any, in their order.
function selected(ids, here, only) {
  if (!only?.length) return ids;
  const unknown = only.filter((id) => !ids.includes(id));
  if (unknown.length) {
    const where = here === '.' ? 'the home' : here;
    const names = unknown.join(', ');
    const verb = unknown.length === 1 ? "isn't a project" : "aren't projects";
    const list = ids.length
      ? `Its projects are ${ids.join(', ')}.`
      : 'It has no projects.';
    throw new Error(`${names} ${verb} in ${where}. ${list}`);
  }
  return ids.filter((id) => only.includes(id));
}

function printJson(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

// Prints `results` as JSON, in the order of `items`, and returns the exit
// code.
function projectsJson(items, results) {
  const projects = items.map(({ id }) => {
    const { status, text, details, output, data } = results.get(id);
    return {
      id,
      status,
      message: text,
      ...(details && { details }),
      ...(output !== undefined && { output }),
      // Fields it doesn't know, such as a detached HEAD's branch, are null.
      ...Object.fromEntries(
        Object.entries(data ?? {}).map(([key, value]) => [key, value ?? null]),
      ),
    };
  });
  const ok = projects.every(({ status }) =>
    ['done', 'warning'].includes(status),
  );
  printJson({ ok, projects });
  return ok ? 0 : 1;
}
