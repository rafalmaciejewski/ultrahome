import { currentBranch, git, hasChanges, matchingRemote } from './git.mjs';
import { eachProject } from './projects.mjs';
import { fetchInTerminal, fetchProject, gitNow } from './fetch.mjs';
import { done, failed, shellQuote, skipped } from './report.mjs';

const exists = (checkout, ref) =>
  git(checkout, ['rev-parse', '-q', '--verify', ref], false).status === 0;

// The default branch of the project `spec` in `checkout`, whose remote that
// points to the project is `remote`. The config's defaultBranch wins over
// the branch that the remote's HEAD points to. Undefined when there's
// neither.
function defaultBranch(checkout, spec, remote) {
  if (spec.defaultBranch) return spec.defaultBranch;
  const prefix = `refs/remotes/${remote}/`;
  const result = git(checkout, ['symbolic-ref', '-q', `${prefix}HEAD`], false);
  const ref = result.stdout.trim();
  const found = result.status === 0 && ref.startsWith(prefix);
  return found ? ref.slice(prefix.length) : undefined;
}

// Switches the project of `item` to `named`, or to its default branch when
// that's undefined, running Git with `run(cwd, args)`. A named branch that
// the project doesn't have, locally or from its remote, starts at the
// project's HEAD.
async function switchProject(
  { id, checkout: dir, spec, gitHere },
  run,
  { force, branch: named },
) {
  const remote = matchingRemote(dir, spec.remote);
  const branch = named ?? defaultBranch(dir, spec, remote);
  if (!branch)
    return skipped(
      `Ultrahome can't tell its default branch, since ${remote}/HEAD isn't set. Set it with ${gitHere} remote set-head ${shellQuote(remote)} --auto, or run npx ultrahome default-branch <branch> in ${id}.`,
    );
  if (currentBranch(dir) === branch) return done(`already on ${branch}`);
  if (!force && hasChanges(dir)) {
    const again = named ? ` ${shellQuote(named)}` : '';
    return skipped(
      `has uncommitted changes. Commit or stash them, or run npx ultrahome checkout --force${again}.`,
    );
  }
  // A branch that's only on the remote gets a local branch that tracks it.
  // Naming the remote matters in a fork setup, where several have it.
  const tracked = `refs/remotes/${remote}/${branch}`;
  let args;
  let switched = `switched to ${branch}`;
  if (exists(dir, `refs/heads/${branch}`)) args = ['switch', branch];
  else if (remote && exists(dir, tracked))
    args = ['switch', '-c', branch, '--track', tracked];
  else if (named) {
    args = ['switch', '-c', branch, '--no-track'];
    switched = `switched to new branch ${branch}`;
  } else
    return skipped(
      `has no branch ${branch}, locally or from ${remote}. If it's new, run npx ultrahome checkout --fetch.`,
    );
  const result = await run(dir, [...args, '--progress']);
  if (!result.ok) return failed(`couldn't switch to ${branch}`, result.message);
  return done(switched);
}

// Throws unless `branch` is a name Git takes for a new branch.
function checkBranchName(root, branch) {
  const valid =
    !branch.startsWith('-') &&
    branch !== 'HEAD' &&
    git(root, ['check-ref-format', `refs/heads/${branch}`], false).status === 0;
  if (!valid) throw new Error(`${branch} isn't a valid branch name.`);
}

// Switches each project to `branch`, or to its default branch when it's
// undefined, several at once, after fetching it if `fetch` is set. A
// project that doesn't have `branch`, locally or from its remote, gets it
// as a new branch at its HEAD. It skips a project with uncommitted
// changes, unless `force` is set: then Git carries the changes over to the
// branch, and refuses to switch if that would overwrite them.
export function checkout(
  root,
  here,
  { force = false, fetch = false, only, branch } = {},
) {
  if (branch !== undefined) checkBranchName(root, branch);
  const options = { force, branch };
  return eachProject(root, here, {
    only,
    verb: fetch ? 'Fetching and checking out' : 'Checking out',
    past: branch
      ? `Checked out ${branch} in`
      : 'Checked out the default branch of',
    idle: fetch ? 'Connecting' : undefined,
    stopped: 'Stopped switching branches.',
    async task(item, background) {
      if (fetch) {
        const { failure } = await fetchProject(item, background);
        if (failure) return failure;
      }
      return switchProject(item, background, options);
    },
    // A fetch that needed to prompt runs again on the terminal.
    retry:
      fetch &&
      ((item) =>
        fetchInTerminal(item) ??
        switchProject(item, gitNow(item.checkout), options)),
  });
}
