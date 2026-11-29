// What the herdr plugin's poller and menu share: herdr's socket, where each
// space is, its Git details, and what the plugin does about its name and
// sidebar tokens. Plain Node.js with no dependencies, since herdr runs the
// plugin from its own folder.

import { execFile } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import { promisify } from 'node:util';
import { FIND_HOME, describe, parseFound } from './place.js';

const run = promisify(execFile);

// A connection to herdr's socket: request(method, params) resolves with the
// result, or rejects with herdr's error.
export function connect(socketPath = process.env.HERDR_SOCKET_PATH) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    const waiting = new Map();
    let next = 0;
    let buffer = '';
    const fail = (error) => {
      for (const { reject: stop } of waiting.values()) stop(error);
      waiting.clear();
    };
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 1);
        let reply;
        try {
          reply = JSON.parse(line);
        } catch {
          continue;
        }
        const pending = waiting.get(reply.id);
        if (!pending) continue;
        waiting.delete(reply.id);
        if (reply.error)
          pending.reject(
            Object.assign(new Error(reply.error.message), {
              code: reply.error.code,
            }),
          );
        else pending.resolve(reply.result);
      }
    });
    socket.on('error', (error) => {
      fail(error);
      reject(error);
    });
    socket.on('close', () => fail(new Error('herdr closed the connection')));
    socket.on('connect', () =>
      resolve({
        request(method, params = {}) {
          const id = `ultrahome_${++next}`;
          return new Promise((done, stop) => {
            waiting.set(id, { resolve: done, reject: stop });
            socket.write(JSON.stringify({ id, method, params }) + '\n');
          });
        },
        close: () => socket.end(),
      }),
    );
  });
}

// The number in a pane ID such as w1:p3, which grows as panes are made.
const paneNumber = (id) => Number(/(\d+)$/.exec(id)?.[1] ?? Infinity);

// Where each space of a session.snapshot result is: the folder of its first
// tab's first pane, which herdr names the space after. Returns a Map from
// workspace ID to { workspace, cwd }.
export function places(snapshot) {
  const out = new Map();
  for (const workspace of snapshot.workspaces ?? []) {
    const tabs = (snapshot.tabs ?? [])
      .filter((tab) => tab.workspace_id === workspace.workspace_id)
      .sort((a, b) => a.number - b.number);
    const panes = (snapshot.panes ?? [])
      .filter((pane) => pane.tab_id === tabs[0]?.tab_id)
      .sort((a, b) => paneNumber(a.pane_id) - paneNumber(b.pane_id));
    const pane = panes[0];
    out.set(workspace.workspace_id, {
      workspace,
      cwd: pane?.cwd ?? pane?.foreground_cwd ?? null,
    });
  }
  return out;
}

// What a folder is in a home (see place.js), and Git's top folder there:
// { home: describe() result or null, top }.
export async function lookUp(cwd) {
  try {
    const { stdout } = await run('sh', ['-c', FIND_HOME, 'sh', cwd], {
      encoding: 'utf8',
      timeout: 10000,
    });
    const found = parseFound(stdout);
    if (found) return { home: describe(found), top: found.top };
  } catch {}
  try {
    const { stdout } = await run('git', ['rev-parse', '--show-toplevel'], {
      cwd,
      encoding: 'utf8',
      timeout: 10000,
    });
    return { home: null, top: stdout.trim() || null };
  } catch {
    return { home: null, top: null };
  }
}

// The branch at `cwd` and how far it is from its upstream:
// { branch, ahead, behind }, or null outside Git.
export async function gitState(cwd) {
  const git = (args) =>
    run('git', args, { cwd, encoding: 'utf8', timeout: 10000 }).then(
      ({ stdout }) => stdout.trim(),
      () => null,
    );
  const [branch, head, counts] = await Promise.all([
    git(['symbolic-ref', '-q', '--short', 'HEAD']),
    git(['rev-parse', '--short', 'HEAD']),
    git(['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']),
  ]);
  if (branch === null && head === null) return null;
  const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [0, 0];
  return { branch: branch ?? head, ahead, behind };
}

const base = (path) => path.replace(/\/+$/, '').split('/').pop() || path;

// What herdr itself calls a space at `cwd`: its Git checkout's folder, else
// its own folder, and "~" at home. While its Git lookup catches up, herdr
// shows the folder's name, so both count.
export function herdrNames(cwd, top, home = os.homedir()) {
  if (!cwd) return [];
  if (cwd === home) return ['~'];
  return [...new Set([top && base(top), base(cwd)].filter(Boolean))];
}

// What to do about a space's name. herdr can't give a renamed space its own
// name back, so once Ultrahome names a space it keeps naming it: after the
// home's names inside a home, and as herdr would outside one.
// - label: the space's name now; ours: the name Ultrahome set, or undefined
// - home: where it is in a home, or null; names: herdrNames() there
// Returns { rename }, { release: true } when the person renamed the space,
// or null to leave it.
export function tuiNameStep({ label, ours, home, names }) {
  if (ours !== undefined) {
    if (label !== ours) return { release: true };
    const want = home?.name ?? names[0];
    return want && want !== label ? { rename: want } : null;
  }
  // A name herdr didn't make is the person's.
  if (!home || !names.includes(label) || label === home.name) return null;
  return { rename: home.name };
}

// The sidebar tokens for a space: uh_mark on a home's root and spaces (and
// a worktree's own folder, a copy of a space), and uh_branch
// and uh_sync in place of herdr's branch and git_status, left off a home's
// spaces (they're the home's) and off a worktree's own folder. A project in
// a worktree leaves off the worktree's branch. null clears a token.
export function tokens(home, git) {
  const plain = home?.kind === 'space' || home?.kind === 'worktree';
  const branch =
    !git || plain || git.branch === home?.branch ? null : git.branch;
  const sync = [
    git?.ahead > 0 ? `↑${git.ahead}` : '',
    git?.behind > 0 ? `↓${git.behind}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  return {
    uh_mark: plain || home?.kind === 'root' ? '⌂' : null,
    uh_branch: branch,
    uh_sync: !git || plain || !sync ? null : sync,
  };
}
