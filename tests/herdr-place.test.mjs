import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture } from './helpers.mjs';
import {
  FIND_HOME,
  describe,
  nameStep,
  openable,
  parseFound,
} from '../herdr/app/mods/ultrahome/place.js';

// A home with projects a and b. team links both, and its subspace web
// links b.
function workspace(t) {
  const context = fixture(t);
  const { home, source, config, command, commit } = context;
  config({
    projects: { a: { remote: source('a') }, b: { remote: source('b') } },
    spaces: {
      team: { projects: ['a', 'b'], spaces: { web: { projects: ['b'] } } },
    },
  });
  command('setup');
  commit(home);
  return context;
}

// What FIND_HOME finds for `folder`, as the mods describe it.
function place(folder) {
  const result = spawnSync('sh', ['-c', FIND_HOME, 'sh', folder], {
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return describe(parseFound(result.stdout));
}

test('names the root, spaces, and projects of a home', (t) => {
  const { home } = workspace(t);
  const name = path.basename(home);
  assert.deepEqual(place(home), {
    kind: 'root',
    name,
    home,
    folder: home,
    space: '.',
    worktree: null,
    branch: null,
  });
  assert.equal(place(path.join(home, '.claude')).name, name);
  const web = place(path.join(home, 'team/web'));
  assert.equal(web.kind, 'space');
  assert.equal(web.name, 'team/web');
  assert.equal(web.space, 'team/web');
  assert.equal(web.folder, path.join(home, 'team/web'));
  assert.equal(place(path.join(home, 'team/.claude')).name, 'team');
  // A project, and a link to it from a space, which resolves to it.
  for (const folder of ['a', 'team/a']) {
    const project = place(path.join(home, folder));
    assert.equal(project.kind, 'project');
    assert.equal(project.name, 'a');
    assert.equal(project.project, 'a');
    assert.equal(project.folder, path.join(home, 'a'));
  }
  fs.mkdirSync(path.join(home, 'b/src'));
  assert.equal(place(path.join(home, 'team/web/b/src')).name, 'b');
});

test('finds nothing outside a home', (t) => {
  const { base } = workspace(t);
  assert.equal(place(base), null);
  assert.equal(place(path.join(base, 'missing')), null);
});

test('names worktrees of a space and of the whole home', (t) => {
  const { home, ultrahome } = workspace(t);
  const team = path.join(home, 'team');
  ultrahome(['worktree', 'add', 'refunds'], { dir: team });
  const dir = `${home}.worktrees/refunds`;
  const top = place(dir);
  assert.equal(top.kind, 'worktree');
  assert.equal(top.name, 'team · refunds');
  assert.equal(top.home, home);
  assert.equal(top.worktree, 'refunds');
  assert.equal(place(path.join(dir, 'web')).name, 'team/web · refunds');
  const project = place(path.join(dir, 'web/b'));
  assert.equal(project.kind, 'project');
  assert.equal(project.name, 'b · refunds');
  assert.equal(project.branch, 'worktree-refunds');
  // The whole home's worktree has a copy of the home's config.
  ultrahome(['worktree', 'add', 'all']);
  const all = `${home}.worktrees/all`;
  assert.equal(place(all).name, `${path.basename(home)} · all`);
  assert.equal(place(path.join(all, 'team')).name, 'team · all');
  assert.equal(place(path.join(all, 'a')).name, 'a · all');
});

test('a worktree without its record is named after the home', (t) => {
  const { home } = workspace(t);
  const dir = `${home}.worktrees/loose`;
  fs.mkdirSync(dir, { recursive: true });
  assert.equal(place(dir).name, `${path.basename(home)} · loose`);
});

test('offers the projects and spaces to open from each space', () => {
  const config = {
    projects: { a: {}, b: {} },
    spaces: {
      team: { projects: ['a'], spaces: { web: { projects: ['b'] } } },
      old: { groups: { sub: {} } },
    },
  };
  assert.deepEqual(openable(config, '/h', '.'), [
    { kind: 'project', name: 'a', folder: '/h/a' },
    { kind: 'project', name: 'b', folder: '/h/b' },
    { kind: 'space', name: 'team', folder: '/h/team' },
    { kind: 'space', name: 'old', folder: '/h/old' },
  ]);
  assert.deepEqual(openable(config, '/h', 'team'), [
    { kind: 'project', name: 'a', folder: '/h/a' },
    { kind: 'space', name: 'team/web', folder: '/h/team/web' },
  ]);
  assert.deepEqual(openable(config, '/h', 'old'), [
    { kind: 'space', name: 'old/sub', folder: '/h/old/sub' },
  ]);
  assert.deepEqual(openable(config, '/h', 'missing'), []);
});

test('renames only spaces Ultrahome named or nobody did', () => {
  const step = (name, named, want, ours) =>
    nameStep({ name, named, want, ours });
  // Herdr's own name: renamed where it's wrong, left where it's right.
  assert.deepEqual(step('home', false, 'team', undefined), { rename: 'team' });
  assert.equal(step('a', false, 'a', undefined), null);
  assert.equal(step('tmp', false, null, undefined), null);
  // Ultrahome's name: kept up to date, given back when the space leaves.
  assert.deepEqual(step('team', true, 'team/web', 'team'), {
    rename: 'team/web',
  });
  assert.equal(step('team', true, 'team', 'team'), null);
  assert.deepEqual(step('team', true, null, 'team'), { rename: '' });
  // The person's name: never touched, and forgotten once they rename.
  assert.equal(step('mine', true, 'team', undefined), null);
  assert.deepEqual(step('mine', true, 'team', 'team'), { release: true });
});
