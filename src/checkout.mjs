import { currentBranch, git, hasChanges, matchingRemote } from './git.mjs';
import { eachProject } from './projects.mjs';
import { done, failed, shellQuote, skipped } from './report.mjs';

const exists = (checkout, ref) =>
  git(checkout, ['rev-parse', '-q', '--verify', ref], false).status === 0;

// The default branch of the project `spec` in `checkout`, and the remote
// that points to the project. The config's defaultBranch wins over the
// branch that the remote's HEAD points to. The branch is undefined when
// there's neither.
function defaultBranch(checkout, spec) {
  const remote = matchingRemote(checkout, spec.remote);
  if (spec.defaultBranch) return { remote, branch: spec.defaultBranch };
  const prefix = `refs/remotes/${remote}/`;
  const result = git(checkout, ['symbolic-ref', '-q', `${prefix}HEAD`], false);
  const ref = result.stdout.trim();
  const found = result.status === 0 && ref.startsWith(prefix);
  return { remote, branch: found ? ref.slice(prefix.length) : undefined };
}

// Switches each project to its default branch, several at once. It skips a
// project with uncommitted changes, unless `force` is set: then Git carries
// the changes over to the branch, and refuses to switch if that would
// overwrite them.
export function checkout(root, here, { force = false } = {}) {
  return eachProject(root, here, {
    verb: 'Checking out',
    past: 'Checked out the default branch of',
    stopped: 'Stopped switching branches.',
    async task({ id, checkout: dir, spec, gitHere }, background) {
      const { remote, branch } = defaultBranch(dir, spec);
      const quoted = shellQuote(remote);
      if (!branch)
        return skipped(
          `Ultrahome can't tell its default branch, since ${remote}/HEAD isn't set. Set it with ${gitHere} remote set-head ${quoted} --auto, or run npx ultrahome default-branch <branch> in ${id}.`,
        );
      if (currentBranch(dir) === branch) return done(`already on ${branch}`);
      if (!force && hasChanges(dir))
        return skipped(
          'has uncommitted changes. Commit or stash them, or run npx ultrahome checkout --force.',
        );
      // A branch that's only on the remote gets a local branch that tracks
      // it. Naming the remote matters in a fork setup, where several have it.
      const tracked = `refs/remotes/${remote}/${branch}`;
      let args;
      if (exists(dir, `refs/heads/${branch}`)) args = ['switch', branch];
      else if (exists(dir, tracked))
        args = ['switch', '-c', branch, '--track', tracked];
      else
        return skipped(
          `has no branch ${branch}, locally or from ${remote}. If it's new, run ${gitHere} fetch ${quoted}.`,
        );
      const result = await background(dir, [...args, '--progress']);
      if (!result.ok)
        return failed(`couldn't switch to ${branch}`, result.message);
      return done(`switched to ${branch}`);
    },
  });
}
