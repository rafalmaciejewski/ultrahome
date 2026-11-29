import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseStatus } from '../src/status.mjs';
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
  assert.match(output, /^✖ 1 of 7 projects clean and up to date$/m);

  // From a space, its projects. Without problems, it succeeds.
  git(dir('behind'), 'pull', '-q');
  assert.match(
    ultrahome(['status'], { dir: path.join(home, 'team') }),
    /^✔ All 2 projects are clean and up to date$/m,
  );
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
