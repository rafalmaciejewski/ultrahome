// The title bar of a window running an Ultrahome command, with props
// { role: "run", terminal, title, overlay }. Drag it to move the window; ✕
// ends the command's shell, which closes the window. Closing the window any
// other way, such as switching layouts, ends the shell too.

import { div, image } from 'gpui-kit';
import { h_flex } from 'gpui-base';
import { run, props, closeOverlay, theme } from 'herdr';

export class RunBar {
  end() {
    const { terminal, overlay } = props() ?? {};
    if (this.ended) return;
    this.ended = true;
    if (terminal) run('terminal.kill', { terminal });
    if (overlay) closeOverlay(overlay);
  }

  close() {
    this.end();
  }

  render() {
    const t = theme();
    return h_flex()
      .size_full()
      .px(10)
      .gap(8)
      .items_center()
      .bg(t.chrome)
      .text_size(12)
      .text_color(t.muted)
      .child(image('mods/ultrahome/mark.svg').size(14).flex_none().rounded(3))
      .child(
        div()
          .flex_1()
          .min_w(0)
          .truncate()
          .child(props()?.title ?? 'ultrahome'),
      )
      .child(
        div()
          .id('ultrahome-run-close')
          .flex_none()
          .px(6)
          .py(2)
          .rounded(4)
          .cursor_pointer()
          .hover((s) => s.bg(t.hover).text_color(t.foreground))
          .on_mouse_down('left', (_e, cx) => cx.stop_propagation())
          .on_click(() => this.end())
          .child('✕'),
      );
  }
}
