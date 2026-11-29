// The status panel: a window with each project of a space, and the home
// itself, from `ultrahome status --json` run in the space's folder on its
// machine. Opened by the
// menu with props { role: "status", space, machine, home, overlay }. Refresh
// asks again, Fetch fetches first, ✕ or Esc closes. Drag it to move it.

import { div, image } from 'gpui-kit';
import { v_flex, h_flex } from 'gpui-base';
import { exec, props, closeOverlay, theme } from 'herdr';
import { afterMarker, shellRun, statusRow, statusSummary } from './results.js';

const time = (date) =>
  `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

export class StatusPanel {
  init(_props, cx) {
    this.projects = null; // status --json's projects, once it has answered
    this.home = null; // and its home, which it leaves out in a project
    this.error = null;
    this.busy = null; // "Checking…" or "Fetching…" while it runs
    this.at = null; // when it last answered
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.load(cx, false);
  }

  load(cx, fetch) {
    if (this.busy) return;
    const { home, machine } = props() ?? {};
    this.busy = fetch ? 'Fetching…' : 'Checking…';
    cx.notify();
    cx.spawn(async (cx) => {
      const [command, args] = shellRun([
        'status',
        '--json',
        ...(fetch ? ['--fetch'] : []),
      ]);
      try {
        const result = await exec(command, args, {
          cwd: home.folder,
          on: machine ?? null,
          timeout: 600000,
        });
        const out = afterMarker(result.stdout);
        try {
          const value = JSON.parse(out);
          this.projects = value.projects ?? [];
          this.home = value.home ?? null;
          this.error = null;
        } catch {
          this.error =
            (afterMarker(result.stderr) || out).trim() ||
            `ultrahome status failed with exit code ${result.code}`;
        }
      } catch (e) {
        this.error = String(e.message ?? e);
      }
      this.busy = null;
      this.at = new Date();
      cx.notify();
    });
  }

  dismiss() {
    closeOverlay(props()?.overlay);
  }

  button(t, id, label, onClick, enabled = true) {
    return div()
      .id(id)
      .flex_none()
      .px(8)
      .py(3)
      .rounded(5)
      .text_color(enabled ? t.muted : t.dim)
      .when(enabled, (el) =>
        el
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_click(onClick),
      )
      .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
      .child(label);
  }

  // `key` names the row's element, which is the project's ID unless given.
  row(t, project, key = `status-${project.id}`) {
    const row = statusRow(project);
    const tone = { done: t.ansi2, warning: t.ansi3, failed: t.ansi1 }[row.tone];
    return h_flex()
      .id(key)
      .h(30)
      .flex_none()
      .px(12)
      .gap(10)
      .items_center()
      .rounded(6)
      .hover((s) => s.bg(t.hover))
      .child(div().flex_none().text_size(9).text_color(tone).child('●'))
      .child(
        div()
          .w(150)
          .flex_none()
          .truncate()
          .text_color(t.foreground)
          .child(row.id),
      )
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .text_color(t.muted)
          .child(row.branch),
      )
      .child(
        h_flex()
          .w(90)
          .flex_none()
          .gap(5)
          .when(row.ahead > 0, (el) =>
            el.child(div().text_color(t.ansi2).child(`↑${row.ahead}`)),
          )
          .when(row.behind > 0, (el) =>
            el.child(div().text_color(t.ansi1).child(`↓${row.behind}`)),
          )
          .when(Boolean(row.sync), (el) =>
            el.child(div().text_color(t.dim).child(row.sync)),
          ),
      )
      .child(
        div()
          .w(170)
          .flex_none()
          .truncate()
          .text_color(
            row.tone === 'failed'
              ? t.ansi1
              : row.changes === 'clean'
                ? t.dim
                : t.ansi3,
          )
          .child(row.changes),
      );
  }

  render() {
    const t = theme();
    const { home } = props() ?? {};
    const footer = this.busy
      ? this.busy
      : this.projects
        ? `${statusSummary(this.projects, this.home)}${this.at ? ` · checked at ${time(this.at)}` : ''}`
        : '';
    return v_flex()
      .id('ultrahome-status')
      .track_focus(this.handle)
      .size_full()
      .bg(t.popover)
      .text_size(12.5)
      .on_key_down((e) => {
        if (e.key === 'escape') this.dismiss();
      })
      .child(
        h_flex()
          .h(38)
          .flex_none()
          .px(12)
          .gap(8)
          .items_center()
          .border_b(1)
          .border_color(t.border)
          .child(
            image('mods/ultrahome/mark.svg').size(16).flex_none().rounded(4),
          )
          .child(
            div()
              .flex_1()
              .min_w(0)
              .truncate()
              .text_color(t.foreground)
              .child(`Status · ${home?.name ?? ''}`),
          )
          .child(
            this.button(
              t,
              'status-refresh',
              'Refresh',
              (_e, cx) => this.load(cx, false),
              !this.busy,
            ),
          )
          .child(
            this.button(
              t,
              'status-fetch',
              'Fetch',
              (_e, cx) => this.load(cx, true),
              !this.busy,
            ),
          )
          .child(this.button(t, 'status-close', '✕', () => this.dismiss())),
      )
      .child(
        v_flex()
          .id('status-rows')
          .flex_1()
          .min_h(0)
          .p(6)
          .overflow_y_scrollbar()
          .mode('always')
          .when(Boolean(this.error), (el) =>
            el.child(
              div()
                .p(8)
                .text_color(t.ansi1)
                .font_family('JetBrains Mono')
                .child(this.error),
            ),
          )
          .when(!this.error && !this.projects, (el) =>
            el.child(
              div()
                .p(8)
                .text_color(t.dim)
                .child(this.busy ?? ''),
            ),
          )
          .when(!this.error && Boolean(this.projects), (el) =>
            el.children((this.projects ?? []).map((p) => this.row(t, p))),
          )
          // The home comes last, as in `status`. Project IDs can't start
          // with a dot, so its element can't take a project's name.
          .when(!this.error && Boolean(this.home), (el) =>
            el.child(
              this.row(
                t,
                { ...this.home, id: home?.name ?? 'Home' },
                'status-.home',
              ),
            ),
          ),
      )
      .child(
        h_flex()
          .h(30)
          .flex_none()
          .px(14)
          .items_center()
          .border_t(1)
          .border_color(t.border)
          .text_size(11.5)
          .text_color(t.dim)
          .child(footer),
      );
  }
}
