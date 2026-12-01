import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture, root } from './helpers.mjs';

// Installs a stand-in for gh in `dir` that answers from the state that
// `set(state)` gives it: the `hosts` it's logged in to and the `tokens` it
// gives Git by host. With `old` set, it's a gh
// from before `auth status --json`. Returns the environment that puts it on
// PATH, and `calls()`, the arguments of each call so far.
function fakeGh(dir, state) {
  fs.mkdirSync(dir);
  const file = path.join(dir, 'gh');
  const set = (value) =>
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify(value));
  set(state);
  fs.writeFileSync(
    file,
    `#!${process.execPath}
const fs = require('node:fs');
const path = require('node:path');
const state = JSON.parse(fs.readFileSync(path.join(__dirname, 'state.json'), 'utf8'));
const args = process.argv.slice(2);
fs.appendFileSync(path.join(__dirname, 'calls'), JSON.stringify(args) + '\\n');
const fail = (message) => { process.stderr.write(message + '\\n'); process.exit(1); };
const [command, sub] = args;
if (command === 'auth' && sub === 'status') {
  if (args.includes('--json')) {
    if (state.old) fail('unknown flag: --json');
    const entry = (host) => [{ state: 'success', active: true, host, login: 'tester' }];
    const hosts = Object.fromEntries(state.hosts.map((host) => [host, entry(host)]));
    process.stdout.write(JSON.stringify({ hosts }));
  } else {
    for (const host of state.hosts)
      process.stdout.write(host + '\\n  ✓ Logged in to ' + host + ' account tester (keyring)\\n');
  }
} else if (command === 'auth' && sub === 'git-credential') {
  if (args[2] !== 'get') process.exit(0);
  const host = /^host=(.*)$/m.exec(fs.readFileSync(0, 'utf8'))?.[1];
  const token = state.tokens?.[host];
  if (!token) process.exit(1);
  process.stdout.write('protocol=https\\nhost=' + host + '\\nusername=tester\\npassword=' + token + '\\n');
} else fail('unexpected call: ' + args.join(' '));
`,
    { mode: 0o755 },
  );
  const { GH_HOST, ...rest } = process.env;
  return {
    set,
    env: { ...rest, PATH: `${dir}${path.delimiter}${process.env.PATH}` },
    calls: () =>
      fs
        .readFileSync(path.join(dir, 'calls'), 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line)),
  };
}

// An environment whose PATH has Git and nothing else, so gh isn't there.
function withoutGh(base) {
  const dir = path.join(base, 'git-only');
  fs.mkdirSync(dir);
  const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' });
  fs.symlinkSync(git.stdout.trim(), path.join(dir, 'git'));
  const { GH_HOST, ...rest } = process.env;
  return { ...rest, PATH: dir };
}

// The password the test server takes.
const token = 'gho_test';

// Serves a bare copy of `local` over HTTPS as example/payments.git, with a
// certificate made by openssl, until the test ends. The server takes only
// `token` as the password. Returns the server's host and the bare
// repository's path, or nothing without openssl.
async function serve(t, base, git, local) {
  const key = path.join(base, 'key.pem');
  const cert = path.join(base, 'cert.pem');
  const openssl = spawnSync(
    'openssl',
    [
      ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
      ...['-subj', '/CN=127.0.0.1', '-keyout', key, '-out', cert],
    ],
    { stdio: 'ignore' },
  );
  if (openssl.error || openssl.status !== 0) return;
  const served = path.join(base, 'served');
  const bare = `${served}/example/payments.git`;
  git(base, 'clone', '-q', '--bare', local, bare);
  const server = spawn(
    process.execPath,
    [path.join(root, 'tests/https-server.mjs'), served, token, key, cert],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  );
  t.after(() => server.kill());
  const port = await new Promise((resolve, reject) => {
    server.stdout.once('data', (data) => resolve(String(data).trim()));
    server.once('exit', (code) => reject(new Error(`Server exited ${code}`)));
  });
  return { host: `127.0.0.1:${port}`, bare };
}

// `env` with Git trusting the test's certificate, reading no config but the
// global file `base/gitconfig`, and having a general credential helper whose
// password the server refuses.
function isolated(base, env) {
  return {
    ...env,
    GIT_SSL_NO_VERIFY: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(base, 'gitconfig'),
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '!f() { echo username=other; echo password=wrong; }; f',
  };
}

test('Git signs in to HTTPS remotes with gh, in place of other credential helpers', async (t) => {
  const { base, git, commit, source, ultrahome } = fixture(t);
  const local = source('payments');
  const served = await serve(t, base, git, local);
  if (!served) {
    t.skip('needs openssl');
    return;
  }
  const { host, bare } = served;
  const gh = fakeGh(path.join(base, 'gh'), {
    hosts: [host],
    tokens: { [host]: token },
  });
  fs.writeFileSync(path.join(base, 'gitconfig'), '');
  const env = isolated(base, gh.env);
  const url = `https://${host}/example/payments.git`;
  assert.match(ultrahome(['add', url], { env }), /Cloned payments/);

  fs.writeFileSync(path.join(local, 'CHANGES.md'), 'more\n');
  commit(local);
  git(local, 'push', '-q', bare, 'HEAD');
  assert.match(ultrahome(['fetch'], { env }), /payments +1 ref updated/);
  assert.match(ultrahome(['pull'], { env }), /payments +pulled 1 commit/);

  // Without gh, Git has only the other helper, and the server turns it away.
  const output = ultrahome(['fetch'], {
    env: isolated(base, withoutGh(base)),
    failure: true,
  });
  assert.match(output, /payments +couldn't fetch/);
});

test('A credential helper set for the host signs in, in place of gh', async (t) => {
  const { base, git, commit, source, ultrahome } = fixture(t);
  const local = source('payments');
  const served = await serve(t, base, git, local);
  if (!served) {
    t.skip('needs openssl');
    return;
  }
  const { host, bare } = served;
  // gh's account has a token that the server refuses, as when the project
  // needs another of the user's accounts.
  const gh = fakeGh(path.join(base, 'gh'), {
    hosts: [host],
    tokens: { [host]: 'gho_other_account' },
  });
  const gitconfig = path.join(base, 'gitconfig');
  const key = `credential.https://${host}.helper`;
  git(base, 'config', '--file', gitconfig, '--add', key, '');
  git(
    base,
    ...['config', '--file', gitconfig, '--add', key],
    `!f() { echo username=tester; echo password=${token}; }; f`,
  );
  const env = isolated(base, gh.env);
  const url = `https://${host}/example/payments.git`;
  assert.match(ultrahome(['add', url], { env }), /Cloned payments/);

  fs.writeFileSync(path.join(local, 'CHANGES.md'), 'more\n');
  commit(local);
  git(local, 'push', '-q', bare, 'HEAD');
  assert.match(ultrahome(['fetch'], { env }), /payments +1 ref updated/);
  assert.match(ultrahome(['pull'], { env }), /payments +pulled 1 commit/);
  const asked = () =>
    gh
      .calls()
      .some(([command, sub]) => command === 'auth' && sub === 'git-credential');
  assert.equal(asked(), false);

  // A host helper cleared with an empty value doesn't count, so gh signs in.
  git(base, 'config', '--file', gitconfig, '--add', key, '');
  gh.set({ hosts: [host], tokens: { [host]: token } });
  ultrahome(['fetch'], { env });
  assert.equal(asked(), true);
});
