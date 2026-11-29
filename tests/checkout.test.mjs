import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture, resultLine } from './helpers.mjs';

test('checkout switches the projects of the home, a space, or one project to their default branches', (t) => {
  const { home, git, source, config, command, ultrahome } = fixture(t);
  const a = source('a');
  const b = source('b');
  git(b, 'branch', 'develop');
  const c = source('c');
  config({
    projects: {
      a: { remote: a },
      b: { remote: b, defaultBranch: 'develop' },
      c: { remote: c },
    },
    spaces: { team: { projects: ['a', 'b'] }, other: { projects: ['c'] } },
  });
  command('setup');
  const main = git(a, 'branch', '--show-current');
  const branch = (id) => git(path.join(home, id), 'branch', '--show-current');
  for (const id of ['a', 'b', 'c'])
    git(path.join(home, id), 'switch', '-q', '-c', 'feature');
  // Names that make Git shorten the branch and the remote's HEAD.
  git(path.join(home, 'a'), 'tag', main);
  git(path.join(home, 'a'), 'branch', `origin/${main}`, `refs/heads/${main}`);

  // From a space, its projects. The config's defaultBranch wins over the
  // remote's default.
  const output = ultrahome(['checkout'], { dir: path.join(home, 'team') });
  assert.match(output, resultLine('✔', 'a', `switched to ${main}`));
  assert.match(output, resultLine('✔', 'b', 'switched to develop'));
  assert.match(output, /^✔ Checked out the default branch of 2 projects$/m);
  assert.deepEqual(['a', 'b'].map(branch), [main, 'develop']);
  assert.notEqual(branch('c'), main);

  // From inside a project, only that project. A default branch that's only
  // on the remote gets a local branch that tracks it, even when another
  // remote has a branch of the same name.
  const checkout = path.join(home, 'c');
  git(checkout, 'branch', '-q', '-D', main);
  git(checkout, 'remote', 'add', 'fork', a);
  git(checkout, 'fetch', '-q', 'fork');
  // A local branch named like the remote's doesn't get in the way either.
  git(checkout, 'branch', '-q', `origin/${main}`);
  fs.mkdirSync(path.join(checkout, 'docs'));
  ultrahome(['checkout'], { dir: path.join(home, 'other/c/docs') });
  assert.equal(branch('c'), main);
  assert.equal(git(checkout, 'config', `branch.${main}.remote`), 'origin');
  assert.equal(
    git(checkout, 'config', `branch.${main}.merge`),
    `refs/heads/${main}`,
  );

  // From the home root, every project. Those already on their default
  // branch stay there.
  git(path.join(home, 'a'), 'switch', '-q', 'feature');
  const all = ultrahome(['checkout']);
  assert.match(all, resultLine('✔', 'b', 'already on develop'));
  assert.match(all, resultLine('✔', 'c', `already on ${main}`));
  assert.deepEqual(['a', 'b', 'c'].map(branch), [main, 'develop', main]);

  // An empty space has nothing to switch.
  fs.mkdirSync(path.join(home, 'empty'));
  assert.match(
    ultrahome(['checkout'], { dir: path.join(home, 'empty') }),
    /^No projects here$/m,
  );
  command('validate');
});

test('checkout skips projects it cannot switch, and --force switches uncommitted changes', (t) => {
  const { home, git, commit, source, config, ultrahome, command } = fixture(t);
  const ids = ['dirty', 'conflict', 'unknown', 'missing-branch', 'clean'];
  config({
    projects: Object.fromEntries(ids.map((id) => [id, { remote: source(id) }])),
  });
  command('setup');
  const main = git(path.join(home, 'clean'), 'branch', '--show-current');
  for (const id of ids)
    git(path.join(home, id), 'switch', '-q', '-c', 'feature');
  const dir = (id) => path.join(home, id);
  fs.writeFileSync(path.join(dir('dirty'), 'README.md'), 'local change\n');
  // A file that differs on the feature branch can't carry a change over.
  fs.writeFileSync(path.join(dir('conflict'), 'README.md'), 'feature\n');
  commit(dir('conflict'));
  fs.writeFileSync(path.join(dir('conflict'), 'README.md'), 'local change\n');
  git(dir('unknown'), 'remote', 'set-head', 'origin', '--delete');
  const file = path.join(home, '.ultrahome.json');
  const layout = JSON.parse(fs.readFileSync(file, 'utf8'));
  layout.projects['missing-branch'].defaultBranch = 'nope';
  fs.writeFileSync(file, JSON.stringify(layout));

  const output = ultrahome(['checkout'], { failure: true });
  const uncommitted =
    'has uncommitted changes. Commit or stash them, or run npx ultrahome checkout --force.';
  for (const line of [
    resultLine('–', 'dirty', uncommitted),
    resultLine('–', 'conflict', uncommitted),
    resultLine(
      '–',
      'unknown',
      "Ultrahome can't tell its default branch, since origin/HEAD isn't set. Set it with git -C unknown remote set-head origin --auto, or run npx ultrahome default-branch <branch> in unknown.",
    ),
    resultLine(
      '–',
      'missing-branch',
      "has no branch nope, locally or from origin. If it's new, run git -C missing-branch fetch origin.",
    ),
  ])
    assert.match(output, line);
  assert.match(
    output,
    /^– Checked out the default branch of 1 of 5 projects, 4 skipped$/m,
  );
  // The commands it suggests work from where it runs.
  fs.mkdirSync(path.join(dir('unknown'), 'docs'));
  assert.match(
    ultrahome(['checkout'], {
      dir: path.join(dir('unknown'), 'docs'),
      failure: true,
    }),
    /Set it with git -C \.\. remote set-head origin --auto/,
  );
  assert.match(
    ultrahome(['checkout'], { dir: dir('unknown'), failure: true }),
    /Set it with git remote set-head origin --auto/,
  );
  const branch = (id) => git(dir(id), 'branch', '--show-current');
  assert.deepEqual(ids.map(branch), [
    'feature',
    'feature',
    'feature',
    'feature',
    main,
  ]);

  // With --force, Git carries changes over, unless it would overwrite them.
  const forced = ultrahome(['checkout', '--force'], { failure: true });
  assert.match(
    forced,
    resultLine('✖', 'conflict', `couldn't switch to ${main}`),
  );
  // Git's own error goes below the project's line.
  assert.match(forced, /\n {4}error: .*would be overwritten/);
  assert.equal(branch('dirty'), main);
  assert.equal(
    fs.readFileSync(path.join(dir('dirty'), 'README.md'), 'utf8'),
    'local change\n',
  );
  assert.equal(branch('conflict'), 'feature');
  assert.equal(
    fs.readFileSync(path.join(dir('conflict'), 'README.md'), 'utf8'),
    'local change\n',
  );
});
