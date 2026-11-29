import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { parseShortForm } from '../src/gh.mjs';
import { fixture, root } from './helpers.mjs';

// What gh's API says about the repository `name` on `host`.
const repository = (host, name) => ({
  full_name: name,
  clone_url: `https://${host}/${name}.git`,
  ssh_url: `git@${host}:${name}.git`,
});

// Installs a stand-in for gh in `dir` that answers from the state that
// `set(state)` gives it: the `hosts` it's logged in to, the `repos` each one
// has, by HOST/OWNER/REPO, the `protocols` it clones with by host (https by
// default), and the `tokens` it gives Git by host. With `old` set, it's a gh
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
const option = (name) => args[args.indexOf(name) + 1];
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
} else if (command === 'api') {
  const name = option('--hostname') + '/' + args.at(-1).replace(/^repos\\//, '');
  const found = state.repos?.[name];
  if (!found) fail('gh: Not Found (HTTP 404)');
  process.stdout.write(JSON.stringify(found));
} else if (command === 'config' && sub === 'get') {
  process.stdout.write((state.protocols?.[option('-h')] ?? 'https') + '\\n');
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

// The hosts that gh's API was asked about, in order.
const apiHosts = (calls) =>
  calls
    .filter(([command]) => command === 'api')
    .map((args) => args[args.indexOf('--hostname') + 1]);

// An environment whose PATH has Git and nothing else, so gh isn't there.
function withoutGh(base) {
  const dir = path.join(base, 'git-only');
  fs.mkdirSync(dir);
  const git = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' });
  fs.symlinkSync(git.stdout.trim(), path.join(dir, 'git'));
  const { GH_HOST, ...rest } = process.env;
  return { ...rest, PATH: dir };
}

// `env` with Git cloning `local` in place of each of `urls`, so clones run
// offline.
function rewriting(env, local, ...urls) {
  const result = { ...env, GIT_CONFIG_COUNT: String(urls.length) };
  for (const [i, url] of urls.entries()) {
    result[`GIT_CONFIG_KEY_${i}`] = `url.${local}.insteadOf`;
    result[`GIT_CONFIG_VALUE_${i}`] = url;
  }
  return result;
}

test('parseShortForm reads OWNER/REPO and HOST/OWNER/REPO, and nothing else', () => {
  assert.deepEqual(parseShortForm('example/payments'), {
    host: undefined,
    owner: 'example',
    repo: 'payments',
  });
  assert.deepEqual(parseShortForm('github.example.com/my-org/Next.js'), {
    host: 'github.example.com',
    owner: 'my-org',
    repo: 'Next.js',
  });
  assert.equal(parseShortForm('ghe.test:8443/org/api')?.host, 'ghe.test:8443');
  for (const source of [
    'payments',
    './example/payments',
    '../example/payments',
    'example/..',
    'example/.',
    '-example/payments',
    'exam.ple/payments',
    'localhost/example/payments',
    'example/payments/extra',
    'git@github.com:example/payments.git',
    'https://github.com/example/payments',
  ])
    assert.equal(parseShortForm(source), undefined, source);
});

test('add finds OWNER/REPO on the hosts gh is logged in to, the default one first', (t) => {
  const { base, source, read, ultrahome } = fixture(t);
  const local = source('remote');
  // gh lists hosts in its own order, so github.com isn't first here.
  const gh = fakeGh(path.join(base, 'gh'), {
    hosts: ['github.example.com', 'github.com'],
    repos: {
      'github.example.com/example/payments': repository(
        'github.example.com',
        'example/payments',
      ),
    },
  });
  const payments = 'https://github.example.com/example/payments.git';
  const output = ultrahome(['add', 'example/payments', 'checkout/'], {
    env: rewriting(gh.env, local, payments),
  });
  assert.match(output, /Found example\/payments on github\.example\.com/);
  assert.match(output, /Cloned payments and linked it in checkout/);
  assert.deepEqual(apiHosts(gh.calls()), ['github.com', 'github.example.com']);
  // The config records the host in the clone URL, so Git and teammates
  // without gh know where it lives.
  const config = JSON.parse(read());
  assert.deepEqual(config.projects.payments, { remote: payments });
  assert.deepEqual(config.spaces.checkout.projects, ['payments']);

  // GH_HOST makes another host the default, and the URL uses the protocol
  // gh clones with on that host.
  const both = (name) => ({
    [`github.com/${name}`]: repository('github.com', name),
    [`github.example.com/${name}`]: repository('github.example.com', name),
  });
  gh.set({
    hosts: ['github.com', 'github.example.com'],
    repos: both('example/shipping'),
    protocols: { 'github.example.com': 'ssh' },
  });
  const shipping = 'git@github.example.com:example/shipping.git';
  ultrahome(['add', 'example/shipping'], {
    env: {
      ...rewriting(gh.env, local, shipping),
      GH_HOST: 'github.example.com',
    },
  });
  assert.equal(JSON.parse(read()).projects.shipping.remote, shipping);
});

test('add asks only the host that HOST/OWNER/REPO names', (t) => {
  const { base, source, read, ultrahome } = fixture(t);
  const local = source('remote');
  const name = 'example/web';
  const gh = fakeGh(path.join(base, 'gh'), {
    hosts: ['github.com', 'github.example.com'],
    repos: {
      [`github.com/${name}`]: repository('github.com', name),
      [`github.example.com/${name}`]: repository('github.example.com', name),
    },
  });
  const web = 'https://github.example.com/example/web.git';
  ultrahome(['add', `github.example.com/${name}`], {
    env: rewriting(gh.env, local, web),
  });
  assert.deepEqual(apiHosts(gh.calls()), ['github.example.com']);
  assert.equal(JSON.parse(read()).projects.web.remote, web);
});

test('add says what each host told gh when none has the repository', (t) => {
  const { base, read, ultrahome } = fixture(t);
  // A gh from before `auth status --json` still names its hosts.
  const gh = fakeGh(path.join(base, 'gh'), {
    hosts: ['github.com', 'github.example.com'],
    old: true,
  });
  const before = read();
  const output = ultrahome(['add', 'example/missing'], {
    env: gh.env,
    failure: true,
  });
  assert.match(
    output,
    /gh couldn't find example\/missing on github\.com or github\.example\.com/,
  );
  assert.match(output, /^ +github\.com: gh: Not Found \(HTTP 404\)$/m);
  assert.match(output, /^ +github\.example\.com: gh: Not Found \(HTTP 404\)$/m);
  assert.equal(read(), before);

  gh.set({ hosts: [] });
  assert.match(
    ultrahome(['add', 'example/missing'], { env: gh.env, failure: true }),
    /gh isn't logged in to any host\. Run gh auth login/,
  );
});

test('add reads a path without ./ or ../ as OWNER/REPO, which needs gh', (t) => {
  const { home, base, git, commit, read, ultrahome } = fixture(t);
  const lib = path.join(home, 'vendor', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  git(lib, 'init', '-q');
  fs.writeFileSync(path.join(lib, 'README.md'), '# lib\n');
  commit(lib);
  const gh = fakeGh(path.join(base, 'gh'), { hosts: ['github.com'] });
  // ./vendor/lib is a local path, so gh's API isn't asked, and the config
  // keeps the ./ that marks it.
  ultrahome(['add', './vendor/lib'], { env: gh.env });
  assert.equal(JSON.parse(read()).projects.lib.remote, './vendor/lib');
  assert.deepEqual(apiHosts(gh.calls()), []);

  // Without ./, the same path is OWNER/REPO, though the directory exists.
  const before = read();
  assert.match(
    ultrahome(['add', 'vendor/lib', 'other'], { env: gh.env, failure: true }),
    /gh couldn't find vendor\/lib on github\.com/,
  );
  assert.match(
    ultrahome(['add', 'example/payments'], {
      env: withoutGh(base),
      failure: true,
    }),
    /install the GitHub CLI \(gh\), or give its clone URL\. For a local path, write \.\/example\/payments/,
  );
  assert.equal(read(), before);
});

test('Git signs in to HTTPS remotes with gh, in place of other credential helpers', async (t) => {
  const { base, git, commit, source, ultrahome } = fixture(t);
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
  if (openssl.error || openssl.status !== 0) {
    t.skip('needs openssl');
    return;
  }
  const local = source('payments');
  const served = path.join(base, 'served');
  git(base, 'clone', '-q', '--bare', local, `${served}/example/payments.git`);
  const token = 'gho_test';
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
  const host = `127.0.0.1:${port}`;
  const gh = fakeGh(path.join(base, 'gh'), {
    hosts: [host],
    tokens: { [host]: token },
  });
  // Git trusts the test's certificate, reads no other config, and has a
  // credential helper of its own whose password the server refuses.
  fs.writeFileSync(path.join(base, 'gitconfig'), '');
  const isolated = (env) => ({
    ...env,
    GIT_SSL_NO_VERIFY: '1',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(base, 'gitconfig'),
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'credential.helper',
    GIT_CONFIG_VALUE_0: '!f() { echo username=other; echo password=wrong; }; f',
  });
  const env = isolated(gh.env);
  const url = `https://${host}/example/payments.git`;
  assert.match(ultrahome(['add', url], { env }), /Cloned payments/);

  fs.writeFileSync(path.join(local, 'CHANGES.md'), 'more\n');
  commit(local);
  git(local, 'push', '-q', `${served}/example/payments.git`, 'HEAD');
  assert.match(ultrahome(['fetch'], { env }), /payments +1 ref updated/);
  assert.match(ultrahome(['pull'], { env }), /payments +pulled 1 commit/);

  // Without gh, Git has only the other helper, and the server turns it away.
  const output = ultrahome(['fetch'], {
    env: isolated(withoutGh(base)),
    failure: true,
  });
  assert.match(output, /payments +couldn't fetch/);
});
