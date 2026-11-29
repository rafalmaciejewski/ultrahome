import path from 'node:path';
import { configEditor, Layout } from './config.mjs';
import { atomic, stat } from './filesystem.mjs';
import { currentBranch, git, matchingRemote } from './git.mjs';
import { inspectHome, locate } from './preflight.mjs';
import { gitIn } from './projects.mjs';
import {
  done,
  failed,
  nameWidth,
  report,
  row,
  shellQuote,
  summarize,
} from './report.mjs';
import { withLock } from './state.mjs';

// The branch to make the default of project `id`: `branch`, or else the
// branch its checkout is on. Teammates' first clones check out the default
// branch, so it has to be on the remote that points to the project. Returns
// the branch, or why it can't be the default, for a user in `here`, to read
// after the project's name, and as a sentence of its own.
function chooseBranch(root, here, id, spec, conflicts, branch) {
  const reason = chooseReason(root, here, id, spec, conflicts, branch);
  if (reason.issue === undefined) return reason;
  const sentence = conflicts.has(id) ? reason.issue : `${id} ${reason.issue}`;
  return { ...reason, sentence };
}

function chooseReason(root, here, id, spec, conflicts, branch) {
  const checkout = path.join(root, id);
  if (conflicts.has(id)) return { issue: conflicts.get(id) };
  if (!stat(checkout)?.isDirectory())
    return { issue: "isn't cloned yet. Run npx ultrahome setup." };
  const name = branch ?? currentBranch(checkout);
  if (name === undefined)
    return {
      issue:
        "isn't on a branch. Switch to the branch to make its default, or name it.",
    };
  // This also expands @{-1} to the branch checked out before.
  const checked = git(checkout, ['check-ref-format', '--branch', name], false);
  if (checked.status !== 0)
    return { issue: `can't use ${name}, which isn't a valid branch name.` };
  const valid = checked.stdout.trim();
  const remote = matchingRemote(checkout, spec.remote);
  const ref = `refs/remotes/${remote}/${valid}`;
  if (git(checkout, ['rev-parse', '-q', '--verify', ref], false).status !== 0)
    return {
      issue: `has no branch ${valid} from ${remote}, so clones couldn't check it out. Push it, or if it's new there, run ${gitIn(here, id)} fetch ${shellQuote(remote)}.`,
    };
  return { branch: valid };
}

// Sets the default branch of each project that `select(layout)` returns to
// `branch`, or else to its current branch, in one edit of the config.
// Returns each project's result by ID.
function setBranches(root, here, branch, select) {
  return withLock(root, () => {
    const { layout, conflicts } = inspectHome(root);
    const results = new Map();
    const changes = [];
    for (const id of select(layout)) {
      const spec = layout.repos.get(id);
      const chosen = chooseBranch(root, here, id, spec, conflicts, branch);
      const { issue, sentence, branch: name } = chosen;
      if (issue) results.set(id, { ...failed(issue), sentence });
      else if (spec.defaultBranch === name)
        results.set(id, { ...done(`already ${name}`), name, already: true });
      else {
        changes.push([id, name]);
        results.set(id, { ...done(`set to ${name}`), name });
      }
    }
    if (changes.length) {
      const editor = configEditor(layout.source);
      for (const [id, name] of changes)
        editor.set(['projects', id, 'defaultBranch'], name);
      const updated = editor.toString();
      new Layout(root, updated);
      atomic(layout.file, updated);
    }
    return results;
  });
}

// Sets the default branch of the project that `here` is in.
export async function setDefaultBranch(root, here, branch) {
  let id;
  const results = await setBranches(root, here, branch, (layout) => {
    ({ project: id } = locate(layout, here));
    if (!id)
      throw new Error(
        'Run default-branch from inside a project, to set the default branch of that project. To set the default branch of every project, run npx ultrahome set-default-branches from the home root.',
      );
    return [id];
  });
  const { status, sentence, name, already } = results.get(id);
  if (status === 'failed') return report([sentence]);
  return report(
    [],
    already
      ? `The default branch of ${id} is already ${name}`
      : `Set the default branch of ${id} to ${name}`,
  );
}

// Sets the default branch of every project. It runs only from the home root,
// since it changes every project's, whatever space it runs in.
export async function setDefaultBranches(root, here, branch) {
  if (here !== '.')
    throw new Error(
      `Run npx ultrahome set-default-branches from the home root, ${root}. It sets the default branch of every project. To set one project's, run npx ultrahome default-branch inside it.`,
    );
  const results = await setBranches(root, here, branch, (layout) => [
    ...layout.repos.keys(),
  ]);
  const width = nameWidth([...results.keys()]);
  for (const [id, result] of results)
    process.stdout.write(row(id, result, width));
  return summarize(results, 'Set the default branch of');
}
