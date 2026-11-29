# Ultrahome for herdr

A [herdr](https://herdr.dev) plugin for
[Ultrahome](https://github.com/rafalmaciejewski/ultrahome) homes. It names
each space after where it is in a home, such as `checkout` or `payments`,
instead of after the home's repo, and adds a menu of Ultrahome's commands.

```sh
npx ultrahome herdr install --tui
```

Then add this to herdr's `config.toml`:

```toml
[ui.sidebar.spaces]
rows = [["state_icon", "$uh_mark", "workspace"], ["$uh_branch", "$uh_sync"]]

[[keys.command]]
key = "prefix+u"
type = "plugin_action"
command = "ultrahome.menu"
description = "Ultrahome menu"
```

It needs herdr 0.9.5 or later and Node.js. See
[herdr](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/herdr.md)
for how it works.
