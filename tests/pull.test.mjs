import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture } from './helpers.mjs';

// A home whose projects are cloned from local repos, with a way to commit
// a change upstream and to read what a checkout has of it.
function workspace(t, ids, spaces) {
  const context = fixture(t);
  const { home, commit, source, config, command } = context;
  const sources = Object.fromEntries(ids.map((id) => [id, source(id)]));
  config({
    projects: Object.fromEntries(
      ids.map((id) => [id, { remote: sources[id] }]),
    ),
    spaces,
  });
  command('setup');
  const change = (id, text) => {
    fs.writeFileSync(path.join(sources[id], 'CHANGES.md'), text);
    commit(sources[id]);
  };
  const pulled = (id) => {
    const file = path.join(home, id, 'CHANGES.md');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : undefined;
  };
  return { ...context, sources, change, pulled };
}

test('pull updates every project of the home, a space, or one project', (t) => {
  const { home, git, change, pulled, ultrahome } = workspace(
    t,
    ['a', 'b', 'c'],
    {
      team: { projects: ['a'], spaces: { sub: { projects: ['b'] } } },
      other: { projects: ['c'] },
    },
  );
  const all = ['a', 'b', 'c'];
  for (const id of all) change(id, 'first\n');
  // A tag with the branch's name doesn't change which branch it pulls.
  const a = path.join(home, 'a');
  git(a, 'tag', git(a, 'branch', '--show-current'));
  // From a space, its projects and its subspaces' projects.
  const output = ultrahome(['pull'], { dir: path.join(home, 'team') });
  assert.match(output, /^Pulling a\.\.\.$/m);
  assert.match(output, /^Pulling b\.\.\.$/m);
  assert.doesNotMatch(output, /Pulling c/);
  assert.match(output, /^Ultrahome pull complete$/m);
  assert.deepEqual(all.map(pulled), ['first\n', 'first\n', undefined]);

  // From inside a project, even through a link, only that project.
  fs.mkdirSync(path.join(home, 'c/docs'));
  ultrahome(['pull'], { dir: path.join(home, 'other/c/docs') });
  assert.deepEqual(all.map(pulled), ['first\n', 'first\n', 'first\n']);

  // From the home root, every project.
  for (const id of all) change(id, 'second\n');
  ultrahome(['pull']);
  assert.deepEqual(all.map(pulled), ['second\n', 'second\n', 'second\n']);

  // An empty space has nothing to pull.
  fs.mkdirSync(path.join(home, 'empty'));
  assert.doesNotMatch(
    ultrahome(['pull'], { dir: path.join(home, 'empty') }),
    /Pulling/,
  );
});

test('pull skips projects it cannot pull, and --force pulls uncommitted changes', (t) => {
  const ids = [
    'dirty',
    'clash',
    'detached',
    'local',
    'gone',
    'clean',
    'missing',
  ];
  const { home, base, git, commit, sources, change, pulled, ultrahome } =
    workspace(t, ids);
  for (const id of ids) change(id, 'upstream\n');
  const readme = path.join(home, 'dirty/README.md');
  fs.writeFileSync(readme, 'local change\n');
  // A local change to a file that also changes upstream.
  fs.writeFileSync(path.join(sources.clash, 'README.md'), 'upstream\n');
  commit(sources.clash);
  const clash = path.join(home, 'clash/README.md');
  fs.writeFileSync(clash, 'local\n');
  git(path.join(home, 'detached'), 'switch', '-q', '--detach');
  git(path.join(home, 'local'), 'switch', '-q', '-c', 'feature');
  fs.rmSync(path.join(base, 'gone'), { recursive: true });
  fs.rmSync(path.join(home, 'missing'), { recursive: true });

  const output = ultrahome(['pull'], { failure: true });
  for (const message of [
    'Skipped dirty: it has uncommitted changes. Commit or stash them, or run npx ultrahome pull --force.',
    "Skipped detached: it isn't on a branch.",
    'Skipped local: its branch feature has no upstream branch to pull from.',
    "Couldn't pull gone. See Git's output above.",
    'Missing checkout missing. Run npx ultrahome setup.',
  ])
    assert(output.includes(message), output);
  assert.doesNotMatch(output, /complete/);
  assert.equal(pulled('clean'), 'upstream\n');
  assert.equal(pulled('dirty'), undefined);

  // With --force, Git stashes the changes, pulls, and applies them again.
  const forced = ultrahome(['pull', '--force'], { failure: true });
  assert.doesNotMatch(forced, /Skipped dirty/);
  assert.match(forced, /Skipped detached/);
  assert.equal(pulled('dirty'), 'upstream\n');
  assert.equal(fs.readFileSync(readme, 'utf8'), 'local change\n');
  // If they conflict, the conflicts stay in the checkout, and the changes in
  // the stash.
  assert(
    forced.includes(
      'Pulled clash, but its uncommitted changes conflict with what came in. Resolve the conflicts in clash. Git also kept the changes in its stash.',
    ),
    forced,
  );
  assert.match(fs.readFileSync(clash, 'utf8'), /^<<<<<<< /);
  assert.equal(
    git(path.join(home, 'clash'), 'stash', 'list').split('\n').length,
    1,
  );
});
