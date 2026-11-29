import { ghCredentials } from './gh.mjs';
import { git, gitInTerminal, matchingRemote } from './git.mjs';
import { eachProject } from './projects.mjs';
import { done, failed } from './report.mjs';

// Each project fetches the remote that points to its repository, which is
// also the one checkout takes the default branch from, so a fork setup that
// keeps the project as `upstream` fetches `upstream`. The home, which has no
// `spec`, fetches what Git fetches by default: its branch's remote, or
// `origin`, if it has either. A home with no remotes has nothing to fetch.
function remoteArgs({ checkout, spec }) {
  return spec ? [matchingRemote(checkout, spec.remote)] : [];
}

// How many refs a fetch's output says it updated, such as
// "   1a2b3c4..5d6e7f8  main -> origin/main" or " * [new branch] ...".
function updatedRefs(message) {
  return message.split('\n').filter((line) => / -> |\[deleted\]/.test(line))
    .length;
}

// Fetches the project of `item` in the background. Returns why it failed,
// or else undefined and how many refs it updated.
export async function fetchProject(item, background) {
  const result = await background(item.checkout, [
    ...ghCredentials(),
    'fetch',
    '--progress',
    ...remoteArgs(item),
  ]);
  if (!result.ok) return { failure: failed("couldn't fetch", result.message) };
  return { updated: updatedRefs(result.message) };
}

// Fetches the project of `item` on the terminal, where Git can prompt.
// Returns why it failed, if it did.
export function fetchInTerminal(item) {
  if (
    !gitInTerminal(item.checkout, [
      ...ghCredentials(),
      'fetch',
      ...remoteArgs(item),
    ])
  )
    return failed("couldn't fetch. See Git's output above.");
}

// Runs Git in `checkout` and waits for it, for a step that runs again on
// the terminal after a fetch there.
export function gitNow(checkout) {
  return async (cwd, args) => {
    const result = git(cwd ?? checkout, args, false);
    return {
      ok: result.status === 0,
      message: (result.stdout + result.stderr).trim(),
    };
  };
}

// Fetches every project, several at once, without changing its branches.
export function fetch(root, here, { only } = {}) {
  const count = (n) => `${n} ref${n === 1 ? '' : 's'} updated`;
  return eachProject(root, here, {
    only,
    verb: 'Fetching',
    past: 'Fetched',
    idle: 'Connecting',
    stopped: 'Stopped fetching.',
    async task(item, background) {
      const { failure, updated } = await fetchProject(item, background);
      return failure ?? done(updated ? count(updated) : 'up to date');
    },
    retry(item) {
      return fetchInTerminal(item) ?? done('fetched');
    },
  });
}
