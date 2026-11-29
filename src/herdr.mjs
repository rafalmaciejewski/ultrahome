import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { atomic, stat } from './filesystem.mjs';
import { done, failed, skipped } from './report.mjs';

// Ultrahome's integration with herdr, in this package's herdr/ folder: a mod
// and a layout for the Herdr app (app/), and a plugin for the herdr terminal
// app (tui/). See docs/herdr.md.
const SOURCE = fileURLToPath(new URL('../herdr/', import.meta.url));
// The name of the app's mod and layout, and the plugin's ID.
const NAME = 'ultrahome';

// The config shown after installing the plugin: the sidebar rows that use
// its tokens in place of herdr's branch details, and a key for its menu.
export const TUI_CONFIG = `[ui.sidebar.spaces]
rows = [
  ["state_icon", "$uh_mark", "workspace"],
  ["$uh_branch", "$uh_sync"],
]

[[keys.command]]
key = "prefix+u"
type = "plugin_action"
command = "ultrahome.menu"
description = "Ultrahome menu"`;

// The Herdr app's folder, as the app finds it.
export function appHome(env = process.env) {
  return env.HERDR_APP_HOME || path.join(os.homedir(), '.config', 'herdr-app');
}

// Where the plugin is copied, so it outlives the npx cache it came from.
export function pluginDir(env = process.env) {
  const data = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(data, 'ultrahome', 'herdr-plugin');
}

// Runs a program and returns { status, output }, with status null when it
// isn't installed.
function call(command, args, env) {
  const result = spawnSync(command, args, { env, encoding: 'utf8' });
  if (result.error?.code === 'ENOENT') return { status: null, output: '' };
  if (result.error) throw result.error;
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`.trim(),
  };
}

// Files the app writes into a mod's folder, for editors.
const APP_FILES = new Set(['gpui-kit.d.ts', 'jsconfig.json']);

// Makes folder `target` a copy of `source`: writes each file that changed
// over its old version, then deletes the files `source` no longer has. The
// app reloads a mod and its images as their files change, so a file is never
// missing along the way, and one that didn't change isn't reloaded.
function syncDir(source, target) {
  for (const entry of fs.readdirSync(source, { recursive: true })) {
    const from = path.join(source, entry);
    const to = path.join(target, entry);
    if (stat(from).isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      continue;
    }
    const data = fs.readFileSync(from);
    if (stat(to)?.isFile() && data.equals(fs.readFileSync(to))) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    atomic(to, data);
  }
  for (const entry of fs.readdirSync(target, { recursive: true })) {
    if (APP_FILES.has(entry) || stat(path.join(source, entry))) continue;
    fs.rmSync(path.join(target, entry), { recursive: true, force: true });
  }
}

// Points the block that shows the `spaces` mod in layout `node` at
// Ultrahome's mod. Returns whether the layout shows Ultrahome's mod now.
function useMod(node) {
  if (node?.content?.mod === 'spaces') node.content.mod = NAME;
  if (node?.content?.mod === NAME) return true;
  return (node?.children ?? []).some(useMod);
}

// Copies the mod into the app's folder, adds a layout that shows it (made
// from the app's own main layout, so it matches the installed app), and
// switches to that layout if the app is open.
export function installApp(env = process.env) {
  const home = appHome(env);
  if (!stat(home)?.isDirectory())
    return skipped(`Herdr app not found: no ${home}`);
  syncDir(
    path.join(SOURCE, 'app', 'mods', NAME),
    path.join(home, 'mods', NAME),
  );
  const layout = path.join(home, 'layouts', `${NAME}.json`);
  const kept = Boolean(stat(layout));
  if (!kept) {
    const main = path.join(home, 'layouts', 'main.json');
    const from = stat(main)
      ? main
      : path.join(SOURCE, 'app', 'layouts', `${NAME}.json`);
    const tree = JSON.parse(fs.readFileSync(from, 'utf8'));
    if (!useMod(tree))
      return failed(
        `Herdr app: ${from} has no spaces sidebar to replace`,
        `Installed the ${NAME} mod. Show it in a layout of your own with { "mod": "${NAME}" }.`,
      );
    fs.mkdirSync(path.dirname(layout), { recursive: true });
    atomic(layout, JSON.stringify(tree, null, 2) + '\n');
  }
  const switched =
    call('herdr-app', ['do', 'layout.switch', '--name', NAME], env).status ===
    0;
  const parts = [
    `Herdr app: installed the ${NAME} mod`,
    kept ? `kept your ${NAME} layout` : `added the ${NAME} layout`,
  ];
  return {
    ...done(`${parts.join(', ')}${switched ? ', and switched to it' : ''}`),
    details: switched
      ? ''
      : `Switch to the ${NAME} layout in Herdr with ctrl-shift-l, or in Settings.`,
  };
}

// Copies the plugin out of this package and links it into herdr.
export function installTui(env = process.env) {
  const dir = pluginDir(env);
  if (call('herdr', ['--version'], env).status === null)
    return skipped('herdr not found');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  fs.cpSync(path.join(SOURCE, 'tui'), dir, { recursive: true });
  const linked = call('herdr', ['plugin', 'link', dir], env);
  if (linked.status !== 0)
    return failed(`herdr: couldn't link the plugin at ${dir}`, linked.output);
  return {
    ...done(`herdr: linked the ${NAME} plugin from ${dir}`),
    details: `Add this to herdr's config.toml for its sidebar and menu key:\n\n${TUI_CONFIG}`,
  };
}

// Takes the layout and mod out of the app, switching back to Herdr's main
// layout first if the app shows Ultrahome's.
export function uninstallApp(env = process.env) {
  const home = appHome(env);
  const layout = path.join(home, 'layouts', `${NAME}.json`);
  const mod = path.join(home, 'mods', NAME);
  if (!stat(layout) && !stat(mod))
    return skipped(`Herdr app: Ultrahome isn't installed in ${home}`);
  const status = call('herdr-app', ['status'], env);
  let shown = null;
  try {
    shown = JSON.parse(status.output).layout;
  } catch {}
  if (status.status === 0 && shown === NAME)
    call('herdr-app', ['do', 'layout.switch', '--name', 'main'], env);
  fs.rmSync(layout, { force: true });
  fs.rmSync(mod, { recursive: true, force: true });
  return done(`Herdr app: removed the ${NAME} mod and layout`);
}

// Unlinks the plugin from herdr and deletes its copy.
export function uninstallTui(env = process.env) {
  const dir = pluginDir(env);
  if (!stat(dir)) return skipped("herdr: Ultrahome's plugin isn't installed");
  const unlinked = call('herdr', ['plugin', 'unlink', NAME], env);
  if (unlinked.status !== null && unlinked.status !== 0)
    return failed("herdr: couldn't unlink the plugin", unlinked.output);
  fs.rmSync(dir, { recursive: true, force: true });
  return done(`herdr: unlinked the ${NAME} plugin`);
}
