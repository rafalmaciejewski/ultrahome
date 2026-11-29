// The right-click menu of a space in an Ultrahome home, opened by the sidebar
// as a popup with props { role: "menu", target: { id }, home }, where home is
// the space's place (see place.js). It looks and works like Herdr's own
// menu (↑/↓ move, Enter runs, Esc closes), with Ultrahome's items:
// - Open project: a list of what the space has, each opened as a new space
// - Status: the status panel (status.js)
// - Fetch, Pull, Checkout: `npx ultrahome` in the space's folder, in the
//   background, ending with a notification (see jobs in spaces.js)
// - Setup, at the root: `npx ultrahome setup` in a window over the layout
// Herdr's worktree items stay on projects only: on the root or a space
// they'd make a worktree of the home's own repo, without its projects.

import { div, svg } from 'gpui-kit';
import { v_flex, h_flex, ScrollHandle } from 'gpui-base';
import {
  run,
  props,
  closeOverlay,
  openOverlay,
  notify,
  theme,
  keys,
  spaces,
  hc,
  readTextFile,
  shared,
  setShared,
} from 'herdr';
import { openable } from './place.js';

const icon = (name) => `mods/workspace-chrome/${name}.svg`;

// Commands waiting for the sidebar to run them in the background: the menu
// closes as soon as one is picked, and its tasks end with it.
export const JOBS = 'ultrahome.jobs';

// A popup is as tall as its content, which has to say how tall it is: a row,
// a line between groups, the padding, and the most the popup takes before
// its list scrolls.
const ROW = 31;
const LINE = 9;
const PADDING = 10;
const MOST = 420;

// The key bound to a command, for the hint on the right (as in Herdr's menu).
function shortcut(name, args) {
  const value = args && Object.values(args)[0];
  const k = keys().find(
    (b) =>
      b.section === 'global' &&
      (b.action === name || b.action === `${name}:${value}`),
  );
  return k ? k.keys : '';
}

// Starts `npx ultrahome <command>` (Setup) in a new shell of `machine`
// (null: this computer) in `folder`, and shows it in a window. The shell
// stays open after the command, so its output stays readable; the window's
// ✕ ends it.
async function start(machine, folder, command, title) {
  const args = [
    'run',
    '--bg',
    '--json',
    '--no-parent',
    '--rm',
    '--cwd',
    folder,
  ];
  if (machine) args.push('--on', machine);
  const started = await hc(args);
  if (started.code !== 0) throw new Error(started.stderr || started.stdout);
  let address = JSON.parse(started.stdout).address;
  if (machine && !address.includes('/')) address = `${machine}/${address}`;
  // Typed into the person's own shell, so it finds npx as they would.
  // --yes: npx would otherwise ask before its first download of Ultrahome.
  const sent = await hc(['send', address, `npx --yes ultrahome ${command}`]);
  if (sent.code !== 0) {
    run('terminal.kill', { terminal: address });
    throw new Error(sent.stderr || sent.stdout);
  }
  openOverlay({
    kind: 'window',
    key: `ultrahome-${address}`,
    width: 760,
    height: 460,
    layout: {
      type: 'column',
      children: [
        {
          type: 'block',
          size: { px: 32 },
          content: {
            mod: 'ultrahome',
            props: { role: 'run', terminal: address, title },
          },
        },
        { type: 'block', content: { terminal: address } },
      ],
    },
  });
}

export class Menu {
  init(_props, cx) {
    this.at = 0;
    this.list = null; // Open project's entries once shown, [] while loading
    this.busy = null; // the item starting its command
    this.scroll = ScrollHandle.new(); // keeps the chosen item in view in a long list
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  space() {
    return spaces().find((s) => s.id === props()?.target?.id);
  }

  items() {
    const { target, home } = props() ?? {};
    const id = target?.id;
    if (this.list) {
      return [
        ['Back', 'back', {}, icon('chevron-left')],
        ...this.list.map((e) => [
          e.name,
          'open',
          e,
          icon(e.kind === 'space' ? 'layers' : 'folder'),
        ]),
      ];
    }
    const ultrahome = (label, command, glyph) => [
      label,
      'ultrahome',
      { command },
      icon(glyph),
    ];
    return [
      ['Rename', 'space.rename', { id }, icon('square-pen')],
      ...(home.kind === 'project'
        ? []
        : [['Open project', 'list', {}, icon('folder-plus')]]),
      ['Status', 'status', {}, icon('git-compare')],
      ['Fetch', 'job', { command: 'fetch' }, icon('clock')],
      ['Pull', 'job', { command: 'pull' }, icon('archive')],
      ['Checkout', 'job', { command: 'checkout' }, icon('git-branch')],
      ...(home.kind === 'root'
        ? [ultrahome('Setup', 'setup', 'settings')]
        : []),
      ...(home.kind === 'project'
        ? [
            [
              'New worktree',
              'worktree',
              { space: id, folder: home.folder, action: 'new' },
              icon('git-branch'),
            ],
            [
              'Open worktree',
              'worktree',
              { space: id, folder: home.folder, action: 'open' },
              icon('git-branch'),
            ],
          ]
        : []),
      ['Close', 'space.close', { id }, icon('x')],
    ];
  }

  // A line above the first item of each group.
  divides(list, i) {
    if (i === 0) return false;
    if (this.list) return i === 1;
    const group = (c) =>
      c === 'ultrahome' || c === 'status' || c === 'job'
        ? 1
        : c === 'worktree'
          ? 2
          : c === 'space.close'
            ? 3
            : 0;
    return group(list[i][1]) !== group(list[i - 1][1]);
  }

  showList(cx) {
    const { home } = props();
    const space = this.space();
    this.list = [];
    this.at = 0;
    cx.notify();
    cx.spawn(async (cx) => {
      try {
        const text = await readTextFile(`${home.home}/.ultrahome.json`, {
          on: space?.machine ?? null,
        });
        this.list = openable(JSON.parse(text ?? '{}'), home.home, home.space);
        if (!this.list.length)
          notify({
            title: 'Nothing to open here',
            body: 'This space has no projects or subspaces in .ultrahome.json.',
            level: 'info',
          });
      } catch (e) {
        notify({
          title: "Couldn't read the home's .ultrahome.json",
          body: String(e.message ?? e),
          level: 'error',
        });
        this.list = null;
      }
      cx.notify();
    });
  }

  choose(i, cx) {
    const it = this.items()[i];
    if (!it || this.busy !== null) return;
    const [label, command, args] = it;
    const overlay = props()?.overlay;
    const space = this.space();
    if (command === 'list') return this.showList(cx);
    if (command === 'back') {
      this.list = null;
      this.at = 0;
      return cx.notify();
    }
    if (command === 'open') {
      closeOverlay(overlay);
      run('space.new', { folder: args.folder, machine: space?.machine ?? '' });
      return;
    }
    if (command === 'worktree') {
      closeOverlay(overlay);
      openOverlay({
        mod: 'worktree',
        kind: 'dialog',
        ...(args.action === 'open'
          ? { width: 560, height: 480 }
          : { width: 440, height: 260 }),
        props: args,
      });
      return;
    }
    if (command === 'status') {
      closeOverlay(overlay);
      const { home } = props();
      openOverlay({
        mod: 'ultrahome',
        kind: 'window',
        key: `ultrahome-status-${space?.id ?? home.folder}`,
        width: 640,
        height: 420,
        props: {
          role: 'status',
          space: space?.id ?? null,
          machine: space?.machine ?? null,
          home,
        },
      });
      return;
    }
    if (command === 'job') {
      closeOverlay(overlay);
      const { home } = props();
      const job = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        command: args.command,
        space: space?.id ?? null,
        machine: space?.machine ?? null,
        folder: home.folder,
        name: home.name,
      };
      setShared(JOBS, [...(shared(JOBS) ?? []), job]);
      return;
    }
    if (command === 'ultrahome') {
      // The popup stays until the shell has started: closing it would end this task.
      const { home } = props();
      this.busy = i;
      cx.notify();
      cx.spawn(async (cx) => {
        try {
          await start(
            space?.machine ?? null,
            home.folder,
            args.command,
            `ultrahome ${args.command} · ${home.name}`,
          );
        } catch (e) {
          notify({
            title: `Couldn't run ultrahome ${args.command}`,
            body: String(e.message ?? e),
            level: 'error',
          });
        }
        closeOverlay(overlay);
      });
      return;
    }
    closeOverlay(overlay);
    run(command, args);
  }

  render(cx) {
    const t = theme();
    const list = this.items();
    const loading = this.list?.length === 0;
    const lines = list.filter((_, i) => this.divides(list, i)).length;
    const height =
      PADDING + ROW * (list.length + (loading ? 1 : 0)) + LINE * lines;
    const rows = v_flex()
      .id('ultrahome-menu-items')
      .flex_1()
      .min_h(0)
      .when(height > MOST, (el) =>
        el.overflow_y_scrollbar().mode('always').track_scroll(this.scroll),
      )
      .children(
        list.map((it, i) =>
          v_flex()
            .when(this.divides(list, i), (el) =>
              el.child(div().mx(7).my(4).h(1).bg(t.border)),
            )
            .child(
              h_flex()
                .id(`mi-${i}`)
                .h(ROW)
                .px(8)
                .gap(9)
                .rounded(7)
                .items_center()
                .justify_between()
                .text_color(t.foreground)
                .when(i === this.at, (el) => el.bg(t.selected))
                .hover((s) => s.bg(t.hover))
                .on_click((_e, cx) => this.choose(i, cx))
                .child(svg(it[3]).size(14).flex_none().text_color(t.muted))
                .child(div().flex_1().min_w(0).truncate().child(it[0]))
                .child(
                  div()
                    .flex_none()
                    .text_size(11)
                    .text_color(t.dim)
                    .child(
                      this.busy === i
                        ? 'Starting…'
                        : it[1].includes('.')
                          ? shortcut(it[1], it[2])
                          : '',
                    ),
                ),
            ),
        ),
      )
      .when(loading, (el) =>
        el.child(h_flex().h(ROW).px(8).text_color(t.dim).child('Loading…')),
      );
    return v_flex()
      .id('ultrahome-menu')
      .track_focus(this.handle)
      .w_full()
      .h(Math.min(height, MOST))
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .on_key_down((e, cx) => {
        if (e.key === 'down') this.at = (this.at + 1) % list.length;
        else if (e.key === 'up')
          this.at = (this.at + list.length - 1) % list.length;
        else if (e.key === 'enter') this.choose(this.at, cx);
        else if (e.key === 'escape') {
          if (this.list) this.list = null;
          else closeOverlay(props().overlay);
        } else return;
        this.scroll.scroll_to_item(this.at);
        cx.notify();
      })
      .child(rows);
  }
}
