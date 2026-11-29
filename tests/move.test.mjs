import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { exists, fixture } from './helpers.mjs';

// A home with projects a and b, where team links both.
function workspace(t) {
  const context = fixture(t);
  const { home, source } = context;
  const remote = (id) => JSON.stringify(source(id));
  fs.writeFileSync(
    path.join(home, '.ultrahome.json'),
    `{
  "version": 1,
  "projects": {
    "a": { "remote": ${remote('a')} },
    "b": { "remote": ${remote('b')} }
  },
  "spaces": {
    "team": { "projects": ["a", "b"] },
    "other": {}
  }
}
`,
  );
  context.command('setup');
  const spaces = () => JSON.parse(context.read()).spaces;
  const link = (entry) =>
    fs.lstatSync(path.join(home, entry), { throwIfNoEntry: false });
  const allowed = (space) =>
    JSON.parse(context.read(space, '.claude/settings.json')).permissions
      .additionalDirectories;
  return { ...context, spaces, link, allowed };
}

test('move moves a link to another space, and keeps the rest of the formatting', (t) => {
  const { home, read, ultrahome, command, spaces, link, allowed } =
    workspace(t);
  assert.equal(
    ultrahome(['move', 'team/a', 'other']),
    '✔ Moved a from team to other',
  );
  assert(read().includes('\n    "a": { "remote": '), read());
  assert.deepEqual(spaces(), {
    team: { projects: ['b'] },
    other: { projects: ['a'] },
  });
  assert(!link('team/a'));
  assert.equal(fs.readlinkSync(path.join(home, 'other/a')), '../a');
  // Claude Code in each space can edit what it now links.
  assert.deepEqual(allowed('team'), ['../b']);
  assert.deepEqual(allowed('other'), ['../a']);
  assert.match(read('', '.gitignore'), /^\/other\/a$/m);
  assert.doesNotMatch(read('', '.gitignore'), /team\/a/);
  command('validate');

  // Through the mv alias, with the trailing slash shells complete.
  assert.equal(
    ultrahome(['mv', 'other/a/', 'team/']),
    '✔ Moved a from other to team',
  );
  assert(!exists(path.join(home, 'other/.claude/settings.json')));
  command('validate');
});

test('move creates the space it moves a project into', (t) => {
  const { home, ultrahome, command, spaces, link } = workspace(t);
  // A trailing slash names the space, however deep.
  assert.equal(
    ultrahome(['move', 'team/a', 'work/backend/']),
    '✔ Moved a from team to the new space work/backend',
  );
  // So does a path that ends with the project's ID.
  assert.equal(
    ultrahome(['move', 'team/b', 'front/b']),
    '✔ Moved b from team to the new space front',
  );
  assert.deepEqual(spaces(), {
    team: { projects: [] },
    other: {},
    work: { spaces: { backend: { projects: ['a'] } } },
    front: { projects: ['b'] },
  });
  assert(link('work/backend/a').isSymbolicLink());
  assert(link('front/b').isSymbolicLink());
  command('validate');

  // A directory that the config doesn't declare yet is a space already.
  fs.mkdirSync(path.join(home, 'notes'));
  assert.equal(
    ultrahome(['move', 'front/b', 'notes']),
    '✔ Moved b from front to notes',
  );
  assert.deepEqual(spaces().notes, { projects: ['b'] });
  command('validate');
});

test('move takes paths relative to the space it runs in', (t) => {
  const { home, ultrahome, command, spaces } = workspace(t);
  const team = path.join(home, 'team');
  assert.equal(
    ultrahome(['mv', 'a', '../other/'], { dir: team }),
    '✔ Moved a from team to other',
  );
  // `.` is the space it runs in.
  assert.equal(
    ultrahome(['mv', '../other/a', '.'], { dir: team }),
    '✔ Moved a from other to team',
  );
  assert.equal(
    ultrahome(['mv', 'b', 'sub/'], { dir: team }),
    '✔ Moved b from team to the new space team/sub',
  );
  assert.deepEqual(spaces().team, {
    projects: ['a'],
    spaces: { sub: { projects: ['b'] } },
  });
  command('validate');
});

test('move links a project at the home root, and moves a link back there', (t) => {
  const { home, ultrahome, command, spaces, link } = workspace(t);
  // Every checkout stays at the home root, so a project there gets linked.
  assert.equal(ultrahome(['move', 'a', 'other/']), '✔ Linked a in other');
  assert(link('a').isDirectory());
  assert(link('other/a').isSymbolicLink());
  // Moving a link to the root only removes the link.
  assert.equal(
    ultrahome(['move', 'a', '..'], { dir: path.join(home, 'other') }),
    '✔ Moved a from other to the home root',
  );
  assert(!link('other/a'));
  assert(link('a').isDirectory());
  assert.deepEqual(spaces().other, { projects: [] });
  command('validate');
});

test('move refuses moves it cannot make, and changes nothing', (t) => {
  const { base, read, ultrahome } = workspace(t);
  const before = read();
  // Already there is fine.
  assert.equal(ultrahome(['move', 'team/a', 'team']), '✔ a is already in team');
  for (const [args, message] of [
    [
      ['team/a', 'other/c'],
      /Spaces link projects under their IDs, so a can't be called c\. To move it into a space other\/c, end the path with a slash: other\/c\//,
    ],
    [['team/a', 'b/'], /^✖ b is a project, not a space$/],
    [['team/a', 'b/sub/'], /^✖ b is a project, not a space$/],
    [
      ['team', 'other/'],
      /^✖ team is a space\. move moves one project at a time\.$/,
    ],
    [['other/a', 'team/'], /^✖ other\/a is not a project in this home$/],
    [['team/a', '../'], /is outside the home/],
    [['a', 'team/'], /^✖ team already links a$/],
  ])
    assert.match(ultrahome(['move', ...args], { failure: true }), message);
  assert.equal(read(), before);

  // A space that links the project already says how to drop the other link.
  ultrahome(['add', path.join(base, 'b'), 'other/']);
  const linked = read();
  assert.match(
    ultrahome(['move', 'team/b', 'other/'], { failure: true }),
    /^✖ other already links b\. To remove it from team, run npx ultrahome remove team\/b from the home root\.$/,
  );
  assert.equal(read(), linked);
});
