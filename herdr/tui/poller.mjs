// Keeps herdr's spaces named after where they are in an Ultrahome home, and
// their sidebar tokens up to date, looking every two seconds: herdr has no
// event for a folder change. hook.mjs starts it, detached. It stops when
// another poller takes its place, or when herdr has been gone for a while.

import * as fs from 'node:fs';
import path from 'node:path';
import {
  connect,
  gitState,
  herdrNames,
  lookUp,
  places,
  tokens,
  tuiNameStep,
} from './lib.mjs';

const TICK = 2000;
// How long a folder's place in a home, and its Git details, are kept.
const HOME_TTL = 30000;
const GIT_TTL = 4000;
// Ticks in a row without herdr before the poller gives up.
const GONE = 15;

const stateDir = process.env.HERDR_PLUGIN_STATE_DIR;
const lockFile = path.join(stateDir, 'poller.json');
const namesFile = path.join(stateDir, 'names.json');

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const writeJson = (file, value) => {
  const temporary = `${file}.${process.pid}`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, file);
};

fs.mkdirSync(stateDir, { recursive: true });
const socket = process.env.HERDR_SOCKET_PATH;
const lock = () =>
  writeJson(lockFile, { pid: process.pid, socket, beat: Date.now() });
lock();

// workspace -> the name Ultrahome gave it
let ours = readJson(namesFile, {});
// folder -> { at, value } for lookUp() and gitState()
const homes = new Map();
const gits = new Map();
// workspace -> the tokens last reported, as JSON
const reported = new Map();

async function cached(cache, key, ttl, load) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.at < ttl) return entry.value;
  const value = await load(key);
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function tick(herdr) {
  const snapshot = await herdr.request('session.snapshot');
  const seen = new Set();
  let changed = false;
  for (const [id, { workspace, cwd }] of places(snapshot)) {
    seen.add(id);
    if (!cwd) continue;
    const { home, top } = await cached(homes, cwd, HOME_TTL, lookUp);
    const step = tuiNameStep({
      label: workspace.label,
      ours: ours[id],
      home,
      names: herdrNames(cwd, top),
    });
    if (step?.release) {
      delete ours[id];
      changed = true;
    } else if (step?.rename) {
      await herdr.request('workspace.rename', {
        workspace_id: id,
        label: step.rename,
      });
      ours[id] = step.rename;
      changed = true;
    }
    const git = await cached(gits, cwd, GIT_TTL, gitState);
    const values = tokens(home, git);
    const key = JSON.stringify(values);
    if (reported.get(id) !== key) {
      await herdr.request('workspace.report_metadata', {
        workspace_id: id,
        source: 'ultrahome',
        tokens: values,
      });
      reported.set(id, key);
    }
  }
  for (const id of Object.keys(ours))
    if (!seen.has(id)) {
      delete ours[id];
      changed = true;
    }
  for (const id of reported.keys()) if (!seen.has(id)) reported.delete(id);
  for (const cache of [homes, gits])
    for (const [key, { at }] of cache)
      if (Date.now() - at > HOME_TTL) cache.delete(key);
  if (changed) writeJson(namesFile, ours);
}

let herdr = null;
let missed = 0;
for (;;) {
  // Another poller took over, such as after herdr handed over to a new server.
  if (readJson(lockFile, {}).pid !== process.pid) process.exit(0);
  lock();
  try {
    herdr ??= await connect(socket);
    await tick(herdr);
    missed = 0;
  } catch (error) {
    herdr?.close();
    herdr = null;
    // Tokens don't survive a new server: report them all again.
    reported.clear();
    if (++missed >= GONE) process.exit(0);
    if (process.env.ULTRAHOME_DEBUG) console.error(error);
  }
  await new Promise((resolve) => setTimeout(resolve, TICK));
}
