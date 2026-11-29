# herdr

[herdr](https://herdr.dev) runs your terminals and coding agents in spaces.
It names each space after the repo of its first terminal, so every space in
a home is named after the home itself. Ultrahome's integration names them
after where they are in the home, and adds Ultrahome's commands to them.

It comes in two parts, both in this package:

- A mod for the **Herdr app**, the desktop app.
- A plugin for **herdr**, the terminal app.

Install whichever you use:

```sh
npx ultrahome herdr install
```

This installs the mod if the Herdr app's folder (`~/.config/herdr-app`, or
`$HERDR_APP_HOME`) is there, and the plugin if `herdr` is on your PATH. Add
`--app` or `--tui` for just one. Run it again after updating Ultrahome to
update them. `npx ultrahome herdr uninstall` removes them.

## Names

Ultrahome names a space after where its first terminal is:

| Its first terminal is in          | The space is called |
| --------------------------------- | ------------------- |
| The home's root, `team-home/`     | `team-home`         |
| A space, `team-home/checkout/web` | `checkout/web`      |
| A project, `team-home/payments`   | `payments`          |
| A project through a space's link  | `payments`          |
| A worktree of `checkout`          | `checkout · feat-x` |
| A project in that worktree        | `payments · feat-x` |
| Anywhere outside a home           | herdr's own name    |

A space's name follows its first terminal, as herdr's own names do. A space
you've renamed keeps your name. Spaces in a home on another machine get
their names too.

## The Herdr app

`herdr install` copies the `ultrahome` mod into the app's `mods` folder and
adds an `ultrahome` layout, a copy of Herdr's main layout with the mod in
place of Herdr's spaces sidebar. It switches to that layout if the app is
open. Otherwise, switch to it with `ctrl-shift-l` or in Settings.

The mod's sidebar works like Herdr's own, with these changes:

- The home's root and its spaces have Ultrahome's mark, as do a space's
  worktrees. Projects keep Herdr's lettered avatars.
- The root keeps its branch. A home's spaces leave off the repo and branch,
  which are the home's.
- Projects keep their own branch. A project in a worktree leaves off the
  worktree's branch, `worktree-<name>`, until it's on another one.

Right-click a space in a home for Ultrahome's menu:

- **Open project** opens one of the space's projects or subspaces, or from
  the root any project or top-level space, as a new space.
- **Status** opens a panel listing each project, and then the home, with
  its branch, how far it is from its upstream, and its uncommitted changes.
  **Refresh** checks again, and **Fetch** fetches each one first.
- **Fetch**, **Pull**, and **Checkout** run in the background. The space's
  row says `pulling…` while they run, and a notification then says how it
  went, such as "Pulled 12 projects". Click it for the output of the last
  few commands.
- **Setup**, on the root, runs in a window over the layout, which keeps its
  output until you close it with ✕.

These run `npx ultrahome` in the space's folder, on its machine, through
your login shell, so `npx` is found as it is in your terminals.

- **New worktree** and **Open worktree**, Herdr's Git worktrees, are on
  projects only. On the root or a space, they'd make a worktree of the
  home's own repo, without its projects. Use
  [`ultrahome worktree`](commands.md#worktree) there instead.
- **Rename** and **Close** work as in Herdr's menu.

Spaces outside a home get Herdr's own menu.

The mod renames spaces only while its sidebar is in the shown layout. The
copy of Herdr's sidebar doesn't get Herdr's later changes to its own: run
`herdr install` again after updating Ultrahome to get the copy from that
release. Delete `layouts/ultrahome.json` first to make the layout again
from the app's current main layout.

## herdr

`herdr install` copies the plugin to `~/.local/share/ultrahome/herdr-plugin`
(under `$XDG_DATA_HOME` if set) and links it with `herdr plugin link`. It
needs herdr 0.9.5 or later and Node.js on the PATH that herdr runs plugins
with. Then add this to herdr's `config.toml`, which `herdr install` prints
too:

```toml
[ui.sidebar.spaces]
rows = [["state_icon", "$uh_mark", "workspace"], ["$uh_branch", "$uh_sync"]]

[[keys.command]]
key = "prefix+u"
type = "plugin_action"
command = "ultrahome.menu"
description = "Ultrahome menu"
```

herdr can't hide one space's branch, so the plugin reports its own tokens
for every space in place of herdr's `branch` and `git_status`: `$uh_branch`
and `$uh_sync` leave a home's spaces out, as in the app, and `$uh_mark`
marks the home's root and spaces with ⌂.

`prefix+u` opens the menu for the focused space: Status, Fetch, Pull,
Checkout, Setup on the root, and Open project. herdr has no way to add items
to its own right-click menu.

herdr has no event for a terminal changing folders, so the plugin looks
every two seconds. herdr starts it with its startup hook, and its focus and
creation hooks start it again if it has stopped.

herdr can't give a renamed space its own name back. So once the plugin
renames a space, it keeps naming it: after the home inside one, and as
herdr would outside one. Spaces keep the last name it gave them after you
uninstall it.
