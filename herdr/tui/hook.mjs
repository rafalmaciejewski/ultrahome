// herdr runs this at startup and on focus and creation events. It starts the
// poller, detached, unless one is already running for this herdr: herdr runs
// startup hooks once and doesn't restart what they started, so every event
// is a chance to bring a stopped poller back.

import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The poller writes its lock every two seconds; older than this, it's gone.
const STALE = 10000;

function running(lock) {
  if (!lock?.pid || lock.socket !== process.env.HERDR_SOCKET_PATH) return false;
  if (Date.now() - (lock.beat ?? 0) > STALE) return false;
  try {
    process.kill(lock.pid, 0);
    return true;
  } catch {
    return false;
  }
}

const stateDir = process.env.HERDR_PLUGIN_STATE_DIR;
let lock = null;
try {
  lock = JSON.parse(
    fs.readFileSync(path.join(stateDir, 'poller.json'), 'utf8'),
  );
} catch {}
if (!running(lock)) {
  const poller = fileURLToPath(new URL('poller.mjs', import.meta.url));
  spawn(process.execPath, [poller], {
    detached: true,
    stdio: 'ignore',
    env: process.env,
  }).unref();
}
