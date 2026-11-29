import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture, resultLine } from './helpers.mjs';

test('--only narrows the projects a command works on', (t) => {
  const { home, git, commit, source, config, command, ultrahome } = fixture(t);
  const ids = ['a', 'b', 'c'];
  const sources = Object.fromEntries(ids.map((id) => [id, source(id)]));
  config({
    projects: Object.fromEntries(
      ids.map((id) => [id, { remote: sources[id] }]),
    ),
    spaces: { team: { projects: ['a', 'b'] } },
  });
  command('setup');
  const lines = (output) =>
    output.split('\n').filter((line) => /^. [abc] /.test(line));
  for (const id of ids) {
    fs.writeFileSync(path.join(sources[id], 'CHANGES.md'), 'upstream\n');
    commit(sources[id]);
  }

  // A list, given once or several times.
  const pulled = ultrahome(['pull', '--only', 'c,a']);
  assert.deepEqual(
    lines(pulled)
      .map((line) => line[2])
      .sort(),
    ['a', 'c'],
  );
  assert.match(pulled, resultLine('✔', 'a', 'pulled 1 commit'));
  assert.match(pulled, resultLine('✔', 'c', 'pulled 1 commit'));
  assert.doesNotMatch(pulled, /^. b /m);
  assert.match(pulled, /^✔ Pulled 2 projects$/m);
  assert.equal(git(path.join(home, 'b'), 'log', '-1', '--format=%s'), 'test');
  const ran = ultrahome(['run', '--only', 'b', '--only', 'c', 'true']);
  assert.match(ran, /^✔ Ran true in 2 projects$/m);
  assert.doesNotMatch(ran, /^. a /m);
  assert.equal(lines(ultrahome(['status', '--only', 'b'])).length, 1);
  assert.match(ultrahome(['fetch', '--only', 'a']), /^✔ Fetched 1 project$/m);
  assert.match(
    ultrahome(['checkout', '--only', 'a']),
    /^✔ Checked out the default branch of 1 project$/m,
  );

  // Only among the projects it works on from where it runs.
  assert.match(
    ultrahome(['pull', '--only', 'c'], {
      dir: path.join(home, 'team'),
      failure: true,
    }),
    /^✖ c isn't a project in team\. Its projects are a, b\.$/m,
  );
  assert.match(
    ultrahome(['status', '--only', 'x,y'], { failure: true }),
    /^✖ x, y aren't projects in the home\. Its projects are a, b, c\.$/m,
  );
});
