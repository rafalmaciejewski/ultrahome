import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { shellQuote } from './report.mjs';

// Runs `compute` the first time the returned function is called, and returns
// its result every time.
function once(compute) {
  let done = false;
  let value;
  return () => {
    if (!done) {
      value = compute();
      done = true;
    }
    return value;
  };
}

// The GitHub CLI's path: the first `gh` program in an absolute directory on
// PATH, or undefined if it isn't installed.
export const ghPath = once(() => {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, 'gh');
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch {
      // Not here.
    }
  }
});

// Runs gh where it can't prompt, without its update notices, and stops it if
// the network hangs.
function gh(args) {
  const result = spawnSync(ghPath(), args, {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    env: {
      ...process.env,
      GH_PROMPT_DISABLED: '1',
      GH_NO_UPDATE_NOTIFIER: '1',
    },
  });
  return {
    ok: result.status === 0 && !result.error,
    stdout: result.stdout ?? '',
    message: (result.stderr || result.error?.message || '').trim(),
  };
}

// The states `gh auth status` gives an account whose token works. One whose
// check timed out wasn't refused, so it counts too.
const WORKING = ['success', 'timeout'];

// The hosts that gh's active accounts are logged in to.
function loggedIn() {
  const status = gh(['auth', 'status', '--json', 'hosts']);
  if (status.ok) {
    try {
      const { hosts } = JSON.parse(status.stdout);
      return Object.entries(hosts ?? {})
        .filter(([, accounts]) =>
          accounts.some(
            ({ active, state }) => active && WORKING.includes(state),
          ),
        )
        .map(([host]) => host);
    } catch {
      return [];
    }
  }
  // gh before --json prints a line such as "✓ Logged in to github.com
  // account alice (keyring)", or "as alice", for each account that works.
  const text = gh(['auth', 'status']);
  const lines = `${text.stdout}\n${text.message}`;
  return [...lines.matchAll(/Logged in to (\S+) (?:account|as) /g)].map(
    ([, host]) => host,
  );
}

// The hosts gh is logged in to, the default one first: GH_HOST, or else
// github.com, as for gh itself. Empty without gh.
export const ghHosts = once(() => {
  if (!ghPath()) return [];
  const preferred = process.env.GH_HOST || 'github.com';
  return [...new Set(loggedIn())].sort(
    (a, b) => (b === preferred) - (a === preferred),
  );
});

// Whether the user's Git config names a credential helper for `host`
// itself, such as the one `gh auth setup-git` writes or one that picks
// among several gh accounts. An empty value clears the helpers before it.
function hasOwnHelper(host) {
  const result = spawnSync(
    'git',
    ['config', '--get-all', `credential.https://${host}.helper`],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
  );
  if (result.status !== 0) return false;
  const values = result.stdout.split('\n').slice(0, -1);
  return values.slice(values.lastIndexOf('') + 1).length > 0;
}

// Git options that sign in to each host gh is logged in to with gh's
// account there, over HTTPS, as gh's own Git commands do. They replace any
// general credential helper for those hosts, but not a helper the user set
// for the host itself. Empty without gh.
export const ghCredentials = once(() => {
  if (!ghHosts().length) return [];
  const helper = `!${shellQuote(ghPath())} auth git-credential`;
  return ghHosts()
    .filter((host) => !hasOwnHelper(host))
    .flatMap((host) => {
      const key = `credential.https://${host}.helper`;
      return ['-c', `${key}=`, '-c', `${key}=${helper}`];
    });
});
