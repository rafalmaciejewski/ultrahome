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

// The projects a command that runs in the `space` or `project` that locate()
// found works on: every project from the home root, the projects a space and
// its subspaces link to, or the project whose checkout it runs in.
function projectsFrom(layout, { space, project }) {
  if (project) return [project];
  return [...scopedLayout(layout, space).repos.keys()];
}

// The ID of the home's own item. No project can have it.
const HOME = '.';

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
// With `home` set, it runs the step in the home's own repository too, unless
// it runs in a project or `only` names projects. The home starts first and
// shows its result after the projects'. Its item has the ID HOME, no `spec`,
// and its folder's name as its `name`, and its result goes to
// `summary(results, home)` apart from the projects' results.
//
// With `json` set, it prints each project's result as JSON instead, in the
// config's order, and the home's, and returns the same exit code: 1 when a
// project or the home was skipped or failed.
export async function eachProject(
  root,
  here,
  { past, summary, json, only, home: withHome, task, ...options },
) {
  const { layout, conflicts } = inspectHome(root);
  const where = locate(layout, here);
  const ids = selected(projectsFrom(layout, where), here, only);
  const items = ids.map((id) => ({
    id,
    checkout: path.join(root, id),
    spec: layout.repos.get(id),
    gitHere: gitIn(here, id),
  }));
  const home =
    withHome && !where.project && !only?.length
      ? {
          id: HOME,
          name: path.basename(root),
          checkout: root,
          gitHere: gitIn(here, '.'),
          last: true,
        }
      : undefined;
  if (!items.length && !home) {
    if (json) printJson({ ok: true, projects: [] });
    else note('No projects here');
    return 0;
  }
  const results = await runTasks(home ? [home, ...items] : items, {
    ...options,
    quiet: json,
    task(item, ...context) {
      if (conflicts.has(item.id)) return failed(conflicts.get(item.id));
      if (!stat(item.checkout)?.isDirectory())
        return failed('not cloned yet. Run npx ultrahome setup.');
      return task(item, ...context);
    },
  });
  const homeResult = results.get(HOME);
  results.delete(HOME);
  if (json) return projectsJson(items, results, homeResult);
  return summary ? summary(results, homeResult) : summarize(results, past);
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

// A result as JSON.
function resultJson({ status, text, details, output, data }) {
  return {
    status,
    message: text,
    ...(details && { details }),
    ...(output !== undefined && { output }),
    // Fields it doesn't know, such as a detached HEAD's branch, are null.
    ...Object.fromEntries(
      Object.entries(data ?? {}).map(([key, value]) => [key, value ?? null]),
    ),
  };
}

// Prints `results` as JSON, in the order of `items`, after the home's result,
// if there's one, and returns the exit code.
function projectsJson(items, results, home) {
  const projects = items.map(({ id }) => ({
    id,
    ...resultJson(results.get(id)),
  }));
  const all = home ? [home, ...projects] : projects;
  const ok = all.every(({ status }) => ['done', 'warning'].includes(status));
  printJson({ ok, ...(home && { home: resultJson(home) }), projects });
  return ok ? 0 : 1;
}
