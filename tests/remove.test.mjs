import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { exists, fixture } from './helpers.mjs';

test('remove deletes a link, keeps its checkout and formatting, and updates ignores', (t) => {
  const { home, git, read, source, ultrahome, command } = fixture(t);
  const remote = JSON.stringify(source('remote'));
  fs.writeFileSync(
    path.join(home, '.ultrahome.json'),
    `{
  "version": 1,
  "projects": { "a": { "remote": ${remote} } },
  "spaces": {
    "team": { "projects": ["a"] },
    "other": { "projects": ["a"] }
  }
}
`,
  );
  command('setup');
  // Another space still links the checkout.
  assert.equal(ultrahome(['remove', 'team/a']), '✔ Removed team/a');
  const text = read();
  assert(text.includes('    "other": { "projects": ["a"] }\n'), text);
  assert.deepEqual(JSON.parse(text).spaces, {
    team: { projects: [] },
    other: { projects: ['a'] },
  });
  assert(!exists(path.join(home, 'team/a')));
  assert(fs.lstatSync(path.join(home, 'other/a')).isSymbolicLink());
  assert(fs.lstatSync(path.join(home, 'a')).isDirectory());
  assert.doesNotMatch(read('', '.gitignore'), /team\/a/);
  assert.doesNotMatch(read('', '.ignore'), /team\/a/);
  command('validate');

  // From a space directory, with the trailing slash shells complete, and
  // through the rm alias. The last link to a checkout says how to delete it.
  assert.match(
    ultrahome(['rm', 'a/'], { dir: path.join(home, 'other') }),
    /^✔ Removed other\/a, and kept its checkout at a\. To remove that too, run npx ultrahome remove a from the home root\.$/,
  );
  assert(!exists(path.join(home, 'other/a')));
  command('validate');
  assert.equal(git(home, 'check-ignore', 'a'), 'a');
});

test('remove keeps the formatting of the rest of the config', (t) => {
  const { home, read, source, command, ultrahome } = fixture(t);
  const remotes = Object.fromEntries(
    ['a', 'b', 'c'].map((id) => [id, JSON.stringify(source(id))]),
  );
  const remote = (id) => remotes[id];
  const before = `{
  "version": 1,
  "projects": {
    "a": { "remote": ${remote('a')} },
    "b": { "remote": ${remote('b')} },
    "c": { "remote": ${remote('c')} }
  },
  "spaces": {
    "team": { "projects": ["a", "b", "c"] },
    "other": {
      "projects": [
        "b",
        "c"
      ]
    }
  }
}
`;
  fs.writeFileSync(path.join(home, '.ultrahome.json'), before);
  command('setup');
  for (const entry of ['team/a', 'team/c', 'other/b', 'a'])
    ultrahome(['remove', entry]);
  assert.equal(
    read(),
    before
      .replace(`    "a": { "remote": ${remote('a')} },\n`, '')
      .replace('["a", "b", "c"]', '["b"]')
      .replace('        "b",\n        "c"', '        "c"'),
  );
});

test('remove keeps the checkout and says how to delete it', (t) => {
  const { home, git, read, source, config, ultrahome, command } = fixture(t);
  config({ projects: { busy: { remote: source('source-busy') } } });
  command('setup');
  const notes = path.join(home, 'busy/notes.txt');
  fs.writeFileSync(notes, 'work in progress\n');
  assert.match(
    ultrahome(['remove', 'busy']),
    /^✔ Removed busy, and kept its checkout, since Ultrahome doesn't delete checkouts\. Push or copy anything you need from it, then run rm -rf busy\.$/,
  );
  assert.deepEqual(JSON.parse(read()).projects, {});
  assert.equal(fs.readFileSync(notes, 'utf8'), 'work in progress\n');
  // The kept checkout stays ignored and guarded until it's gone.
  assert.equal(git(home, 'check-ignore', 'busy'), 'busy');
  assert.match(command('validate'), /then run rm -rf busy/);
  fs.rmSync(path.join(home, 'busy'), { recursive: true });
  command('setup');
  assert.doesNotMatch(read('', '.gitignore'), /busy/);
  command('validate');
});

test('remove refuses what other entries depend on and leaves the config untouched', (t) => {
  const { home, read, source, config, ultrahome, command } = fixture(t);
  config({
    projects: {
      a: { remote: source('remote') },
      b: { remote: source('source-b') },
    },
    spaces: {
      other: { projects: ['a'] },
      team: { spaces: { sub: { projects: ['a', 'b'] } } },
    },
  });
  command('setup');
  const before = read();
  const failures = [
    [['remove', 'a'], /Spaces link to a: other\/a, team\/sub\/a/],
    [['remove', 'b'], /Spaces link to b: team\/sub\/b\. Remove those links/],
    [['remove', 'team'], /team is a space/],
    [['remove', 'missing'], /missing is not a project/],
    [['remove', '../a'], /Invalid project path/],
  ];
  for (const [args, message] of failures)
    assert.match(ultrahome(args, { failure: true }), message);
  assert.equal(read(), before);
  assert(fs.lstatSync(path.join(home, 'team/sub/a')).isSymbolicLink());
  command('validate');
});
