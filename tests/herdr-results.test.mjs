import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  afterMarker,
  shellRun,
  statusRow,
  statusSummary,
  summary,
} from '../herdr/app/mods/ultrahome/results.js';
import { summaryText } from '../src/status.mjs';

test("runs npx in the person's shell, past what its startup prints", (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'uh-shell-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Only the interactive shell's startup file puts npx on the PATH.
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(
    path.join(bin, 'npx'),
    '#!/bin/sh\necho "npx $*"\necho "✖ oops" >&2\nexit 3\n',
    { mode: 0o755 },
  );
  const rc = path.join(dir, 'rc');
  fs.writeFileSync(
    rc,
    `echo "Identity added"\necho "warning" >&2\nPATH="${bin}:$PATH"\n`,
  );
  const [command, args] = shellRun(['pull', '--json']);
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    env: { PATH: '/usr/bin:/bin', SHELL: '/bin/sh', ENV: rc, HOME: dir },
  });
  assert.equal(result.status, 3);
  assert.equal(afterMarker(result.stdout), 'npx --yes ultrahome pull --json\n');
  assert.equal(afterMarker(result.stderr), '✖ oops\n');
});

test('a notification says how the command ended', () => {
  const pulled =
    '✔ api  pulled 2 commits\n✔ web  up to date\n✔ Pulled 2 projects\n';
  assert.deepEqual(summary(pulled, '', 0, 'pull'), {
    level: 'success',
    text: 'Pulled 2 projects',
  });
  // The update notice on standard error doesn't hide the summary.
  const notice = '! Ultrahome 9.9.9 is out\n';
  assert.deepEqual(
    summary('– Pulled 1 of 2 projects, 1 skipped\n', notice, 1, 'pull'),
    {
      level: 'warning',
      text: 'Pulled 1 of 2 projects, 1 skipped',
    },
  );
  // A command that couldn't start says why on standard error.
  assert.deepEqual(summary('', `✖ Not in a home\n${notice}`, 1, 'fetch'), {
    level: 'error',
    text: 'Not in a home',
  });
  assert.deepEqual(summary('', 'npx: not found\n', 127, 'fetch'), {
    level: 'error',
    text: 'ultrahome fetch failed with exit code 127',
  });
  assert.equal(summary('✔ Fetched 1 project\n', '', 1, 'fetch').level, 'error');
});

test("the status panel shows each project's state", () => {
  const project = {
    id: 'web',
    status: 'warning',
    message: 'feat, ↑1, 2 changed',
    branch: 'feat',
    commit: 'abcdef1234',
    upstream: 'origin/feat',
    ahead: 1,
    behind: 0,
    changed: 2,
    untracked: 1,
    conflicts: 1,
  };
  assert.deepEqual(statusRow(project), {
    id: 'web',
    tone: 'warning',
    branch: 'feat',
    ahead: 1,
    behind: 0,
    sync: '',
    changes: '2 changed, 1 untracked, 1 conflict',
  });
  const clean = {
    ...project,
    status: 'done',
    branch: null,
    upstream: null,
    ahead: 0,
    changed: 0,
    untracked: 0,
    conflicts: 0,
  };
  assert.deepEqual(statusRow(clean), {
    id: 'web',
    tone: 'done',
    branch: 'detached at abcdef1',
    ahead: 0,
    behind: 0,
    sync: 'no upstream',
    changes: 'clean',
  });
  const missing = { id: 'api', status: 'failed', message: 'not cloned yet' };
  assert.deepEqual(statusRow(missing), {
    id: 'api',
    tone: 'failed',
    branch: '',
    sync: '',
    changes: 'not cloned yet',
  });
  assert.equal(
    statusSummary([clean, project]),
    '1 of 2 projects clean and up to date',
  );
  assert.equal(
    statusSummary([clean, clean]),
    'All 2 projects are clean and up to date',
  );
  assert.equal(statusSummary([clean]), 'The project is clean and up to date');
  assert.equal(statusSummary([]), 'No projects here');

  // With the home, it ends as status does.
  for (const home of [undefined, { status: 'done' }, { status: 'warning' }])
    for (const [clean, total] of [
      [0, 0],
      [1, 1],
      [2, 2],
      [0, 2],
      [1, 3],
    ]) {
      if (!total && !home) continue;
      const projects = Array.from({ length: total }, (_, index) => ({
        status: index < clean ? 'done' : 'warning',
      }));
      assert.equal(
        statusSummary(projects, home),
        summaryText(clean, total, home),
      );
    }
});
