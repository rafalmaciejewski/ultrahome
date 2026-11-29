// The Ultrahome menu for a space, in a herdr popup (see open-menu.mjs):
// Status, Fetch, Pull and Checkout (and Setup at the home's root) run
// `npx ultrahome` in the space's folder right here, and Open project opens
// one of the space's projects or subspaces as a new space. ↑/↓ or j/k move,
// Enter picks, ← goes back, Esc or q closes.

import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { connect, lookUp, places } from './lib.mjs';
import { openable } from './place.js';

const out = process.stdout;
const herdr = await connect();
const snapshot = await herdr.request('session.snapshot');
const id = process.env.ULTRAHOME_WORKSPACE || snapshot.focused_workspace_id;
const where = places(snapshot).get(id);
const { home } = where?.cwd ? await lookUp(where.cwd) : { home: null };
const inHome =
  home &&
  !home.worktree &&
  (home.kind === 'root' || home.kind === 'space' || home.kind === 'project');

const commands = [
  ['Status', 'status'],
  ['Fetch', 'fetch'],
  ['Pull', 'pull'],
  ['Checkout', 'checkout'],
  ...(home?.kind === 'root' ? [['Setup', 'setup']] : []),
];
const main = inHome
  ? [
      ...commands.map(([label, command]) => ({ label, command })),
      ...(home.kind === 'project'
        ? []
        : [{ label: 'Open project…', list: true }]),
    ]
  : [];

let list = null; // Open project's entries
let at = 0;

const items = () =>
  list ? list.map((entry) => ({ label: entry.name, open: entry })) : main;

function draw() {
  const lines = [
    '',
    `  \x1b[1mUltrahome\x1b[0m${home ? ` · ${home.name}` : ''}`,
    '',
  ];
  if (!inHome) lines.push("  This space isn't in an Ultrahome home.");
  items().forEach((item, i) =>
    lines.push(
      i === at ? `  \x1b[7m ${item.label} \x1b[0m` : `   ${item.label}`,
    ),
  );
  lines.push(
    '',
    `  \x1b[2m${list ? '← back · ' : ''}enter run · esc close\x1b[0m`,
  );
  out.write('\x1b[2J\x1b[H\x1b[?25l' + lines.join('\r\n'));
}

function quit(code = 0) {
  out.write('\x1b[?25h');
  herdr.close();
  process.exit(code);
}

// Waits for one key.
const key = () =>
  new Promise((resolve) => process.stdin.once('data', (data) => resolve(data)));

// npx next to the node that runs this, so it's found without a login shell.
function npx() {
  const beside = path.join(path.dirname(process.execPath), 'npx');
  return fs.existsSync(beside) ? beside : 'npx';
}

async function runCommand(command) {
  process.stdin.setRawMode(false);
  out.write(`\x1b[2J\x1b[H\x1b[?25h$ npx ultrahome ${command}\n\n`);
  const env = {
    ...process.env,
    PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}`,
  };
  const child = spawn(npx(), ['--yes', 'ultrahome', command], {
    cwd: home.folder,
    stdio: 'inherit',
    env,
  });
  const code = await new Promise((resolve) => {
    child.on('error', (error) => {
      out.write(`${error.message}\n`);
      resolve(1);
    });
    child.on('exit', (status) => resolve(status ?? 1));
  });
  out.write(
    `\n\x1b[2m${code ? `Exited with ${code}. ` : ''}Press any key to close.\x1b[0m`,
  );
  process.stdin.setRawMode(true);
  await key();
  quit(code);
}

async function choose(item) {
  if (item.list) {
    try {
      const config = JSON.parse(
        fs.readFileSync(path.join(home.home, '.ultrahome.json'), 'utf8'),
      );
      list = openable(config, home.home, home.space);
    } catch {
      list = [];
    }
    at = 0;
    return draw();
  }
  if (item.open) {
    await herdr.request('workspace.create', {
      cwd: item.open.folder,
      focus: true,
    });
    return quit();
  }
  if (item.command) return runCommand(item.command);
}

process.stdin.setRawMode(true);
process.stdin.resume();
draw();
for (;;) {
  const data = String(await key());
  const count = items().length;
  if (data === '\x1b' || data === 'q' || data === '\x03') {
    if (list) {
      list = null;
      at = 0;
    } else quit();
  } else if (data === '\x1b[A' || data === 'k')
    at = (at + count - 1) % (count || 1);
  else if (data === '\x1b[B' || data === 'j') at = (at + 1) % (count || 1);
  else if (data === '\x1b[D' || data === '\x7f') {
    list = null;
    at = 0;
  } else if (data === '\r' || data === '\n') {
    const item = items()[at];
    if (item) {
      await choose(item);
      continue;
    }
  }
  draw();
}
