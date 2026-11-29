import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture, resultLine } from './helpers.mjs';

// A home with projects a, b, and c, where team links a and b.
function workspace(t) {
  const context = fixture(t);
  const { source, config, command } = context;
  config({
    projects: Object.fromEntries(
      ['a', 'b', 'c'].map((id) => [id, { remote: source(id) }]),
    ),
    spaces: { team: { projects: ['a', 'b'] } },
  });
  command('setup');
  return context;
}

test('run runs a shell command in each checkout and shows its output', (t) => {
  const { home, ultrahome } = workspace(t);
  const output = ultrahome([
    'run',
    'echo "$ULTRAHOME_PROJECT in $(basename "$PWD")" && echo second line',
  ]);
  for (const id of ['a', 'b', 'c'])
    assert.match(
      output,
      new RegExp(`^✔ ${id}  done\\n {4}${id} in ${id}\\n {4}second line$`, 'm'),
    );
  assert.match(output, /^✔ Ran echo .* in 3 projects$/m);

  // From a space, its projects, with options after the command passed on.
  const team = ultrahome(['run', 'git', 'rev-parse', '--show-toplevel'], {
    dir: path.join(home, 'team'),
  });
  assert.match(team, resultLine('✔', 'a', 'done'));
  assert.match(team, new RegExp(`\\n {4}${path.join(home, 'b')}$`, 'm'));
  assert.doesNotMatch(team, /^. c /m);
});

test('run passes several arguments as they are, and reports failures', (t) => {
  const { home, ultrahome } = workspace(t);
  // No shell splits or expands the arguments.
  assert.match(
    ultrahome(
      ['run', '--', 'node', '-e', 'console.log(process.argv[1])', 'a b $HOME'],
      {
        dir: path.join(home, 'a'),
      },
    ),
    /^✔ a +done\n {4}a b \$HOME$/m,
  );
  const failed = ultrahome(
    [
      'run',
      '-j',
      '1',
      'test "$ULTRAHOME_PROJECT" != b || { echo broken >&2; exit 3; }',
    ],
    { failure: true },
  );
  assert.match(failed, /^✖ b +exited with code 3\n {4}broken$/m);
  assert.match(failed, /^✖ Ran .* in 2 of 3 projects, 1 failed$/m);
  // One argument goes to the shell, which reports a missing command.
  assert.match(
    ultrahome(['run', 'no-such-command-here'], { failure: true }),
    /^✖ a +exited with code 127\n {4}.*no-such-command-here/m,
  );
  assert.match(
    ultrahome(['run', '--', 'no-such-command-here', 'x'], { failure: true }),
    /^✖ a +couldn't run no-such-command-here\n {4}spawn no-such-command-here ENOENT$/m,
  );
  assert.match(
    ultrahome(['run', '-j', '0', 'true'], { failure: true }),
    /Give a whole number of 1 or more/,
  );
  fs.rmSync(path.join(home, 'c'), { recursive: true });
  assert.match(
    ultrahome(['run', 'true'], { failure: true }),
    resultLine('✖', 'c', 'not cloned yet. Run npx ultrahome setup.'),
  );
});
