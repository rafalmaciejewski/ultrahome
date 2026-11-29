import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { cli, fixture } from './helpers.mjs';

// Runs the CLI in `dir` and returns its exit code and its standard output,
// parsed: JSON and nothing else.
function json(dir, args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], {
    cwd: dir,
    encoding: 'utf8',
  });
  return { code: result.status, value: JSON.parse(result.stdout) };
}

test('status, pull, and validate print their results as JSON', (t) => {
  const { home, base, git, commit, source, config, command } = fixture(t);
  const sources = { a: source('a'), b: source('b') };
  config({
    projects: {
      a: { remote: sources.a },
      b: { remote: sources.b },
      missing: { remote: path.join(base, 'nowhere') },
    },
  });
  command('setup', { failure: true });
  const main = git(path.join(home, 'a'), 'branch', '--show-current');
  fs.writeFileSync(path.join(sources.a, 'CHANGES.md'), 'upstream\n');
  commit(sources.a);
  git(path.join(home, 'b'), 'switch', '-q', '--detach');

  const status = json(home, ['status', '--fetch']);
  assert.equal(status.code, 1);
  assert.equal(status.value.ok, false);
  assert.deepEqual(
    status.value.projects.map(({ id }) => id),
    ['a', 'b', 'missing'],
  );
  assert.deepEqual(status.value.projects[0], {
    id: 'a',
    status: 'warning',
    message: `${main}, 1 behind`,
    branch: main,
    commit: git(path.join(home, 'a'), 'rev-parse', 'HEAD'),
    upstream: `origin/${main}`,
    ahead: 0,
    behind: 1,
    changed: 0,
    untracked: 0,
    conflicts: 0,
  });
  assert.equal(status.value.projects[1].branch, null);
  // The home has no commits or remote yet, so it has nothing to fetch. It's
  // on the branch init chose, which needn't be Git's default, as the
  // projects' is.
  const homeBranch = git(home, 'branch', '--show-current');
  assert.deepEqual(status.value.home, {
    status: 'warning',
    message: `${homeBranch}, no upstream, 5 untracked files`,
    branch: homeBranch,
    commit: null,
    upstream: null,
    ahead: 0,
    behind: 0,
    changed: 0,
    untracked: 5,
    conflicts: 0,
  });
  assert.deepEqual(status.value.projects[2], {
    id: 'missing',
    status: 'failed',
    message: 'not cloned yet. Run npx ultrahome setup.',
  });

  const pull = json(home, ['pull']);
  assert.equal(pull.code, 1);
  assert.deepEqual(pull.value.projects.slice(0, 2), [
    { id: 'a', status: 'done', message: 'pulled 1 commit', commits: 1 },
    { id: 'b', status: 'skipped', message: "isn't on a branch" },
  ]);

  const failing = json(home, ['validate']);
  assert.equal(failing.code, 1);
  assert.equal(failing.value.ok, false);
  assert.match(failing.value.issues.join('\n'), /Missing checkout missing/);
  assert.deepEqual(failing.value.warnings, []);

  // A space with no projects still has the home. --only leaves it out.
  fs.mkdirSync(path.join(home, 'empty'));
  const empty = json(path.join(home, 'empty'), ['status']);
  assert.equal(empty.code, 0);
  assert.deepEqual(Object.keys(empty.value), ['ok', 'home', 'projects']);
  assert.deepEqual(empty.value.projects, []);
  assert.deepEqual(json(home, ['status', '--only', 'a']).value.home, undefined);
});
