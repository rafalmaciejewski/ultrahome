import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fixture, resultLine } from './helpers.mjs';

// A home with projects a and b, and a way to commit upstream.
function workspace(t) {
  const context = fixture(t);
  const { commit, source, config, command } = context;
  const sources = { a: source('a'), b: source('b') };
  config({
    projects: { a: { remote: sources.a }, b: { remote: sources.b } },
  });
  command('setup');
  const change = (id) => {
    fs.appendFileSync(path.join(sources[id], 'README.md'), 'more\n');
    commit(sources[id]);
  };
  return { ...context, sources, change };
}

test('fetch updates what each project knows of its remote, and nothing else', (t) => {
  const { home, git, change, ultrahome } = workspace(t);
  const a = path.join(home, 'a');
  const main = git(a, 'branch', '--show-current');
  const head = git(a, 'rev-parse', 'HEAD');
  change('a');
  const output = ultrahome(['fetch']);
  assert.match(output, resultLine('✔', 'a', '1 ref updated'));
  assert.match(output, resultLine('✔', 'b', 'up to date'));
  assert.match(output, /^✔ Fetched 2 projects$/m);
  assert.equal(git(a, 'rev-parse', 'HEAD'), head);
  assert.notEqual(git(a, 'rev-parse', `origin/${main}`), head);
});

test('fetch uses the remote that points to the project in a fork setup', (t) => {
  const { home, base, git, change, ultrahome } = workspace(t);
  const a = path.join(home, 'a');
  const main = git(a, 'branch', '--show-current');
  // The project as upstream, and a fork as origin.
  git(a, 'remote', 'rename', 'origin', 'upstream');
  const fork = path.join(base, 'fork');
  git(base, 'clone', '-q', '--bare', path.join(base, 'b'), fork);
  git(a, 'remote', 'add', 'origin', fork);
  change('a');
  const before = git(a, 'rev-parse', `upstream/${main}`);
  assert.match(ultrahome(['fetch']), resultLine('✔', 'a', '1 ref updated'));
  assert.notEqual(git(a, 'rev-parse', `upstream/${main}`), before);
});

test('status and checkout fetch first with --fetch', (t) => {
  const { home, git, sources, change, read, ultrahome } = workspace(t);
  const main = git(path.join(home, 'a'), 'branch', '--show-current');
  change('a');
  assert.match(ultrahome(['status']), resultLine('✔', 'a', main));
  assert.match(
    ultrahome(['status', '--fetch']),
    resultLine('!', 'a', `${main}, 1 behind`),
  );

  // A default branch that's new on the remote.
  git(sources.b, 'branch', 'release');
  const config = JSON.parse(read());
  config.projects.b.defaultBranch = 'release';
  fs.writeFileSync(path.join(home, '.ultrahome.json'), JSON.stringify(config));
  assert.match(
    ultrahome(['checkout'], { failure: true }),
    resultLine(
      '–',
      'b',
      "has no branch release, locally or from origin. If it's new, run npx ultrahome checkout --fetch.",
    ),
  );
  assert.match(
    ultrahome(['checkout', '--fetch']),
    resultLine('✔', 'b', 'switched to release'),
  );
  assert.equal(
    git(path.join(home, 'b'), 'branch', '--show-current'),
    'release',
  );

  // A named branch that's new on the remote tracks it, rather than starting
  // as a new branch.
  git(sources.b, 'branch', 'topic');
  assert.match(
    ultrahome(['checkout', 'topic', '--fetch', '--only', 'b']),
    resultLine('✔', 'b', 'switched to topic'),
  );
  assert.equal(
    git(path.join(home, 'b'), 'config', 'branch.topic.remote'),
    'origin',
  );
});
