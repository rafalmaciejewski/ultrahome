import { fetchInTerminal, fetchProject, gitNow } from './fetch.mjs';
import { eachProject } from './projects.mjs';
import { done, failed, marked } from './report.mjs';

// Reads `git status --porcelain=v2 --branch`: the branch, or the commit
// when HEAD is detached, its upstream branch and how far apart they are,
// and how many files are changed, untracked, or in conflict.
export function parseStatus(text) {
  const info = {
    branch: undefined,
    commit: undefined,
    upstream: undefined,
    ahead: 0,
    behind: 0,
    changed: 0,
    untracked: 0,
    conflicts: 0,
  };
  for (const line of text.split('\n')) {
    const [, key, value] = /^# branch\.(\w+) (.*)$/.exec(line) ?? [];
    if (key === 'oid') info.commit = value === '(initial)' ? undefined : value;
    else if (key === 'head')
      info.branch = value === '(detached)' ? undefined : value;
    else if (key === 'upstream') info.upstream = value;
    else if (key === 'ab') {
      const [, ahead, behind] = /^\+(\d+) -(\d+)$/.exec(value) ?? [];
      info.ahead = Number(ahead ?? 0);
      info.behind = Number(behind ?? 0);
    } else if (/^[12] /.test(line)) info.changed++;
    else if (line.startsWith('u ')) info.conflicts++;
    else if (line.startsWith('? ')) info.untracked++;
  }
  return info;
}

const count = (n, noun) => `${n} ${noun}${n === 1 ? '' : 's'}`;

// The line for a project in the state `info` describes: done when it's
// clean and in step with its upstream branch, and a warning otherwise.
export function describe(info) {
  const parts = [
    info.branch ??
      (info.commit ? `detached at ${info.commit.slice(0, 7)}` : 'no commits'),
  ];
  if (info.branch && !info.upstream) parts.push('no upstream');
  if (info.ahead) parts.push(`${info.ahead} ahead`);
  if (info.behind) parts.push(`${info.behind} behind`);
  if (info.conflicts) parts.push(count(info.conflicts, 'conflict'));
  if (info.changed) parts.push(count(info.changed, 'changed file'));
  if (info.untracked) parts.push(count(info.untracked, 'untracked file'));
  // A detached HEAD needs attention as much as anything after the branch.
  const attention = !info.branch || parts.length > 1;
  const result = done(parts.join(', '));
  return { ...result, status: attention ? 'warning' : 'done', data: info };
}

// Sums up the projects' states. Returns 1 when some couldn't be checked.
function summary(results) {
  const all = [...results.values()];
  const clean = all.filter(({ status }) => status === 'done').length;
  const total = results.size;
  const failures = all.some(({ status }) => status === 'failed');
  const projects = count(total, 'project');
  const text =
    clean === total
      ? `${total === 1 ? 'The project is' : `All ${projects} are`} clean and up to date`
      : `${clean} of ${projects} clean and up to date`;
  const status = clean === total ? 'done' : failures ? 'failed' : 'warning';
  console.log(marked(status, text));
  return failures ? 1 : 0;
}

// Reads the status of the project at `checkout`, running Git with `run`.
async function readStatus(checkout, run) {
  const result = await run(checkout, ['status', '--porcelain=v2', '--branch']);
  if (!result.ok) return failed("couldn't read its status", result.message);
  return describe(parseStatus(result.message));
}

// Shows each project's branch, how it compares to its upstream branch as of
// the last fetch, or a new one if `fetch` is set, and its uncommitted
// changes, several projects at once.
export function status(root, here, { fetch = false, json = false, only } = {}) {
  return eachProject(root, here, {
    json,
    only,
    verb: fetch ? 'Fetching' : 'Checking',
    idle: fetch ? 'Connecting' : undefined,
    stopped: 'Stopped checking projects.',
    summary,
    async task(item, background) {
      if (fetch) {
        const { failure } = await fetchProject(item, background);
        if (failure) return failure;
      }
      return readStatus(item.checkout, background);
    },
    // A fetch that needed to prompt runs again on the terminal.
    retry:
      fetch &&
      ((item) =>
        fetchInTerminal(item) ??
        readStatus(item.checkout, gitNow(item.checkout))),
  });
}
