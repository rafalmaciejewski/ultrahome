import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { fixture, root } from './helpers.mjs';
import { herdrNames, places, tokens, tuiNameStep } from '../herdr/tui/lib.mjs';

const plugin = path.join(root, 'herdr/tui');

test('carries the same place.js as the Herdr app mod', () => {
  const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
  assert.equal(
    read('herdr/tui/place.js'),
    read('herdr/app/mods/ultrahome/place.js'),
  );
});

test('finds each space by its first tab and first pane', () => {
  const snapshot = {
    workspaces: [{ workspace_id: 'w1', label: 'a' }, { workspace_id: 'w2' }],
    tabs: [
      { tab_id: 'w1:t2', workspace_id: 'w1', number: 2 },
      { tab_id: 'w1:t1', workspace_id: 'w1', number: 1 },
    ],
    panes: [
      { pane_id: 'w1:p9', tab_id: 'w1:t2', cwd: '/later' },
      { pane_id: 'w1:p10', tab_id: 'w1:t1', cwd: '/split' },
      { pane_id: 'w1:p3', tab_id: 'w1:t1', cwd: '/first' },
    ],
  };
  const found = places(snapshot);
  assert.equal(found.get('w1').cwd, '/first');
  assert.equal(found.get('w2').cwd, null);
});

test("knows herdr's own names for a folder", () => {
  assert.deepEqual(herdrNames('/h/team', '/h', '/u'), ['h', 'team']);
  assert.deepEqual(herdrNames('/h/a/src', '/h/a', '/u'), ['a', 'src']);
  assert.deepEqual(herdrNames('/tmp', null, '/u'), ['tmp']);
  assert.deepEqual(herdrNames('/u', null, '/u'), ['~']);
});

test('names spaces in a home, and keeps naming those it named', () => {
  const team = { kind: 'space', name: 'team' };
  const step = (label, ours, home, names) =>
    tuiNameStep({ label, ours, home, names });
  // herdr's own name in a home: renamed, unless it already says it.
  assert.deepEqual(step('h', undefined, team, ['h', 'team']), {
    rename: 'team',
  });
  assert.equal(
    step('a', undefined, { kind: 'project', name: 'a' }, ['a']),
    null,
  );
  assert.equal(step('tmp', undefined, null, ['tmp']), null);
  // The person's name stays.
  assert.equal(step('mine', undefined, team, ['h', 'team']), null);
  // Ultrahome's names follow the space, in the home and out of it.
  assert.deepEqual(step('team', 'team', { name: 'team/web' }, []), {
    rename: 'team/web',
  });
  assert.deepEqual(step('team', 'team', null, ['tmp']), { rename: 'tmp' });
  assert.equal(step('team', 'team', team, ['h', 'team']), null);
  assert.deepEqual(step('mine', 'team', team, []), { release: true });
});

test('sidebar tokens leave the home out of its spaces', () => {
  const git = { branch: 'feat', ahead: 2, behind: 1 };
  assert.deepEqual(tokens({ kind: 'root' }, git), {
    uh_mark: '⌂',
    uh_branch: 'feat',
    uh_sync: '↑2 ↓1',
  });
  assert.deepEqual(tokens({ kind: 'space' }, git), {
    uh_mark: '⌂',
    uh_branch: null,
    uh_sync: null,
  });
  assert.deepEqual(tokens(null, { branch: 'main', ahead: 0, behind: 0 }), {
    uh_mark: null,
    uh_branch: 'main',
    uh_sync: null,
  });
  const inWorktree = { kind: 'project', branch: 'worktree-x' };
  assert.equal(tokens(inWorktree, { branch: 'worktree-x' }).uh_branch, null);
  assert.equal(tokens(inWorktree, { branch: 'other' }).uh_branch, 'other');
  assert.deepEqual(tokens(null, null), {
    uh_mark: null,
    uh_branch: null,
    uh_sync: null,
  });
});

// A stand-in for herdr's socket that serves session.snapshot from
// `workspaces` ({ id, label, cwd }) and applies renames and token reports.
async function fakeHerdr(t, workspaces) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'uh-'));
  const socket = path.join(dir, 's');
  const calls = [];
  const tokensOf = new Map();
  const server = net.createServer((connection) => {
    let buffer = '';
    connection.setEncoding('utf8');
    connection.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const { id, method, params } = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        calls.push({ method, params });
        let result = {};
        if (method === 'session.snapshot')
          result = {
            workspaces: workspaces.map((w) => ({
              workspace_id: w.id,
              label: w.label,
            })),
            tabs: workspaces.map((w) => ({
              tab_id: `${w.id}:t1`,
              workspace_id: w.id,
              number: 1,
            })),
            panes: workspaces.map((w) => ({
              pane_id: `${w.id}:p1`,
              tab_id: `${w.id}:t1`,
              cwd: w.cwd,
            })),
          };
        else if (method === 'workspace.rename')
          workspaces.find((w) => w.id === params.workspace_id).label =
            params.label;
        else if (method === 'workspace.report_metadata')
          tokensOf.set(params.workspace_id, params.tokens);
        connection.write(JSON.stringify({ id, result }) + '\n');
      }
    });
  });
  await new Promise((resolve) => server.listen(socket, resolve));
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { socket, calls, tokensOf };
}

// Waits until `check` passes, for up to 10 seconds.
async function eventually(check) {
  for (let i = 0; ; i++) {
    try {
      return check();
    } catch (error) {
      if (i >= 100) throw error;
      await sleep(100);
    }
  }
}

test('the poller names spaces and reports their tokens', async (t) => {
  const { home, base, source, config, command, commit, git } = fixture(t);
  config({
    projects: { a: { remote: source('a') } },
    spaces: { team: { projects: ['a'] } },
  });
  command('setup');
  commit(home);
  git(path.join(home, 'a'), 'checkout', '-qb', 'fix');
  const name = path.basename(home);
  const workspaces = [
    { id: 'w1', label: name, cwd: path.join(home, 'team') },
    { id: 'w2', label: name, cwd: home },
    { id: 'w3', label: 'a', cwd: path.join(home, 'team/a') },
    { id: 'w4', label: 'mine', cwd: path.join(home, 'team') },
    { id: 'w5', label: path.basename(base), cwd: base },
  ];
  const herdr = await fakeHerdr(t, workspaces);
  const state = fs.mkdtempSync(path.join(tmpdir(), 'uh-state-'));
  t.after(() => fs.rmSync(state, { recursive: true, force: true }));
  const env = {
    ...process.env,
    HERDR_SOCKET_PATH: herdr.socket,
    HERDR_PLUGIN_STATE_DIR: state,
  };
  // The hook starts the poller, detached.
  const hook = spawnSync(process.execPath, [path.join(plugin, 'hook.mjs')], {
    env,
  });
  assert.equal(hook.status, 0, String(hook.stderr));
  const lock = () =>
    JSON.parse(fs.readFileSync(path.join(state, 'poller.json'), 'utf8'));
  await eventually(() => assert(lock().pid));
  const first = lock().pid;
  t.after(() => {
    try {
      process.kill(first);
    } catch {}
  });

  await eventually(() => {
    assert.deepEqual(
      workspaces.map((w) => w.label),
      ['team', name, 'a', 'mine', path.basename(base)],
    );
    assert.equal(herdr.tokensOf.size, 5);
  });
  assert.deepEqual(herdr.tokensOf.get('w1'), {
    uh_mark: '⌂',
    uh_branch: null,
    uh_sync: null,
  });
  assert.equal(herdr.tokensOf.get('w2').uh_mark, '⌂');
  assert.equal(herdr.tokensOf.get('w2').uh_branch, 'main');
  assert.equal(herdr.tokensOf.get('w3').uh_branch, 'fix');

  // The space it named follows its shell, and herdr's own name comes back
  // outside the home.
  workspaces[0].cwd = path.join(home, 'a');
  await eventually(() => assert.equal(workspaces[0].label, 'a'));
  workspaces[0].cwd = base;
  await eventually(() =>
    assert.equal(workspaces[0].label, path.basename(base)),
  );
  // A rename by the person ends Ultrahome's naming.
  workspaces[0].label = 'kept';
  workspaces[0].cwd = path.join(home, 'team');
  await sleep(2500);
  assert.equal(workspaces[0].label, 'kept');

  // Another hook leaves a running poller alone.
  spawnSync(process.execPath, [path.join(plugin, 'hook.mjs')], { env });
  await sleep(500);
  assert.equal(lock().pid, first);
  // A poller started in its place takes over, and the first one stops.
  const second = spawn(process.execPath, [path.join(plugin, 'poller.mjs')], {
    env,
    stdio: 'ignore',
  });
  t.after(() => second.kill());
  await eventually(() => assert.equal(lock().pid, second.pid));
  await eventually(() =>
    assert.throws(() => process.kill(first, 0), { code: 'ESRCH' }),
  );
});
