import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cli, exists, root } from './helpers.mjs';

// A machine with the Herdr app's folder (with Herdr's main layout) at `app`,
// and stand-ins for herdr-app and herdr on PATH that log their arguments.
// `programs` names the stand-ins to provide; herdr-app reports `shown` as the
// layout it shows.
function machine(
  t,
  { programs = ['herdr-app', 'herdr'], shown = 'main' } = {},
) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'uh-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const app = path.join(base, 'herdr-app');
  const bin = path.join(base, 'bin');
  const log = path.join(base, 'calls.log');
  fs.mkdirSync(path.join(app, 'layouts'), { recursive: true });
  fs.mkdirSync(bin);
  fs.copyFileSync(
    path.join(root, 'herdr/app/layouts/ultrahome.json'),
    path.join(app, 'layouts/main.json'),
  );
  // Herdr's main layout shows its own spaces mod.
  const main = path.join(app, 'layouts/main.json');
  fs.writeFileSync(
    main,
    fs
      .readFileSync(main, 'utf8')
      .replace('"mod": "ultrahome"', '"mod": "spaces"'),
  );
  for (const name of programs)
    fs.writeFileSync(
      path.join(bin, name),
      `#!/bin/sh\necho "${name} $*" >> "${log}"\n` +
        (name === 'herdr-app'
          ? `[ "$1" = status ] && echo '{"layout":"${shown}"}'\n`
          : '') +
        'exit 0\n',
      { mode: 0o755 },
    );
  const env = {
    ...process.env,
    HERDR_APP_HOME: app,
    XDG_DATA_HOME: path.join(base, 'data'),
    PATH: `${bin}:/usr/bin:/bin`,
  };
  const ultrahome = (args, failure = false) => {
    const result = spawnSync(process.execPath, [cli, ...args], {
      env,
      encoding: 'utf8',
    });
    const output = result.stdout + result.stderr;
    if (failure) assert.notEqual(result.status, 0, output);
    else assert.equal(result.status, 0, output);
    return output;
  };
  const calls = () =>
    exists(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
  return {
    base,
    app,
    plugin: path.join(base, 'data/ultrahome/herdr-plugin'),
    ultrahome,
    calls,
  };
}

test('installs the mod and layout in the Herdr app, and the herdr plugin', (t) => {
  const { app, plugin, ultrahome, calls } = machine(t);
  const output = ultrahome(['herdr', 'install']);
  assert.match(
    output,
    /Herdr app: installed the ultrahome mod, added the ultrahome layout, and switched to it/,
  );
  assert.match(output, /herdr: linked the ultrahome plugin/);
  assert.match(output, /"\$uh_branch", "\$uh_sync"/);
  // The mod, and a layout made from the app's main one that shows it.
  for (const file of [
    'main.js',
    'spaces.js',
    'menu.js',
    'run.js',
    'place.js',
    'mark.svg',
  ])
    assert(exists(path.join(app, 'mods/ultrahome', file)), file);
  const layout = fs.readFileSync(
    path.join(app, 'layouts/ultrahome.json'),
    'utf8',
  );
  assert.match(layout, /"mod": "ultrahome"/);
  assert.doesNotMatch(layout, /"mod": "spaces"/);
  // The plugin, copied out of the package.
  for (const file of [
    'herdr-plugin.toml',
    'poller.mjs',
    'hook.mjs',
    'menu.mjs',
    'place.js',
  ])
    assert(exists(path.join(plugin, file)), file);
  assert.deepEqual(calls(), [
    'herdr-app do layout.switch --name ultrahome',
    'herdr --version',
    `herdr plugin link ${plugin}`,
  ]);
});

test('installing again updates the mod and keeps the layout', (t) => {
  const { app, ultrahome } = machine(t);
  ultrahome(['herdr', 'install', '--app']);
  const layout = path.join(app, 'layouts/ultrahome.json');
  fs.writeFileSync(
    layout,
    fs.readFileSync(layout, 'utf8').replace('"px": 268', '"px": 300'),
  );
  fs.writeFileSync(path.join(app, 'mods/ultrahome/old.js'), '');
  // The app's own files for editors stay.
  fs.writeFileSync(path.join(app, 'mods/ultrahome/gpui-kit.d.ts'), '');
  // A file that didn't change isn't written again, so the app doesn't reload it.
  const mark = path.join(app, 'mods/ultrahome/mark.svg');
  fs.utimesSync(mark, 0, 0);
  const output = ultrahome(['herdr', 'install', '--app']);
  assert.match(output, /kept your ultrahome layout/);
  assert.equal(fs.statSync(mark).mtimeMs, 0);
  assert.match(fs.readFileSync(layout, 'utf8'), /"px": 300/);
  assert(!exists(path.join(app, 'mods/ultrahome/old.js')));
  assert(exists(path.join(app, 'mods/ultrahome/gpui-kit.d.ts')));
});

test('installs only what is there, and says how to switch layouts', (t) => {
  const { app, ultrahome } = machine(t, { programs: [] });
  const output = ultrahome(['herdr', 'install']);
  assert.match(output, /added the ultrahome layout\n/);
  assert.match(
    output,
    /Switch to the ultrahome layout in Herdr with ctrl-shift-l/,
  );
  assert.match(output, /– herdr not found/);
  assert(exists(path.join(app, 'layouts/ultrahome.json')));
  // Asked for by name, what's missing fails.
  assert.match(
    ultrahome(['herdr', 'install', '--tui'], true),
    /herdr not found/,
  );
});

test('fails when neither app is there', (t) => {
  const { app, ultrahome } = machine(t, { programs: [] });
  fs.rmSync(app, { recursive: true });
  const output = ultrahome(['herdr', 'install'], true);
  assert.match(output, /Herdr app not found/);
  assert.match(output, /Neither the Herdr app nor herdr is here/);
});

test('uninstalls both, switching the app back to its main layout', (t) => {
  const { app, plugin, ultrahome, calls } = machine(t, { shown: 'ultrahome' });
  ultrahome(['herdr', 'install']);
  const output = ultrahome(['herdr', 'uninstall']);
  assert.match(output, /Herdr app: removed the ultrahome mod and layout/);
  assert.match(output, /herdr: unlinked the ultrahome plugin/);
  assert.match(output, /keep the names Ultrahome gave them/);
  assert(!exists(path.join(app, 'mods/ultrahome')));
  assert(!exists(path.join(app, 'layouts/ultrahome.json')));
  assert(!exists(plugin));
  assert.deepEqual(calls().slice(3), [
    'herdr-app status',
    'herdr-app do layout.switch --name main',
    'herdr plugin unlink ultrahome',
  ]);
  // Nothing left to remove.
  assert.match(ultrahome(['herdr', 'uninstall']), /isn't installed/);
});
