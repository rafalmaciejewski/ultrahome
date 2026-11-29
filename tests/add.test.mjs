import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { repositoryName } from '../src/config.mjs';
import { addProject, cli, fixture, run } from './helpers.mjs';

test('add clones projects at the home root and links them into spaces', (t) => {
  const { home, base, git, commit, source, command } = fixture(t);
  const local = source('remote');
  const api = 'https://example.test/org/api.git';
  const web = 'git@example.test:org/web.git';
  addProject(home, api, 'api', local);
  addProject(home, api, 'team/api', local);
  const layout = JSON.parse(
    fs.readFileSync(path.join(home, '.ultrahome.json'), 'utf8'),
  );
  assert.deepEqual(layout.spaces.team.projects, ['api']);
  // From a space directory, the path is relative to that space.
  addProject(path.join(home, 'team'), web, 'frontend/web', local);
  for (const id of ['api', 'web'])
    assert.equal(
      fs.realpathSync(
        path.join(home, id === 'api' ? 'team' : 'team/frontend', id),
      ),
      path.join(home, id),
    );
  assert.equal(
    git(path.join(home, 'web'), 'config', '--get', 'remote.origin.url'),
    web,
  );
  command('validate');

  const config = path.join(home, '.ultrahome.json');
  const previous = fs.readFileSync(config, 'utf8');
  addProject(home, web, 'team/frontend/web', local);
  assert.match(
    addProject(home, api, 'team/frontend/web', local, true),
    /another source/,
  );
  assert.equal(fs.readFileSync(config, 'utf8'), previous);

  commit(home);
  const joined = path.join(base, 'joined');
  git(base, 'clone', home, joined);
  const env = { ...process.env, GIT_CONFIG_COUNT: '2' };
  for (const [i, url] of [api, web].entries()) {
    env[`GIT_CONFIG_KEY_${i}`] = `url.${local}.insteadOf`;
    env[`GIT_CONFIG_VALUE_${i}`] = url;
  }
  run(joined, process.execPath, [cli, 'setup'], false, env);
  command('validate', { dir: joined });
});

test('add keeps the formatting and key order of the config', (t) => {
  const { home, read, source, command } = fixture(t);
  const local = source('remote');
  const url = 'https://example.test/org/api.git';
  fs.writeFileSync(
    path.join(home, '.ultrahome.json'),
    `{
  "spaces": {
    "other": { "projects": [] },
    "team": { "projects": [] }
  },
  "version": 1,
  "projects": {}
}
`,
  );
  addProject(home, url, 'api', local);
  addProject(home, url, 'team/api', local);
  addProject(home, url, 'team/sub/api', local);
  const text = read();
  assert(text.includes('    "other": { "projects": [] },\n'), text);
  assert.deepEqual(Object.keys(JSON.parse(text)), [
    'spaces',
    'version',
    'projects',
  ]);
  assert.deepEqual(JSON.parse(text), {
    version: 1,
    projects: { api: { remote: url } },
    spaces: {
      other: { projects: [] },
      team: {
        projects: ['api'],
        spaces: { sub: { projects: ['api'] } },
      },
    },
  });
  command('setup');
});

test('Git ignores staging that interrupted writes leave behind', (t) => {
  const { home, git, config, command } = fixture(t);
  config({ spaces: { team: {} } });
  command('setup');
  // Writes stage next to the file: at the home root, and beside the Claude
  // Code settings of the home and each space.
  for (const dir of [
    '.ultrahome-write-x',
    '.claude/.ultrahome-write-x',
    'team/.claude/.ultrahome-write-x',
  ])
    fs.mkdirSync(path.join(home, dir, 'file'), { recursive: true });
  assert.doesNotMatch(
    git(home, 'status', '--porcelain', '--untracked-files=all'),
    /ultrahome-write/,
  );
});

test('add from a space directory registers the project at the root and links it there', (t) => {
  const { home, source, config } = fixture(t);
  const local = source('remote');
  config({ spaces: { other: {}, team: { spaces: { sub: {} } } } });
  const read = () =>
    JSON.parse(fs.readFileSync(path.join(home, '.ultrahome.json'), 'utf8'));
  fs.mkdirSync(path.join(home, 'team/sub'), { recursive: true });
  addProject(path.join(home, 'team'), 'https://example.test/a.git', 'a', local);
  addProject(
    path.join(home, 'team/sub'),
    'https://example.test/b.git',
    'b',
    local,
  );
  assert.deepEqual(read(), {
    version: 1,
    spaces: {
      other: {},
      team: { projects: ['a'], spaces: { sub: { projects: ['b'] } } },
    },
    projects: {
      a: { remote: 'https://example.test/a.git' },
      b: { remote: 'https://example.test/b.git' },
    },
  });
  assert.equal(fs.readlinkSync(path.join(home, 'team/a')), '../a');
  assert.equal(fs.readlinkSync(path.join(home, 'team/sub/b')), '../../b');
});

test('add and remove resolve ./, .., and absolute paths from the current directory', (t) => {
  const { home, source, config, read, ultrahome } = fixture(t);
  const local = source('remote');
  config({ spaces: { team: {}, other: {} } });
  const team = path.join(home, 'team');
  addProject(home, 'https://example.test/a.git', './team/a', local);
  addProject(team, 'https://example.test/b.git', '../other/', local);
  addProject(team, 'https://example.test/c.git', path.join(team, 'c'), local);
  const spaces = () => JSON.parse(read()).spaces;
  assert.deepEqual(spaces(), {
    team: { projects: ['a', 'c'] },
    other: { projects: ['b'] },
  });
  assert.equal(fs.readlinkSync(path.join(home, 'other/b')), '../b');
  ultrahome(['rm', './a'], { dir: team });
  ultrahome(['rm', '../other/b'], { dir: team });
  assert.deepEqual(spaces(), {
    team: { projects: ['c'] },
    other: { projects: [] },
  });
  // Not the space it runs in, or one above it.
  fs.mkdirSync(path.join(team, 'sub'));
  for (const [target, dir] of [
    ['.', team],
    ['..', path.join(team, 'sub')],
  ])
    assert.match(
      ultrahome(['rm', target], { dir, failure: true }),
      /You're in team\. To remove that space, run npx ultrahome remove team from the home root\./,
    );
  assert.deepEqual(Object.keys(spaces()), ['team', 'other']);
});

test('add keeps existing links and retries failed clones', (t) => {
  const { home, base, read, source, config, command } = fixture(t);
  config({
    projects: { existing: { remote: source('original') } },
    spaces: { division: { spaces: { team: { projects: ['existing'] } } } },
  });
  const url = 'ssh://git@example.test:2222/org/api.git';
  const local = path.join(base, 'later');
  addProject(home, url, 'division/team/api', local, true);
  assert(!fs.existsSync(path.join(home, 'existing')));
  source('later');
  addProject(home, url, 'division/team/api', local);
  const layout = JSON.parse(read());
  assert.deepEqual(layout.projects.api, { remote: url });
  assert.deepEqual(layout.spaces.division.spaces.team.projects, [
    'existing',
    'api',
  ]);
  assert.equal(
    fs.realpathSync(path.join(home, 'division/team/api')),
    path.join(home, 'api'),
  );
  command('setup');
  assert.equal(
    fs.realpathSync(path.join(home, 'division/team/existing')),
    path.join(home, 'existing'),
  );
  command('validate');
});

test('invalid add arguments and occupied paths leave the config untouched', (t) => {
  const { home, config, ultrahome } = fixture(t);
  config({
    projects: { api: { remote: '../unavailable' } },
    spaces: { team: {} },
  });
  const file = path.join(home, '.ultrahome.json');
  const previous = fs.readFileSync(file, 'utf8');
  const url = 'http://example.test/org/api.git';
  for (const [args, message] of [
    [[url, 'api/sub'], /api is a project, not a space/],
    [[url, 'team/api'], /already has a project api from another source/],
    [['../unavailable', 'other'], /already has this repository as api/],
    [[url], /Project path api already belongs to another source/],
    [['.'], /Can't tell what to name this project\. Give it a name/],
  ])
    assert.match(ultrahome(['add', ...args], { failure: true }), message);
  for (const args of [
    ['', 'api'],
    ['helper::payload', 'api'],
    ['ftp://host/repo', 'api'],
    [url, '.'],
    [url, '../x'],
    [url, '/api'],
    [url, 'team'],
  ]) {
    run(home, process.execPath, [cli, 'add', ...args], true);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), previous);
});

test('add and configs reject URL credentials without storing or echoing them', (t) => {
  const { home, command } = fixture(t);
  const config = path.join(home, '.ultrahome.json');
  const before = fs.readFileSync(config, 'utf8');
  for (const url of [
    'http://user:private-token@example.test/org/api.git',
    'https://private-token@example.test/org/api.git',
    'ssh://git:private-token@example.test/org/api.git',
  ]) {
    const message = run(
      home,
      process.execPath,
      [cli, 'add', url, 'team/api'],
      true,
    );
    assert.match(message, /credential helper or SSH/);
    assert.doesNotMatch(message, /private-token/);
    assert.equal(fs.readFileSync(config, 'utf8'), before);
    assert(!fs.existsSync(path.join(home, '.ultrahome/state.json')));

    // The same URL in a hand-edited config.
    fs.writeFileSync(
      config,
      JSON.stringify({ version: 1, projects: { api: { remote: url } } }),
    );
    const output = command('setup', { failure: true });
    assert.match(output, /credential helper or SSH/);
    assert.doesNotMatch(output, /private-token/);
    assert(!fs.existsSync(path.join(home, 'api')));
    fs.writeFileSync(config, before);
  }
});

test('add takes a relative local path only when it starts with ./ or ../', (t) => {
  const { home, git, commit, read, ultrahome } = fixture(t);
  const lib = path.join(home, 'vendor', 'lib');
  fs.mkdirSync(lib, { recursive: true });
  git(lib, 'init', '-q');
  fs.writeFileSync(path.join(lib, 'README.md'), '# lib\n');
  commit(lib);
  // The config keeps the ./ that marks a local path.
  ultrahome(['add', './vendor/lib']);
  assert.equal(JSON.parse(read()).projects.lib.remote, './vendor/lib');
  const before = read();
  assert.match(
    ultrahome(['add', 'lib', 'other'], { failure: true }),
    /lib isn't a clone URL.*\. Start a local path with \.\/ or \.\.\/, such as \.\/lib/,
  );
  assert.equal(read(), before);
});

test('add accepts local paths and every URL form a config accepts', (t) => {
  const { home, read, source, ultrahome, command } = fixture(t);
  const [a, , c, d] = ['a', 'b', 'c', 'd'].map((id) => source(`local-${id}`));
  const local = a;
  const team = path.join(home, 'team');
  fs.mkdirSync(team);
  // A relative path is relative to where add runs, and the config stores it
  // relative to the home root, where setup resolves it.
  ultrahome(['add', '../local-a', 'a']);
  ultrahome(['add', path.join('..', '..', 'local-b'), 'b'], { dir: team });
  ultrahome(['add', c, 'c']);
  ultrahome(['add', `file://${d}`, 'd']);
  const config = JSON.parse(read());
  assert.deepEqual(config.projects, {
    a: { remote: '../local-a' },
    b: { remote: '../local-b' },
    c: { remote: c },
    d: { remote: `file://${d}` },
  });
  assert.deepEqual(config.spaces.team.projects, ['b']);
  for (const id of ['a', 'b', 'c', 'd'])
    assert.equal(
      fs.readFileSync(path.join(home, id, 'README.md'), 'utf8'),
      `# local-${id}\n`,
    );
  // A repository the home already has is linked, in any URL form, under
  // its ID only.
  ultrahome(['add', `file://${a}`, 'a'], { dir: team });
  assert.match(
    ultrahome(['add', '../../local-a', 'first'], { dir: team, failure: true }),
    /already has this repository as a\. Use that name/,
  );
  assert.deepEqual(JSON.parse(read()).spaces.team.projects, ['b', 'a']);
  assert.equal(fs.readlinkSync(path.join(team, 'a')), '../a');
  command('validate');

  for (const url of [
    'ssh+git://git@example.test/org/e.git',
    'git+ssh://git@example.test/org/f.git',
  ]) {
    const id = url.match(/(\w)\.git$/)[1];
    addProject(home, url, id, local);
    assert.deepEqual(JSON.parse(read()).projects[id], { remote: url });
  }
});

test('add names a project like git clone names its directory', () => {
  for (const [source, name] of [
    ['git@github.com:org/api.git', 'api'],
    ['https://github.com/org/api/', 'api'],
    ['ssh://git@example.test:2222/org/Next.js.git', 'Next.js'],
    ['https://user@example.test/org/web.git', 'web'],
    ['file:///srv/api.git', 'api'],
    ['/srv/repo/.git', 'repo'],
    ['../local-a', 'local-a'],
    ['host:repo.git', 'repo'],
    ['https://example.test:8080', 'example.test'],
    ['/', ''],
  ])
    assert.equal(repositoryName(source), name, source);
});

test('add without a path adds the project where it runs, named after its repository', (t) => {
  const { home, read, source, config, ultrahome, command } = fixture(t);
  config({ spaces: { team: { spaces: { sub: {} } } } });
  const team = path.join(home, 'team');
  fs.mkdirSync(path.join(team, 'sub'), { recursive: true });
  const local = source('remote');
  addProject(home, 'https://example.test/org/api.git/', undefined, local);
  addProject(team, 'git@example.test:org/web.git', undefined, local);
  // A repository the home already has keeps its ID, whatever its URL says.
  const payments = source('payments');
  ultrahome(['add', payments, 'pay']);
  ultrahome(['add', `file://${payments}/.git`], {
    dir: path.join(team, 'sub'),
  });
  // Even when its name couldn't be a project ID.
  ultrahome(['add', source('.dotfiles'), 'dotfiles']);
  ultrahome(['add', '../../.dotfiles'], { dir: team });
  const layout = JSON.parse(read());
  assert.deepEqual(Object.keys(layout.projects), [
    'api',
    'web',
    'pay',
    'dotfiles',
  ]);
  assert.deepEqual(layout.spaces, {
    team: {
      projects: ['web', 'dotfiles'],
      spaces: { sub: { projects: ['pay'] } },
    },
  });
  assert.equal(fs.readlinkSync(path.join(team, 'web')), '../web');
  assert.equal(fs.readlinkSync(path.join(team, 'sub/pay')), '../../pay');
  assert.match(
    ultrahome(['add', local], { dir: path.join(home, 'api'), failure: true }),
    /api is a project, not a space/,
  );
  command('validate');
});

test('any directory in the home is a space that add can link projects into', (t) => {
  const { home, read, source, ultrahome, command } = fixture(t);
  const api = source('api');
  const web = source('web');
  const team = path.join(home, 'team');
  fs.mkdirSync(path.join(team, 'frontend'), { recursive: true });
  command('validate', { dir: team });
  ultrahome(['add', api], { dir: team });
  ultrahome(['add', web], { dir: path.join(team, 'frontend') });
  assert.deepEqual(JSON.parse(read()).spaces, {
    team: { projects: ['api'], spaces: { frontend: { projects: ['web'] } } },
  });
  assert.equal(fs.readlinkSync(path.join(team, 'api')), '../api');
  assert.equal(fs.readlinkSync(path.join(team, 'frontend/web')), '../../web');
  command('validate', { dir: team });

  // Hidden directories and Git checkouts outside the config aren't spaces.
  const hidden = path.join(home, '.notes');
  fs.mkdirSync(hidden);
  const other = path.join(home, 'other');
  fs.renameSync(source('other'), other);
  fs.mkdirSync(path.join(other, 'docs'));
  const before = read();
  assert.match(
    ultrahome(['add', api], { dir: hidden, failure: true }),
    /\.notes can't be a space\. Space names use letters/,
  );
  assert.match(
    command('validate', { dir: hidden, failure: true }),
    /\.notes can't be a space/,
  );
  assert.match(
    command('validate', { dir: path.join(other, 'docs'), failure: true }),
    /other is a Git checkout, but not a project in \.ultrahome\.json/,
  );
  assert.match(
    ultrahome(['add', api], { dir: path.join(other, 'docs'), failure: true }),
    /other is a Git checkout and cannot be used as a space/,
  );
  assert.equal(read(), before);
  assert(!fs.existsSync(path.join(other, 'docs/api')));
});

test('add with a path that ends in a slash adds the project to that space', (t) => {
  const { home, read, source, config, ultrahome, command } = fixture(t);
  config({ spaces: { team: {} } });
  fs.mkdirSync(path.join(home, 'team'));
  const local = source('remote');
  addProject(home, 'https://example.test/org/api.git', 'team/', local);
  // A space the config doesn't have yet, and a repository the home has.
  addProject(home, 'git@example.test:org/api', 'notes/drafts/', local);
  const web = source('web');
  ultrahome(['add', web, 'site']);
  ultrahome(['add', web, '../team/'], { dir: path.join(home, 'notes') });
  // From the home root, ./ is the root.
  ultrahome(['add', source('cli'), './']);
  const layout = JSON.parse(read());
  assert.deepEqual(Object.keys(layout.projects), ['api', 'site', 'cli']);
  assert.deepEqual(layout.spaces, {
    team: { projects: ['api', 'site'] },
    notes: { spaces: { drafts: { projects: ['api'] } } },
  });
  assert.equal(
    fs.readlinkSync(path.join(home, 'notes/drafts/api')),
    '../../api',
  );
  assert.equal(fs.readlinkSync(path.join(home, 'team/site')), '../site');
  assert.match(
    ultrahome(['add', web, 'cli/'], { failure: true }),
    /cli is a project, not a space/,
  );
  command('validate');
});

test('add leaves the home as it was when it cannot clone the project', (t) => {
  const { home, base, read, ultrahome, command } = fixture(t);
  const before = ['.ultrahome.json', '.gitignore', '.ignore'].map((file) =>
    read('', file),
  );
  const missing = path.join(base, 'missing');
  const output = ultrahome(['add', missing, 'team/'], { failure: true });
  assert.match(
    output,
    /^✖ Couldn't clone missing, so \.ultrahome\.json stays as it was\n {4}fatal: /,
  );
  assert.deepEqual(
    ['.ultrahome.json', '.gitignore', '.ignore'].map((file) => read('', file)),
    before,
  );
  assert(!fs.existsSync(path.join(home, 'team/.claude')));
  assert(!fs.existsSync(path.join(home, 'missing')));
  command('validate');
  command('setup');
});
