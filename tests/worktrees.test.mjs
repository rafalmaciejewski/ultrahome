import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { cli, exists, fixture, resultLine } from './helpers.mjs';

// A home with projects a, b, and c. team links a and b, its subspace sub
// links b again, and other links c.
function workspace(t) {
  const context = fixture(t);
  const { home, source, config, command, commit } = context;
  config({
    projects: Object.fromEntries(
      ['a', 'b', 'c'].map((id) => [id, { remote: source(id) }]),
    ),
    spaces: {
      team: { projects: ['a', 'b'], spaces: { sub: { projects: ['b'] } } },
      other: { projects: ['c'] },
    },
  });
  fs.mkdirSync(path.join(home, 'team'));
  fs.writeFileSync(path.join(home, 'team/AGENTS.md'), '# Team\n');
  command('setup');
  // The user's own setting, beside the entries setup wrote.
  const settings = path.join(home, 'team/.claude/settings.json');
  const written = JSON.parse(fs.readFileSync(settings, 'utf8'));
  written.env = { TEAM: '1' };
  fs.writeFileSync(settings, JSON.stringify(written, null, 2));
  commit(home);
  const worktrees = `${home}.worktrees`;
  // Runs the hook as Claude Code does, and returns its result.
  const hook = (input) =>
    spawnSync(process.execPath, [cli, 'worktree-hook'], {
      cwd: home,
      input: JSON.stringify(input),
      encoding: 'utf8',
    });
  return { ...context, worktrees, hook };
}

test('a worktree of a space has a Git worktree of each project it links', (t) => {
  const { home, git, worktrees, ultrahome, command } = workspace(t);
  const team = path.join(home, 'team');
  const output = ultrahome(['worktree', 'add', 'refunds'], { dir: team });
  const dir = path.join(worktrees, 'refunds');
  assert.equal(output, `✔ Worktree refunds is at ${dir}`);
  // Projects on the worktree's branch, a project linked twice once.
  for (const id of ['a', 'b'])
    assert.equal(
      git(path.join(dir, id), 'branch', '--show-current'),
      'worktree-refunds',
    );
  assert.equal(fs.readlinkSync(path.join(dir, 'sub/b')), '../b');
  assert(!exists(path.join(dir, 'c')));
  // The space's own files, with settings that no longer point at the home.
  assert.equal(
    fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8'),
    '# Team\n',
  );
  assert.equal(fs.readlinkSync(path.join(dir, 'CLAUDE.md')), 'AGENTS.md');
  assert.deepEqual(
    JSON.parse(
      fs.readFileSync(path.join(dir, '.claude/settings.json'), 'utf8'),
    ),
    { env: { TEAM: '1' } },
  );
  // The home's checkouts stay as they were.
  assert.notEqual(
    git(path.join(home, 'a'), 'branch', '--show-current'),
    'worktree-refunds',
  );
  assert.match(
    ultrahome(['worktree', 'list']),
    new RegExp(`^✔ refunds  ${dir}, of team, with 2 projects$`, 'm'),
  );
  command('validate');

  // Nothing new, so removing it takes the projects' worktrees and branches.
  assert.equal(
    ultrahome(['worktree', 'rm', 'refunds']),
    '✔ Removed worktree refunds',
  );
  assert(!exists(dir));
  assert.equal(
    git(path.join(home, 'a'), 'branch', '--list', 'worktree-refunds'),
    '',
  );
  assert.match(ultrahome(['worktree', 'list']), /No worktrees/);
  assert(!exists(worktrees));
});

test('removing a worktree keeps what has work in it', (t) => {
  const { home, git, commit, worktrees, ultrahome } = workspace(t);
  ultrahome(['worktree', 'add', 'w'], { dir: path.join(home, 'team') });
  const dir = path.join(worktrees, 'w');
  // A commit on a project's branch, and an uncommitted change in another.
  fs.writeFileSync(path.join(dir, 'a/CHANGES.md'), 'work\n');
  commit(path.join(dir, 'a'));
  fs.writeFileSync(path.join(dir, 'b/README.md'), 'unsaved\n');
  assert.match(
    ultrahome(['worktree', 'remove', 'w'], { failure: true }),
    /Kept branch worktree-w, which has new commits, in a\n✖ Kept worktree w, since b has uncommitted changes\. Commit or move them, then remove it again\./,
  );
  assert(!exists(path.join(dir, 'a')));
  assert(exists(path.join(dir, 'b/README.md')));
  assert.equal(
    git(path.join(home, 'a'), 'branch', '--list', 'worktree-w'),
    'worktree-w',
  );
  // Once that's saved, it goes.
  git(path.join(dir, 'b'), 'checkout', 'README.md');
  ultrahome(['worktree', 'remove', 'w']);
  assert(!exists(dir));

  // So does an edited copy of the space's files, or a new one.
  ultrahome(['worktree', 'add', 'x'], { dir: path.join(home, 'team') });
  fs.appendFileSync(path.join(worktrees, 'x/AGENTS.md'), 'More\n');
  fs.writeFileSync(path.join(worktrees, 'x/notes.md'), 'notes\n');
  assert.match(
    ultrahome(['worktree', 'remove', 'x'], { failure: true }),
    /Kept worktree x, since AGENTS\.md, notes\.md changed/,
  );
  // A worktree of the same name carries on with its kept branch.
  fs.rmSync(path.join(worktrees, 'x/notes.md'));
  fs.writeFileSync(path.join(worktrees, 'x/AGENTS.md'), '# Team\n');
  ultrahome(['worktree', 'remove', 'x']);
  ultrahome(['worktree', 'add', 'w'], { dir: path.join(home, 'team') });
  assert(exists(path.join(worktrees, 'w/a/CHANGES.md')));
});

test("Claude Code's hooks create and remove worktrees", (t) => {
  const { home, worktrees, hook } = workspace(t);
  const create = {
    session_id: 's',
    hook_event_name: 'WorktreeCreate',
    cwd: path.join(home, 'other'),
    name: 'bold-oak-a3f2',
  };
  const created = hook(create);
  assert.equal(created.status, 0, created.stderr);
  // Only the path goes to standard output.
  const dir = path.join(worktrees, 'bold-oak-a3f2');
  assert.equal(created.stdout, `${dir}\n`);
  assert(exists(path.join(dir, 'c/.git')));
  // Asked again, it finds the same one.
  assert.equal(hook(create).stdout, `${dir}\n`);
  const removed = hook({
    hook_event_name: 'WorktreeRemove',
    worktree_path: dir,
  });
  assert.equal(removed.status, 0, removed.stderr);
  assert.equal(removed.stdout, '');
  assert(!exists(dir));

  // From the home root, every project, linked into the spaces.
  const root = hook({ ...create, cwd: home, name: 'all' });
  const all = path.join(worktrees, 'all');
  assert.equal(root.stdout, `${all}\n`);
  for (const id of ['a', 'b', 'c']) assert(exists(path.join(all, id, '.git')));
  assert.equal(fs.readlinkSync(path.join(all, 'team/a')), '../a');
  assert.equal(fs.readlinkSync(path.join(all, 'team/sub/b')), '../../b');

  // A session in a project, or a bad name, gets an error.
  const inside = hook({ ...create, cwd: path.join(home, 'a'), name: 'p' });
  assert.notEqual(inside.status, 0);
  assert.match(inside.stderr, /not from project a/);
  assert.notEqual(hook({ ...create, name: '../x' }).status, 0);
});

test('prune removes the worktrees that have nothing in them yet', (t) => {
  const { home, git, commit, worktrees, ultrahome } = workspace(t);
  const team = path.join(home, 'team');
  for (const name of ['empty', 'committed', 'dirty', 'edited'])
    ultrahome(['worktree', 'add', name], { dir: team });
  fs.writeFileSync(path.join(worktrees, 'committed/a/CHANGES.md'), 'work\n');
  commit(path.join(worktrees, 'committed/a'));
  fs.writeFileSync(path.join(worktrees, 'dirty/b/README.md'), 'unsaved\n');
  fs.appendFileSync(path.join(worktrees, 'edited/AGENTS.md'), 'More\n');

  const output = ultrahome(['worktree', 'prune']);
  assert.match(output, resultLine('✔', 'empty', 'removed'));
  assert.match(output, resultLine('–', 'committed', 'kept: new commits in a'));
  assert.match(
    output,
    resultLine('–', 'dirty', 'kept: b has uncommitted changes'),
  );
  assert.match(output, resultLine('–', 'edited', 'kept: AGENTS.md changed'));
  assert.match(output, /^✔ Removed 1 of 4 worktrees, 3 kept$/m);
  assert(!exists(path.join(worktrees, 'empty')));
  assert.equal(
    git(path.join(home, 'a'), 'branch', '--list', 'worktree-empty'),
    '',
  );
  for (const name of ['committed', 'dirty', 'edited'])
    assert(exists(path.join(worktrees, name)));
});
