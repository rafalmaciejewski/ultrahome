import { currentBranch, git, gitInTerminal, hasChanges } from './git.mjs';
import { eachProject, say } from './projects.mjs';

// Pulls the current branch of each project from its upstream branch, with
// the user's own pull settings. It skips a project with uncommitted changes,
// unless `force` is set: then Git stashes the changes, pulls, and applies
// them again. If they conflict, Git leaves the conflicts in the checkout and
// keeps the changes stashed, and still succeeds.
export function pull(root, here, { force = false } = {}) {
  return eachProject(root, here, 'pull', (id, checkout) => {
    const branch = currentBranch(checkout);
    if (!branch) return `Skipped ${id}: it isn't on a branch.`;
    const upstream = ['config', '--get', `branch.${branch}.merge`];
    if (git(checkout, upstream, false).status !== 0)
      return `Skipped ${id}: its branch ${branch} has no upstream branch to pull from.`;
    if (!force && hasChanges(checkout))
      return `Skipped ${id}: it has uncommitted changes. Commit or stash them, or run npx ultrahome pull --force.`;
    say(`Pulling ${id}...`);
    const args = force ? ['pull', '--autostash'] : ['pull'];
    // A merge commit takes Git's message instead of opening an editor.
    if (!gitInTerminal(checkout, args, { GIT_MERGE_AUTOEDIT: 'no' }))
      return `Couldn't pull ${id}. See Git's output above.`;
    if (force && git(checkout, ['ls-files', '--unmerged']).stdout)
      return `Pulled ${id}, but its uncommitted changes conflict with what came in. Resolve the conflicts in ${id}. Git also kept the changes in its stash.`;
  });
}
