import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseStatus, summaryText } from '../src/status.mjs';
import { fixture, resultLine } from './helpers.mjs';

test('status shows each project that needs attention, and why', (t) => {
  const { home, base, git, commit, source, config, command, ultrahome } =
    fixture(t);
  const ids = ['clean', 'changed', 'behind', 'ahead', 'detached', 'local'];
  const sources = Object.fromEntries(ids.map((id) => [id, source(id)]));
  config({
    projects: {
      ...Object.fromEntries(ids.map((id) => [id, { remote: sources[id] }])),
      missing: { remote: path.join(base, 'nowhere') },
    },
    spaces: { team: { projects: ['clean', 'behind'] } },
  });
  command('setup', { failure: true });
  const dir = (id) => path.join(home, id);
  const main = git(dir('clean'), 'branch', '--show-current');
  fs.writeFileSync(path.join(dir('changed'), 'README.md'), 'local change\n');
  fs.writeFileSync(path.join(dir('changed'), 'new.txt'), 'new\n');
  fs.writeFileSync(path.join(sources.behind, 'CHANGES.md'), 'upstream\n');
  commit(sources.behind);
  git(dir('behind'), 'fetch', '-q');
  fs.writeFileSync(path.join(dir('ahead'), 'CHANGES.md'), 'local\n');
  commit(dir('ahead'));
  git(dir('detached'), 'switch', '-q', '--detach');
  git(dir('local'), 'switch', '-q', '-c', 'feature');

  const output = ultrahome(['status'], { failure: true });
  for (const line of [
    resultLine('✔', 'clean', main),
    resultLine('!', 'changed', `${main}, 1 changed file, 1 untracked file`),
    resultLine('!', 'behind', `${main}, 1 behind`),
    resultLine('!', 'ahead', `${main}, 1 ahead`),
    resultLine('!', 'local', 'feature, no upstream'),
    resultLine('✖', 'missing', 'not cloned yet. Run npx ultrahome setup.'),
  ])
    assert.match(output, line);
  assert.match(output, /^! detached +detached at [0-9a-f]{7}$/m);
  // The home has no commits yet. It's on its own branch, which init chose,
  // and Git's default can differ from that, as it does in the projects here.
  const homeBranch = git(home, 'branch', '--show-current');
  assert.match(
    output,
    new RegExp(
      `^! home +${homeBranch}, no upstream, \\d+ untracked files$`,
      'm',
    ),
  );
  assert.match(
    output,
    /^✖ 1 of 7 projects is clean and up to date, but the home isn't$/m,
  );

  // From a space, its projects. Without problems, it succeeds.
  git(dir('behind'), 'pull', '-q');
  assert.match(
    ultrahome(['status'], { dir: path.join(home, 'team') }),
    /^! All 2 projects are clean and up to date, but the home isn't$/m,
  );
});

test('status shows the home last, except in a project or with --only', (t) => {
  const { home, base, git, commit, source, config, command, ultrahome } =
    fixture(t);
  config({
    projects: { a: { remote: source('a') }, b: { remote: source('b') } },
    spaces: { team: { projects: ['a'] } },
  });
  command('setup');
  commit(home);
  const remote = path.join(base, 'home.git');
  git(base, 'init', '-q', '--bare', remote);
  git(home, 'remote', 'add', 'origin', remote);
  const main = git(home, 'branch', '--show-current');
  git(home, 'push', '-q', '-u', 'origin', main);
  const lines = (output) => output.split('\n');

  const clean = lines(ultrahome(['status']));
  assert.match(clean.at(-2), resultLine('✔', 'home', main));
  assert.equal(
    clean.at(-1),
    '✔ The home and all 2 projects are clean and up to date',
  );

  // A teammate pushes to the home. Fetching finds it. The bare remote's HEAD
  // follows Git's default branch, which needn't be the home's.
  const mate = path.join(base, 'mate');
  git(base, 'clone', '-q', '--branch', main, remote, mate);
  fs.writeFileSync(path.join(mate, 'NOTES.md'), 'notes\n');
  commit(mate);
  git(mate, 'push', '-q');
  const behind = lines(ultrahome(['status', '--fetch']));
  assert.match(behind.at(-2), resultLine('!', 'home', `${main}, 1 behind`));
  assert.equal(
    behind.at(-1),
    "! All 2 projects are clean and up to date, but the home isn't",
  );

  // From a space too, with the space's projects.
  assert.match(
    ultrahome(['status'], { dir: path.join(home, 'team') }),
    /^! home +.*\n! The project is clean and up to date, but the home isn't$/m,
  );

  // Not in a project, or with --only, which names projects.
  for (const [args, dir] of [
    [['status'], path.join(home, 'a')],
    [['status', '--only', 'a'], home],
  ]) {
    const output = ultrahome(args, { dir });
    assert.doesNotMatch(output, /home/);
    assert.match(output, /^✔ The project is clean and up to date$/m);
  }
});

test('status sums up the projects and the home', () => {
  const done = { status: 'done' };
  const warning = { status: 'warning' };
  for (const [args, text] of [
    [[2, 2], 'All 2 projects are clean and up to date'],
    [[1, 1], 'The project is clean and up to date'],
    [[1, 3], '1 of 3 projects clean and up to date'],
    [[2, 2, done], 'The home and all 2 projects are clean and up to date'],
    [[1, 1, done], 'The home and the project are clean and up to date'],
    [[1, 3, done], 'The home and 1 of 3 projects are clean and up to date'],
    [[0, 0, done], 'The home is clean and up to date'],
    [
      [2, 2, warning],
      "All 2 projects are clean and up to date, but the home isn't",
    ],
    [
      [1, 1, warning],
      "The project is clean and up to date, but the home isn't",
    ],
    [
      [1, 3, warning],
      "1 of 3 projects is clean and up to date, but the home isn't",
    ],
    [
      [0, 2, warning],
      "0 of 2 projects are clean and up to date, but the home isn't",
    ],
    [[0, 0, warning], "The home isn't clean and up to date"],
  ])
    assert.equal(summaryText(...args), text);
});

test('status reads Git porcelain output', () => {
  const info = parseStatus(
    [
      '# branch.oid 1234567890abcdef',
      '# branch.head main',
      '# branch.upstream origin/main',
      '# branch.ab +2 -3',
      '1 .M N... 100644 100644 100644 abc abc README.md',
      '2 R. N... 100644 100644 100644 abc abc R100 new.md\told.md',
      'u UU N... 100644 100644 100644 100644 a b c conflict.md',
      '? notes.txt',
    ].join('\n'),
  );
  assert.deepEqual(info, {
    branch: 'main',
    commit: '1234567890abcdef',
    upstream: 'origin/main',
    ahead: 2,
    behind: 3,
    changed: 2,
    untracked: 1,
    conflicts: 1,
  });
  assert.deepEqual(
    parseStatus('# branch.oid (initial)\n# branch.head (detached)'),
    {
      branch: undefined,
      commit: undefined,
      upstream: undefined,
      ahead: 0,
      behind: 0,
      changed: 0,
      untracked: 0,
      conflicts: 0,
    },
  );
});
