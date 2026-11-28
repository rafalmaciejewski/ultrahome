import path from 'node:path';
import { configEditor, Layout } from './config.mjs';
import { atomic, stat } from './filesystem.mjs';
import { currentBranch, git, matchingRemote } from './git.mjs';
import { inspectHome, locate } from './preflight.mjs';
import { gitIn } from './projects.mjs';
import { printable, report, shellQuote } from './report.mjs';
import { withLock } from './state.mjs';

// The branch to make the default of project `id`: `branch`, or else the
// branch its checkout is on. Teammates' first clones check out the default
// branch, so it has to be on the remote that points to the project. Returns
// the branch, or why it can't be the default, for a user in `here`.
function chooseBranch(root, here, id, spec, conflicts, branch) {
  const checkout = path.join(root, id);
  if (conflicts.has(id)) return { issue: conflicts.get(id) };
  if (!stat(checkout)?.isDirectory())
    return { issue: `Missing checkout ${id}. Run npx ultrahome setup.` };
  const name = branch ?? currentBranch(checkout);
  if (name === undefined)
    return {
      issue: `${id} isn't on a branch. Switch to the branch to make its default, or name it.`,
    };
  // This also expands @{-1} to the branch checked out before.
  const checked = git(checkout, ['check-ref-format', '--branch', name], false);
  if (checked.status !== 0)
    return { issue: `${name} isn't a valid branch name.` };
  const valid = checked.stdout.trim();
  const remote = matchingRemote(checkout, spec.remote);
  const ref = `refs/remotes/${remote}/${valid}`;
  if (git(checkout, ['rev-parse', '-q', '--verify', ref], false).status !== 0)
    return {
      issue: `${id} has no branch ${valid} from ${remote}, so clones couldn't check it out. Push it, or if it's new there, run ${gitIn(here, id)} fetch ${shellQuote(remote)}.`,
    };
  return { branch: valid };
}

// Sets the default branch of each project that `select(layout)` returns to
// `branch`, or else to its current branch, in one edit of the config.
function setBranches(root, here, branch, action, select) {
  return withLock(root, () => {
    const { layout, conflicts } = inspectHome(root);
    const issues = [];
    const changes = [];
    for (const id of select(layout)) {
      const spec = layout.repos.get(id);
      const chosen = chooseBranch(root, here, id, spec, conflicts, branch);
      if (chosen.issue) issues.push(chosen.issue);
      else if (spec.defaultBranch !== chosen.branch)
        changes.push([id, chosen.branch]);
      else
        console.log(
          printable(`The default branch of ${id} is already ${chosen.branch}`),
        );
    }
    if (changes.length) {
      const editor = configEditor(layout.source);
      for (const [id, name] of changes)
        editor.set(['projects', id, 'defaultBranch'], name);
      const updated = editor.toString();
      new Layout(root, updated);
      atomic(layout.file, updated);
      for (const [id, name] of changes)
        console.log(printable(`Set the default branch of ${id} to ${name}`));
    }
    return report(action, issues);
  });
}

// Sets the default branch of the project that `here` is in.
export function setDefaultBranch(root, here, branch) {
  return setBranches(root, here, branch, 'default-branch', (layout) => {
    const { project } = locate(layout, here);
    if (!project)
      throw new Error(
        'Run default-branch from inside a project, to set the default branch of that project. To set the default branch of every project, run npx ultrahome set-default-branches from the home root.',
      );
    return [project];
  });
}

// Sets the default branch of every project. It runs only from the home root,
// since it changes every project's, whatever space it runs in.
export function setDefaultBranches(root, here, branch) {
  if (here !== '.')
    throw new Error(
      `Run npx ultrahome set-default-branches from the home root, ${root}. It sets the default branch of every project. To set one project's, run npx ultrahome default-branch inside it.`,
    );
  return setBranches(root, here, branch, 'set-default-branches', (layout) => [
    ...layout.repos.keys(),
  ]);
}
