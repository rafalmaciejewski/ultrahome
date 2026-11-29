import { ghCredentials } from './gh.mjs';
import { currentBranch, git, gitInTerminal, hasChanges } from './git.mjs';
import { eachProject } from './projects.mjs';
import { done, failed, skipped } from './report.mjs';

function head(checkout) {
  return git(
    checkout,
    ['rev-parse', '-q', '--verify', 'HEAD'],
    false,
  ).stdout.trim();
}

// What a pull of `checkout`, which was at `before`, brought in: the commits
// its upstream branch has that it didn't. With `force`, it also checks
// whether the stashed changes came back with conflicts.
function pulled(checkout, before, force) {
  if (force && git(checkout, ['ls-files', '--unmerged']).stdout)
    return failed(
      'pulled, but your uncommitted changes conflict with what came in. Resolve the conflicts. Git also kept the changes in its stash.',
    );
  if (head(checkout) === before)
    return { ...done('already up to date'), data: { commits: 0 } };
  const range = before ? `${before}..@{upstream}` : '@{upstream}';
  const count = Number(
    git(checkout, ['rev-list', '--count', range], false).stdout.trim(),
  );
  return {
    ...done(
      count ? `pulled ${count} commit${count === 1 ? '' : 's'}` : 'updated',
    ),
    data: { commits: count },
  };
}

// Pulls the current branch of each project from its upstream branch, with
// the user's own pull settings, several at once. It skips a project with
// uncommitted changes, unless `force` is set: then Git stashes the changes,
// pulls, and applies them again. If they conflict, Git leaves the conflicts
// in the checkout and keeps the changes stashed.
export function pull(root, here, { force = false, json = false, only } = {}) {
  // Asks gh for its hosts only once a project pulls.
  const args = () => [
    ...ghCredentials(),
    'pull',
    ...(force ? ['--autostash'] : []),
  ];
  return eachProject(root, here, {
    json,
    only,
    verb: 'Pulling',
    past: 'Pulled',
    idle: 'Connecting',
    stopped: 'Stopped pulling.',
    async task({ checkout }, background) {
      const branch = currentBranch(checkout);
      if (!branch) return skipped("isn't on a branch");
      const upstream = ['config', '--get', `branch.${branch}.merge`];
      if (git(checkout, upstream, false).status !== 0)
        return skipped(`its branch ${branch} has no upstream branch`);
      if (!force && hasChanges(checkout))
        return skipped(
          'has uncommitted changes. Commit or stash them, or run npx ultrahome pull --force.',
        );
      const before = head(checkout);
      const result = await background(checkout, [...args(), '--progress']);
      if (!result.ok) return failed("couldn't pull", result.message);
      return pulled(checkout, before, force);
    },
    // Git shows its own output and prompts on the terminal.
    retry({ checkout }) {
      const before = head(checkout);
      if (!gitInTerminal(checkout, args(), { GIT_MERGE_AUTOEDIT: 'no' }))
        return failed("couldn't pull. See Git's output above.");
      return pulled(checkout, before, force);
    },
  });
}
