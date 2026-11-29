// The output of Ultrahome's recent background commands (Fetch, Pull and
// Checkout from a space's menu), newest first. Their notifications open it
// with mod.open, which can't pass props, so it reads them from the shared
// value "ultrahome.outputs" that the sidebar keeps (see jobs in spaces.js).

import { div, image } from 'gpui-kit';
import { v_flex, h_flex } from 'gpui-base';
import { props, closeOverlay, theme, shared, settings } from 'herdr';

export const OUTPUTS = 'ultrahome.outputs';
// How many results it keeps, and how much of each one's output.
export const KEEP = 5;
export const LONGEST = 20000;

const LEVEL_COLORS = { success: 'ansi2', warning: 'ansi3', error: 'ansi1' };

export class Output {
  init(_props, cx) {
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  dismiss() {
    closeOverlay(props()?.overlay);
  }

  render() {
    const t = theme();
    const outputs = shared(OUTPUTS) ?? [];
    const font = settings().font_family ?? 'JetBrains Mono';
    return v_flex()
      .id('ultrahome-output')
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
            div().flex_1().text_color(t.foreground).child('Ultrahome results'),
          )
          .child(
            div()
              .id('output-close')
              .flex_none()
              .px(8)
              .py(3)
              .rounded(5)
              .cursor_pointer()
              .text_color(t.muted)
              .hover((s) => s.bg(t.hover).text_color(t.foreground))
              .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
              .on_click(() => this.dismiss())
              .child('✕'),
          ),
      )
      .child(
        v_flex()
          .id('output-list')
          .flex_1()
          .min_h(0)
          .p(12)
          .gap(16)
          .overflow_y_scrollbar()
          .when(!outputs.length, (el) =>
            el.child(div().text_color(t.dim).child('No results yet')),
          )
          .children(
            outputs.map((o, i) =>
              v_flex()
                .id(`output-${i}`)
                .flex_none()
                .gap(6)
                .child(
                  h_flex()
                    .gap(8)
                    .items_center()
                    .child(
                      div()
                        .flex_none()
                        .text_size(9)
                        .text_color(t[LEVEL_COLORS[o.level] ?? 'unknown'])
                        .child('●'),
                    )
                    .child(div().text_color(t.foreground).child(o.title))
                    .child(
                      div().text_color(t.dim).child(`${o.space} · ${o.time}`),
                    ),
                )
                .child(
                  v_flex()
                    .p(10)
                    .rounded(6)
                    .bg(t.background)
                    .font_family(font)
                    .text_size(12)
                    .text_color(t.muted)
                    .children(
                      (o.text || '(no output)')
                        .split('\n')
                        .map((line) => div().min_h(16).truncate().child(line)),
                    ),
                ),
            ),
          ),
      );
  }
}
