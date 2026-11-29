// Ultrahome for the Herdr app: one mod in several parts, chosen by its props.
// - no props: the spaces sidebar (spaces.js), in place of Herdr's own
// - role "menu": a space's right-click menu in a home (menu.js)
// - role "status": the status panel for a space (status.js)
// - role "run": the title bar of a window running Setup (run.js)
// - opened with mod.open, so no role: the output of recent commands (output.js)
// They share one folder because a mod can't import another mod's files.

import { View } from 'gpui-kit';
import { props } from 'herdr';
import { Spaces } from './spaces.js';
import { Menu } from './menu.js';
import { StatusPanel } from './status.js';
import { RunBar } from './run.js';
import { Output } from './output.js';

const PARTS = { menu: Menu, status: StatusPanel, run: RunBar, output: Output };

export default class Ultrahome extends View {
  init(p, cx) {
    // The sidebar's block has no props; an overlay always has props().overlay.
    const role = props()?.role ?? (props()?.overlay ? 'output' : null);
    const Part = PARTS[role] ?? Spaces;
    this.part = new Part();
    this.part.init?.(p, cx);
  }

  render(cx) {
    return this.part.render(cx);
  }

  close(cx) {
    return this.part.close?.(cx);
  }
}
