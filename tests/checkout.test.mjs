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
      "has no branch nope, locally or from origin. If it's new, run npx ultrahome checkout --fetch.",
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

test('checkout <branch> switches each project to the branch, and creates it where needed', (t) => {
  const { home, git, commit, source, config, command, ultrahome } = fixture(t);
  const a = source('a');
  const b = source('b');
  const c = source('c');
  // b's remote has the branch, with a commit of its own.
  git(b, 'switch', '-q', '-c', 'feature/x');
  fs.writeFileSync(path.join(b, 'remote.txt'), 'remote\n');
  commit(b);
  git(b, 'switch', '-q', '-');
  config({
    projects: { a: { remote: a }, b: { remote: b }, c: { remote: c } },
    spaces: { team: { projects: ['a', 'b'] }, other: { projects: ['c'] } },
  });
  command('setup');
  const dir = (id) => path.join(home, id);
  const branch = (id) => git(dir(id), 'branch', '--show-current');
  const main = branch('a');
  // a has the branch locally, and c is on a branch of its own with a commit
  // of its own, where the new branch starts.
  git(dir('a'), 'branch', 'feature/x');
  git(dir('c'), 'switch', '-q', '-c', 'wip');
  fs.writeFileSync(path.join(dir('c'), 'wip.txt'), 'wip\n');
  commit(dir('c'));
  const wip = git(dir('c'), 'rev-parse', 'HEAD');

  const output = ultrahome(['checkout', 'feature/x']);
  assert.match(output, resultLine('✔', 'a', 'switched to feature/x'));
  assert.match(output, resultLine('✔', 'b', 'switched to feature/x'));
  assert.match(
    output,
    resultLine('✔', 'c', 'switched to new branch feature/x'),
  );
  assert.match(output, /^✔ Checked out feature\/x in 3 projects$/m);
  assert.deepEqual(['a', 'b', 'c'].map(branch), Array(3).fill('feature/x'));
  // b's tracks the remote's, and c's starts where it was and tracks nothing.
  assert.equal(git(dir('b'), 'config', 'branch.feature/x.remote'), 'origin');
  assert.ok(fs.existsSync(path.join(dir('b'), 'remote.txt')));
  assert.equal(git(dir('c'), 'rev-parse', 'HEAD'), wip);
  assert.equal(
    git(dir('c'), 'config', '--default', '', 'branch.feature/x.remote'),
    '',
  );

  // Again, each is there already. Without a branch, back to the defaults.
  assert.match(
    ultrahome(['checkout', 'feature/x']),
    resultLine('✔', 'c', 'already on feature/x'),
  );
  ultrahome(['checkout']);
  assert.deepEqual(['a', 'b', 'c'].map(branch), Array(3).fill(main));

  // From a space, its projects, with --only too. A project with
  // uncommitted changes is skipped, with the command that switches it.
  fs.writeFileSync(path.join(dir('b'), 'README.md'), 'local change\n');
  const skipped = ultrahome(['checkout', 'feature/y'], {
    dir: path.join(home, 'team'),
    failure: true,
  });
  assert.match(
    skipped,
    resultLine('✔', 'a', 'switched to new branch feature/y'),
  );
  assert.match(
    skipped,
    resultLine(
      '–',
      'b',
      'has uncommitted changes. Commit or stash them, or run npx ultrahome checkout --force feature/y.',
    ),
  );
  assert.match(
    skipped,
    /^– Checked out feature\/y in 1 of 2 projects, 1 skipped$/m,
  );
  assert.equal(branch('c'), main);
  // --force carries the changes over to the new branch.
  ultrahome(['checkout', '--force', 'feature/y', '--only', 'b'], {
    dir: path.join(home, 'team'),
  });
  assert.equal(branch('b'), 'feature/y');
  assert.equal(
    fs.readFileSync(path.join(dir('b'), 'README.md'), 'utf8'),
    'local change\n',
  );

  // A name Git wouldn't take for a branch changes nothing.
  for (const name of ['a..b', 'HEAD'])
    assert.match(
      ultrahome(['checkout', name], { failure: true }),
      new RegExp(
        `^✖ ${name.replaceAll('.', '\\.')} isn't a valid branch name\\.$`,
        'm',
      ),
    );
  assert.deepEqual(['a', 'b', 'c'].map(branch), [
    'feature/y',
    'feature/y',
    main,
  ]);
});
