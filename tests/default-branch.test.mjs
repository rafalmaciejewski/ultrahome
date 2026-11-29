import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture, resultLine } from './helpers.mjs';

// A home with projects cloned from local repos that have a develop branch.
function workspace(t, ids) {
  const context = fixture(t);
  const { home, git, source, config, command } = context;
  const sources = ids.map((id) => {
    const remote = source(id);
    git(remote, 'branch', 'develop');
    return [id, { remote }];
  });
  config({
    projects: Object.fromEntries(sources),
    spaces: { team: { projects: ids } },
  });
  command('setup');
  const main = git(path.join(home, ids[0]), 'branch', '--show-current');
  const defaults = () =>
    Object.fromEntries(
      Object.entries(JSON.parse(context.read()).projects).map(([id, spec]) => [
        id,
        spec.defaultBranch,
      ]),
    );
  return { ...context, main, defaults };
}

test('default-branch sets the default branch of the project it runs in', (t) => {
  const { home, git, main, defaults, ultrahome, command } = workspace(t, [
    'a',
    'b',
  ]);
  const a = path.join(home, 'a');
  assert.match(
    ultrahome(['default-branch'], { dir: a }),
    new RegExp(`^✔ Set the default branch of a to ${main}$`, 'm'),
  );
  assert.deepEqual(defaults(), { a: main, b: undefined });

  // From a subdirectory or through a space's link, and for the branch it's on.
  git(a, 'switch', '-q', 'develop');
  fs.mkdirSync(path.join(a, 'docs'));
  ultrahome(['default-branch'], { dir: path.join(home, 'team/a/docs') });
  assert.deepEqual(defaults(), { a: 'develop', b: undefined });
  assert.match(
    ultrahome(['default-branch', 'develop'], { dir: a }),
    /^✔ The default branch of a is already develop$/m,
  );
  // Another branch by name, which checkout then switches to.
  ultrahome(['default-branch', main], { dir: path.join(home, 'b') });
  assert.deepEqual(defaults(), { a: 'develop', b: main });
  git(path.join(home, 'b'), 'switch', '-q', 'develop');
  ultrahome(['checkout']);
  assert.equal(git(path.join(home, 'b'), 'branch', '--show-current'), main);
  command('validate');
});

test('default-branch refuses branches that clones could not check out', (t) => {
  const { home, git, read, ultrahome } = workspace(t, ['a']);
  const a = path.join(home, 'a');
  const before = read();
  for (const [dir, message] of [
    [home, /Run default-branch from inside a project/],
    [path.join(home, 'team'), /Run default-branch from inside a project/],
  ])
    assert.match(
      ultrahome(['default-branch'], { dir, failure: true }),
      message,
    );
  git(a, 'switch', '-q', '-c', 'feature');
  assert.match(
    ultrahome(['default-branch'], { dir: a, failure: true }),
    /a has no branch feature from origin, so clones couldn't check it out\. Push it, or if it's new there, run git fetch origin\./,
  );
  assert.match(
    ultrahome(['default-branch', 'a..b'], { dir: a, failure: true }),
    /a can't use a\.\.b, which isn't a valid branch name\./,
  );
  git(a, 'switch', '-q', '--detach');
  assert.match(
    ultrahome(['default-branch'], { dir: a, failure: true }),
    /a isn't on a branch\. Switch to the branch to make its default, or name it\./,
  );
  assert.equal(read(), before);
});

test('default-branch renames baseBranch, the old name of defaultBranch', (t) => {
  const { home, base, read, ultrahome } = workspace(t, ['a']);
  fs.writeFileSync(
    path.join(home, '.ultrahome.json'),
    JSON.stringify({
      version: 1,
      projects: { a: { remote: path.join(base, 'a'), baseBranch: 'develop' } },
    }),
  );
  ultrahome(['default-branch', 'develop'], { dir: path.join(home, 'a') });
  assert.match(read(), /"baseBranch"/);
  ultrahome(['default-branch'], { dir: path.join(home, 'a') });
  assert.doesNotMatch(read(), /baseBranch/);
});

test('set-default-branches sets the default branch of every project from the home root', (t) => {
  const { home, base, git, main, read, defaults, ultrahome, command } =
    workspace(t, ['a', 'b', 'c']);
  git(path.join(home, 'b'), 'switch', '-q', 'develop');
  const output = ultrahome(['set-default-branches']);
  assert.match(output, resultLine('✔', 'a', `set to ${main}`));
  assert.match(output, resultLine('✔', 'b', 'set to develop'));
  assert.match(output, /^✔ Set the default branch of 3 projects$/m);
  assert.deepEqual(defaults(), { a: main, b: 'develop', c: main });

  // A branch by name, for every project that has it. The rest are reported.
  git(path.join(base, 'c'), 'branch', '-q', '-D', 'develop');
  git(path.join(home, 'c'), 'fetch', '-q', '--prune', 'origin');
  const named = ultrahome(['set-default-branches', 'develop'], {
    failure: true,
  });
  assert.match(named, resultLine('✔', 'b', 'already develop'));
  assert.match(named, /^✖ c +has no branch develop from origin/m);
  assert.match(
    named,
    /^✖ Set the default branch of 2 of 3 projects, 1 failed$/m,
  );
  assert.deepEqual(defaults(), { a: 'develop', b: 'develop', c: main });

  // It runs only from the home root.
  const before = read();
  for (const dir of [path.join(home, 'team'), path.join(home, 'a')])
    assert.match(
      ultrahome(['set-default-branches'], { dir, failure: true }),
      /Run npx ultrahome set-default-branches from the home root/,
    );
  assert.match(
    ultrahome(['default-branch'], { failure: true }),
    /run npx ultrahome set-default-branches from the home root/,
  );
  assert.equal(read(), before);
  command('validate');
});
