import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { exists, fixture, run } from './helpers.mjs';

const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const directories = (home, space) =>
  read(path.join(home, space, '.claude/settings.json')).permissions
    .additionalDirectories;

test('setup lets Claude Code sessions in a space edit the checkouts it links to', (t) => {
  const { home, source, config, command } = fixture(t);
  config({
    projects: {
      a: { remote: source('a') },
      b: { remote: source('b') },
      c: { remote: source('c') },
    },
    spaces: {
      checkout: { projects: ['a', 'b'] },
      commerce: { spaces: { returns: { projects: ['a', 'c'] } } },
      empty: {},
    },
  });
  command('setup');
  assert.deepEqual(read(path.join(home, 'checkout/.claude/settings.json')), {
    permissions: { additionalDirectories: ['../a', '../b'] },
  });
  // A session started in a parent space reaches its subspaces' links too.
  assert.deepEqual(directories(home, 'commerce'), ['../a', '../c']);
  assert.deepEqual(directories(home, 'commerce/returns'), [
    '../../a',
    '../../c',
  ]);
  // A space without links needs no settings.
  assert(!exists(path.join(home, 'empty/.claude')));
  command('validate');
});

test("space settings keep the user's own content and entries", (t) => {
  const { home, source, config, command } = fixture(t);
  const projects = { a: { remote: source('a') }, b: { remote: source('b') } };
  config({ projects, spaces: { team: { projects: ['a'] } } });
  const file = path.join(home, 'team/.claude/settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const allow = ['Bash(npm test)'];
  fs.writeFileSync(
    file,
    JSON.stringify(
      {
        model: 'opus',
        permissions: { allow, additionalDirectories: ['~/notes', '../a/'] },
      },
      null,
      2,
    ),
  );
  command('setup');
  // An entry for the checkout counts even when spelled differently.
  assert.deepEqual(directories(home, 'team'), ['~/notes', '../a/']);

  config({ projects, spaces: { team: { projects: ['b'] } } });
  assert.match(
    command('validate', { failure: true }),
    /team\/\.claude\/settings\.json doesn't give Claude Code access to b in permissions\.additionalDirectories, so sessions in team can't edit them/,
  );
  command('setup');
  assert.deepEqual(read(file), {
    model: 'opus',
    permissions: { allow, additionalDirectories: ['~/notes', '../b'] },
  });

  // With no links left, only Ultrahome's entries go.
  config({ projects, spaces: { team: {} } });
  command('setup');
  assert.deepEqual(read(file), {
    model: 'opus',
    permissions: { allow, additionalDirectories: ['~/notes'] },
  });
  command('validate');
});

test('add and remove update space settings, and remove deletes its own file', (t) => {
  const { home, source, config, command, ultrahome } = fixture(t);
  const a = source('a');
  config({ projects: { a: { remote: a } }, spaces: { team: {} } });
  command('setup');
  ultrahome(['add', a, 'team/a']);
  assert.deepEqual(directories(home, 'team'), ['../a']);
  command('validate');
  // Its one line leaves out the settings file.
  const removed = ultrahome(['remove', 'team/a']);
  assert.match(removed, /^✔ Removed team\/a, and kept its checkout at a\./);
  assert.doesNotMatch(removed, /settings/);
  assert(!exists(path.join(home, 'team/.claude')));
  command('validate');
  // Other Claude Code files in the space stay.
  ultrahome(['add', a, 'team/a']);
  const review = path.join(home, 'team/.claude/commands/review.md');
  fs.mkdirSync(path.dirname(review));
  fs.writeFileSync(review, 'Review the diff.\n');
  ultrahome(['remove', 'team/a']);
  assert(!exists(path.join(home, 'team/.claude/settings.json')));
  assert(exists(review));
});

test('setup reports space settings it cannot read', (t) => {
  const { home, source, config, command } = fixture(t);
  config({
    projects: { a: { remote: source('a') } },
    spaces: { team: { projects: ['a'] } },
  });
  const file = path.join(home, 'team/.claude/settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (const [text, message] of [
    ['{"permissions": []}', /permissions must be an object/],
    ['{"permissions": {"additionalDirectories": "../a"}}', /must be a list/],
    ['{"permissions": ', /team\/\.claude\/settings\.json: /],
  ]) {
    fs.writeFileSync(file, text);
    assert.match(command('setup', { failure: true }), message);
  }
});

test('setup clears the settings and directories of spaces the layout drops', (t) => {
  const { home, source, config, command } = fixture(t);
  const projects = { a: { remote: source('a') } };
  config({
    projects,
    spaces: {
      team: { projects: ['a'] },
      commerce: { spaces: { returns: { projects: ['a'] } } },
    },
  });
  command('setup');
  fs.writeFileSync(path.join(home, 'team/AGENTS.md'), '# Team\n');
  command('setup');
  assert.deepEqual(directories(home, 'team'), ['../a']);
  assert.deepEqual(directories(home, 'commerce/returns'), ['../../a']);

  config({ projects });
  command('setup');
  // A space with files of its own keeps its directory, but not the settings
  // that still let sessions there edit its old projects.
  assert(!exists(path.join(home, 'team/.claude')));
  assert(exists(path.join(home, 'team/AGENTS.md')));
  assert(!exists(path.join(home, 'commerce')));
  command('validate');
});

test('the home decides whether to commit space settings', (t) => {
  const { home, git, commit, source, config, ultrahome, command } = fixture(t);
  const b = source('b');
  config({
    projects: { a: { remote: source('a') }, b: { remote: b } },
    spaces: { team: { projects: ['a'] } },
  });
  command('setup');
  const file = 'team/.claude/settings.json';
  // Ultrahome doesn't ignore them.
  run(home, 'git', ['check-ignore', file], true);
  // Committed, they're the same for every teammate, and setup keeps them up
  // to date.
  commit(home);
  assert.equal(git(home, 'ls-files', 'team'), file);
  command('setup');
  assert.equal(git(home, 'status', '--short'), '');
  ultrahome(['add', b, 'team/b']);
  assert.equal(git(home, 'diff', '--name-only', '--', file), file);
  assert.deepEqual(directories(home, 'team'), ['../a', '../b']);
  command('validate');
  // The home can ignore them instead.
  git(home, 'rm', '-q', '--cached', file);
  fs.appendFileSync(path.join(home, '.gitignore'), `/${file}\n`);
  command('setup');
  assert.equal(git(home, 'check-ignore', file), file);
});

// The hooks that setup adds to the home's local settings.
const command = 'npx --yes ultrahome@latest worktree-hook';
const hooks = {
  WorktreeCreate: [{ hooks: [{ type: 'command', command }] }],
  WorktreeRemove: [{ hooks: [{ type: 'command', command }] }],
};

test("the home's local settings base Claude Code worktrees on the local HEAD", (t) => {
  const { home, git, commit, command } = fixture(t);
  const name = '.claude/settings.local.json';
  const file = path.join(home, name);
  // init writes them, and Git ignores them.
  assert.deepEqual(read(file), { worktree: { baseRef: 'head' }, hooks });
  assert.equal(git(home, 'check-ignore', name), name);
  // setup adds the base when it's missing and keeps the user's settings.
  const allow = ['Bash(npm test)'];
  fs.writeFileSync(file, JSON.stringify({ permissions: { allow } }, null, 2));
  assert.match(
    command('validate', { failure: true }),
    /settings\.local\.json doesn't set worktree\.baseRef/,
  );
  command('setup');
  assert.deepEqual(read(file), {
    permissions: { allow },
    worktree: { baseRef: 'head' },
    hooks,
  });
  fs.rmSync(path.join(home, '.claude'), { recursive: true });
  command('setup');
  assert.deepEqual(read(file), { worktree: { baseRef: 'head' }, hooks });
  // A base the user chose stays, with a warning.
  fs.writeFileSync(file, JSON.stringify({ worktree: { baseRef: 'fresh' } }));
  assert.match(command('setup'), /sets worktree\.baseRef to "fresh"/);
  assert.deepEqual(read(file), { worktree: { baseRef: 'fresh' }, hooks });
  fs.writeFileSync(file, JSON.stringify({ worktree: 'head' }));
  assert.match(
    command('setup', { failure: true }),
    /worktree must be an object/,
  );
  // Tracked settings stop commands.
  fs.writeFileSync(file, JSON.stringify({ worktree: { baseRef: 'head' } }));
  commit(home);
  git(home, 'add', '-f', name);
  assert.match(
    command('validate', { failure: true }),
    /Git tracks \.claude\/settings\.local\.json/,
  );
});

test('validate accepts any entry that covers the checkouts, and reports gaps', (t) => {
  const { home, source, config, command } = fixture(t);
  config({
    projects: { a: { remote: source('a') }, b: { remote: source('b') } },
    spaces: { commerce: { spaces: { team: { projects: ['a', 'b'] } } } },
  });
  // An entry for the whole home covers every checkout, so setup adds none.
  const file = path.join(home, 'commerce/team/.claude/settings.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const whole = { permissions: { additionalDirectories: ['../..'] } };
  fs.writeFileSync(file, JSON.stringify(whole));
  command('setup');
  assert.deepEqual(read(file), whole);
  command('validate');

  fs.writeFileSync(
    file,
    JSON.stringify({ permissions: { additionalDirectories: ['../../b'] } }),
  );
  assert.match(
    command('validate', { failure: true }),
    /commerce\/team\/\.claude\/settings\.json doesn't give Claude Code access to a in permissions\.additionalDirectories/,
  );
  command('setup');
  assert.deepEqual(directories(home, 'commerce/team'), ['../../b', '../../a']);
  command('validate');
});

test("setup adds Ultrahome's worktree hooks, unless the user has their own", (t) => {
  const { home, command: run } = fixture(t);
  const file = path.join(home, '.claude/settings.local.json');
  const own = { hooks: [{ type: 'command', command: 'my-worktree' }] };
  // Hooks for other events stay, and the missing ones are added.
  const stop = [{ hooks: [{ type: 'command', command: 'say done' }] }];
  fs.writeFileSync(
    file,
    JSON.stringify({ worktree: { baseRef: 'head' }, hooks: { Stop: stop } }),
  );
  assert.match(
    run('validate', { failure: true }),
    /settings\.local\.json doesn't have Ultrahome's worktree hooks/,
  );
  run('setup');
  assert.deepEqual(read(file).hooks, { Stop: stop, ...hooks });
  // A WorktreeCreate hook of the user's own wins, and needs nothing else.
  fs.writeFileSync(
    file,
    JSON.stringify({
      worktree: { baseRef: 'head' },
      hooks: { WorktreeCreate: [own] },
    }),
  );
  run('setup');
  run('validate');
  assert.deepEqual(read(file).hooks, { WorktreeCreate: [own] });
});
