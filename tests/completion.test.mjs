import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { cli, run } from './helpers.mjs';

const script = (shell) =>
  run('.', process.execPath, [cli, 'completion', shell]);
const has = (shell) =>
  spawnSync('sh', ['-c', `command -v ${shell}`]).status === 0;

// What Bash completion offers after the words of `line`.
function bashComplete(line) {
  const words = line.split(' ');
  const program = `
${script('bash')}
COMP_WORDS=(${words.map((word) => `'${word}'`).join(' ')})
COMP_CWORD=${words.length - 1}
_ultrahome
printf '%s\\n' "\${COMPREPLY[@]}"`;
  return run('.', 'bash', ['-c', program]).split('\n').filter(Boolean);
}

test('bash completes commands, aliases, and options', () => {
  assert.deepEqual(bashComplete('ultrahome st'), ['status']);
  assert.deepEqual(bashComplete('ultrahome m'), ['move', 'mv']);
  assert.deepEqual(bashComplete('ultrahome pull --'), [
    '--force',
    '--json',
    '--only',
    '--help',
  ]);
  assert.deepEqual(bashComplete('ultrahome run -'), [
    '-j',
    '--jobs',
    '--only',
    '--help',
  ]);
  // Paths fall back to file names.
  assert.deepEqual(bashComplete('ultrahome remove te'), []);
  // A command's own commands, but not hidden ones.
  assert.deepEqual(bashComplete('ultrahome worktree r'), ['remove', 'rm']);
  assert.deepEqual(bashComplete('ultrahome wo'), ['worktree']);
  assert.deepEqual(bashComplete('ultrahome hel'), ['help']);
  assert.deepEqual(bashComplete('ultrahome herdr i'), ['install']);
});

test('zsh completion registers itself', { skip: !has('zsh') }, () => {
  const output = run('.', 'zsh', [
    '-c',
    `autoload -Uz compinit && compinit -u -D && eval "$(cat <<'END'
${script('zsh')}
END
)" && print -r -- $_comps[ultrahome]`,
  ]);
  assert.equal(output, '_ultrahome');
});

test('fish completion parses', { skip: !has('fish') }, () => {
  const result = spawnSync('fish', ['--no-execute'], {
    input: script('fish'),
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
});

test('completion names the shells it supports', () => {
  assert.match(
    run('.', process.execPath, [cli, 'completion', 'tcsh'], true),
    /Ultrahome has completion for bash, zsh, fish, not tcsh/,
  );
});
