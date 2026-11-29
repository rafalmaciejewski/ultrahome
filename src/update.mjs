import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// How often Ultrahome asks the npm registry for its latest version.
const INTERVAL = 24 * 60 * 60 * 1000;
const script = fileURLToPath(import.meta.url);

// Where the last check's result is kept, for every home of this user.
function cacheFile(env) {
  const base = env.XDG_CACHE_HOME || path.join(homedir(), '.cache');
  return path.join(base, 'ultrahome', 'latest.json');
}

function readCache(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
}

function writeCache(file, cache) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(cache) + '\n');
}

// Whether release `a` is newer than release `b`, both x.y.z.
export function newer(a, b) {
  const parse = (version) =>
    /^(\d+)\.(\d+)\.(\d+)$/
      .exec(version ?? '')
      ?.slice(1)
      .map(Number);
  const [x, y] = [parse(a), parse(b)];
  if (!x || !y) return false;
  const index = x.findIndex((part, i) => part !== y[i]);
  return index !== -1 && x[index] > y[index];
}

// Whether to check for a newer release of `version`: only for a release, on
// a terminal, outside CI, and unless the user turned it off.
export function shouldCheck(
  version,
  env = process.env,
  stream = process.stderr,
) {
  return Boolean(
    stream.isTTY &&
    !env.CI &&
    !env.ULTRAHOME_NO_UPDATE_CHECK &&
    !env.NO_UPDATE_NOTIFIER &&
    /^\d+\.\d+\.\d+$/.test(version),
  );
}

// Returns the newer release that the last check found, if any. When that
// check is a day old, it starts the next one in the background, so checking
// never slows a command down: its result shows on a later run.
export function checkForUpdate(version, env = process.env) {
  const file = cacheFile(env);
  const cache = readCache(file);
  if (!(Date.now() - (cache.checked ?? 0) < INTERVAL)) {
    try {
      // Recorded first, so a check that fails waits a day like any other.
      writeCache(file, { ...cache, checked: Date.now() });
      spawn(process.execPath, [script, file], {
        detached: true,
        stdio: 'ignore',
        env,
      }).unref();
    } catch {
      // Without a cache or a process, there's no notice. The command runs.
    }
  }
  return newer(cache.latest, version) ? cache.latest : undefined;
}

export function updateNotice(latest, version) {
  return `Ultrahome ${latest} is out, and this is ${version}. Run npx ultrahome@latest, or if you installed it globally, npm install -g ultrahome@latest.`;
}

// Asks the registry npm uses for Ultrahome's latest version, and caches it.
async function fetchLatest(file) {
  const registry =
    process.env.npm_config_registry || 'https://registry.npmjs.org/';
  const url = new URL('ultrahome/latest', registry.replace(/\/?$/, '/'));
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) return;
  const { version } = await response.json();
  if (typeof version === 'string')
    writeCache(file, { checked: Date.now(), latest: version });
}

if (process.argv[1] === script && process.argv[2])
  await fetchLatest(process.argv[2]).catch(() => {});
