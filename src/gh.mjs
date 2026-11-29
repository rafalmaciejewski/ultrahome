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

// Git options that sign in to each host gh is logged in to with gh's
// account there, over HTTPS, as gh's own Git commands do. They replace any
// other credential helper for those hosts. Empty without gh.
export const ghCredentials = once(() => {
  if (!ghHosts().length) return [];
  const helper = `!${shellQuote(ghPath())} auth git-credential`;
  return ghHosts().flatMap((host) => {
    const key = `credential.https://${host}.helper`;
    return ['-c', `${key}=`, '-c', `${key}=${helper}`];
  });
});

// A GitHub repository in gh's short form, OWNER/REPO or HOST/OWNER/REPO.
const SHORT_FORM =
  /^(?:([a-z\d-]+(?:\.[a-z\d-]+)+(?::\d+)?)\/)?([a-z\d][a-z\d-]*)\/((?!\.\.?$)[\w.-]+)$/i;

// The host, if given, owner, and name of the repository `source` names in
// gh's short form, or undefined for any other source.
export function parseShortForm(source) {
  const match = SHORT_FORM.exec(source);
  return match
    ? { host: match[1], owner: match[2], repo: match[3] }
    : undefined;
}

// `items` as a list for a sentence: "a", "a or b", or "a, b, or c".
function either(items) {
  if (items.length < 3) return items.join(' or ');
  return `${items.slice(0, -1).join(', ')}, or ${items.at(-1)}`;
}

// Finds the repository that parseShortForm returned with gh: on its host,
// or else on each host gh is logged in to, in order. Returns the first host
// where the user's account there can see it, its full name, and its clone
// URL in the protocol gh clones with on that host.
export function findRepository({ host, owner, repo }) {
  const name = `${owner}/${repo}`;
  const given = host ? `${host}/${name}` : name;
  if (!ghPath())
    throw new Error(
      `To add ${given} from GitHub, install the GitHub CLI (gh), or give its clone URL. For a local path, write ./${given}`,
    );
  const hosts = host ? [host] : ghHosts();
  if (!hosts.length)
    throw new Error(
      `gh isn't logged in to any host. Run gh auth login, or give the clone URL of ${name}.`,
    );
  const misses = [];
  for (const candidate of hosts) {
    const found = gh(['api', '--hostname', candidate, `repos/${name}`]);
    let info;
    try {
      info = found.ok ? JSON.parse(found.stdout) : undefined;
    } catch {
      // gh printed something other than the repository.
    }
    if (!info?.clone_url) {
      misses.push(`${candidate}: ${found.message || "gh couldn't read it"}`);
      continue;
    }
    const protocol = gh(['config', 'get', 'git_protocol', '-h', candidate]);
    const ssh = protocol.stdout.trim() === 'ssh' && info.ssh_url;
    return {
      host: candidate,
      name: info.full_name ?? name,
      remote: ssh || info.clone_url,
    };
  }
  const error = new Error(`gh couldn't find ${name} on ${either(hosts)}`);
  error.details = misses.join('\n');
  throw error;
}
