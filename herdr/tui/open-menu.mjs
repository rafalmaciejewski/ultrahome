// The ultrahome.menu action: opens the menu (menu.mjs) as a popup for the
// focused space.

import { connect } from './lib.mjs';

const herdr = await connect();
try {
  await herdr.request('plugin.pane.open', {
    plugin_id: process.env.HERDR_PLUGIN_ID ?? 'ultrahome',
    entrypoint: 'menu',
    placement: 'popup',
    env: { ULTRAHOME_WORKSPACE: process.env.HERDR_WORKSPACE_ID ?? '' },
    focus: true,
  });
} finally {
  herdr.close();
}
