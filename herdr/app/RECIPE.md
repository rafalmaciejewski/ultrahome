# Ultrahome

Herdr's main layout with a spaces sidebar that knows
[Ultrahome](https://github.com/rafalmaciejewski/ultrahome) homes. Each space
in a home is named after where it is: `checkout/web` for a space, `payments`
for a project, `checkout · feat-x` for a worktree, instead of every space
taking the home repo's name. The home's root and spaces get Ultrahome's
mark, and a space's right-click menu runs Ultrahome's commands.

![Ultrahome](preview.png)

Install it with `npx ultrahome herdr install`, which copies `mods/ultrahome`
and makes `layouts/ultrahome.json` from your own main layout.

## What you see

- The same window as Herdr's main layout (`layouts/main.json` of Herdr
  0.1.18), with the `spaces` block showing the `ultrahome` mod.
- Spaces in an Ultrahome home are named after their place: the home's folder
  name at its root, a space's path from the root (`checkout/web`), a
  project's ID, and in a worktree at `<home>.worktrees/<name>`, one of those
  then ` · <name>`.
- The avatar of the root, of each space, and of a space's worktree is
  Ultrahome's mark, `mods/ultrahome/mark.svg`: a white roof and U on
  `#4b23ab`, 18px with 5px corners. Projects keep Herdr's lettered avatars.
- After the name, rows keep Herdr's git details (repo when unusual, branch
  unless main or master, ↑ahead in `ansi2`, ↓behind in `ansi1`), except:
  a home's spaces and a worktree's own folder show none (they're the home's),
  and a project in a worktree leaves off the worktree's branch,
  `worktree-<name>`.
- Spaces outside a home look exactly as in Herdr's sidebar.

## How it behaves

- Agent status, clicks, dragging to reorder, machine groups, worktree
  nesting and the narrow rail work as in Herdr's sidebar.
- Names follow a space's first terminal as Herdr's own names do: the mod
  renames spaces nobody named (`space.rename`), and gives Herdr's name back
  (`space.rename` with `""`) when the space leaves the home. A space the
  person renamed keeps their name; renaming it to `""` hands it back.
- Right-click a home's space for Ultrahome's menu (↑/↓, Enter, Esc):
  Rename; Open project (a list of the space's projects and subspaces, from
  the root every project and top-level space, each opened with `space.new`
  in its folder); Status, Fetch, Pull, Checkout, and Setup on the root; New
  worktree and Open worktree on projects only; Close.
- Status opens a 640×420 window: a 38px title bar (the mark, `Status ·
  <space>`, Refresh, Fetch, ✕), a row per project (a dot in `ansi2` when
  clean, `ansi3` with changes, `ansi1` when it failed; its ID, branch,
  ↑ahead ↓behind, and changes or "clean"), then the same row for the home
  under its name when `status --json` gives `home`, and a footer with the
  summary and when it checked. Esc closes it.
- Fetch, Pull and Checkout run in the background: the space's row shows
  `fetching…`, `pulling…` or `checking out…` in place of its git details,
  then a notification shows the command's summary line ("Pulled 3
  projects") with its level (✔ success, ! or – warning, ✖ error). Clicking
  it opens a 720×440 dialog with the last 5 results and their output, newest
  first.
- Setup runs `npx --yes ultrahome setup` typed into a new shell in the
  root's folder, shown in a 760×460 window with a 32px title bar: the mark,
  `ultrahome setup · <space>`, and ✕, which ends the shell and closes the
  window.
- Spaces outside a home open Herdr's own `menu`.

## Built from

- `layouts/ultrahome.json`: Herdr's main layout, its `spaces` block's
  `content.mod` set to `ultrahome`.
- `mods/ultrahome/main.js`: one mod in parts, picked by `props().role`:
  none for the sidebar (`spaces.js`), `"menu"` for the popup (`menu.js`),
  `"status"` for the status panel (`status.js`), `"run"` for Setup's title
  bar (`run.js`); opened by `mod.open`, with only `props().overlay`, the
  results dialog (`output.js`). `mod.json`'s `overlay` sizes that dialog.
- `spaces.js`: a copy of Herdr's `spaces` mod with changes marked
  `Ultrahome:`. After a place's two git runs, it runs `place.js`'s
  `FIND_HOME` with `exec("sh", ["-c", FIND_HOME, "sh", cwd], { on })`, and
  `describe()` gives the kind (`root`, `space`, `project`, `worktree`) and
  name. `nameStep()` decides each rename; the names it set are kept in
  `localStorage` under `ultrahome.names`.
- `menu.js`: `readTextFile("<home>/.ultrahome.json", { on })` for Open
  project; for Fetch, Pull and Checkout, a job added to the shared value
  `ultrahome.jobs`, which the sidebar runs; for Setup, `hc run --bg --json
  --no-parent --rm --cwd <folder> [--on m]`, then `hc send`, then
  `openOverlay({ kind: "window", layout })` with a title bar block and a
  `{ terminal }` block.
- `results.js`: `shellRun(args)` runs `npx --yes ultrahome <args>` through
  `exec("sh", ["-c", 'exec "${SHELL:-sh}" -lic "$1"', "sh", command])`,
  after a marker line on both streams that `afterMarker()` cuts at;
  `summary()` picks the notification's line; `statusRow()` and
  `statusSummary()` shape `status --json` for the panel.
- `spaces.js` runs each job with `exec(..., { cwd, on, timeout: 600000 })`,
  keeps the results in the shared value `ultrahome.outputs`, and posts
  `notify({ title, body, level, action: { name: "mod.open", args: { name:
  "ultrahome" } } })`.
- `run.js`: `terminal.kill` from ✕ and from `close()`.
- `place.js`: plain JavaScript with no imports, shared with Ultrahome's
  herdr plugin and its tests.

## Watch out

- A mod can't import another mod's files, so the menu and the window's title
  bar live in the same folder as the sidebar.
- Terminals report folders with links resolved, so a project reached through
  a space's link is named after the project, never the space.
- A whole-home worktree has a copy of `.ultrahome.json`; `FIND_HOME` looks
  for `<home>.worktrees/<name>` before it looks for a home.
- The menu's tasks end when its popup closes, so the long-lived sidebar
  runs Fetch, Pull and Checkout; jobs left over when the app closed are
  dropped at start rather than run.
- A program the app runs directly may not find `npx` (nvm, fnm, Homebrew),
  and shell startup files print: run it in `$SHELL -lic` after a marker.
- `overlay.close` closes dialogs and popups, not windows; the status panel
  closes itself from ✕ or Esc.
- A rename takes a moment to come back in `spaces()`: the mod doesn't ask
  again for 3 seconds, or it would take its own old name for the person's.
- Remote machines run at most 16 execs at once: the home lookup runs after a
  place's git runs, never beside them.
- A window with a terminal closes when the terminal ends, so the shell stays
  open after the command; closing the menu popup would end its task, so the
  popup stays until the shell has started.
- A popup is as tall as its content, and a scrolling element has no height
  of its own: the menu sets its height from its rows (31px each, 9px per
  line between groups, 10px padding), at most 420px, and only then scrolls
  its list. Without that, the popup opens as a thin line.
- `herdr-app check` can't pass props, so it checks only the sidebar part.

## Done when

- A space whose first terminal is in `<home>/checkout` is named `checkout`,
  and follows a `cd` to `<home>/payments` (`payments`) and out of the home
  (Herdr's own name).
- A space renamed by hand keeps its name through `cd`s.
- The root row shows the mark and a non-main branch; a space row shows the
  mark and no branch; a project row shows its letter and its branch.
- Right-clicking a home's space shows Ultrahome's menu; Status opens the
  panel with each project's row; Pull shows `pulling…` on the space's row,
  then a notification such as "Pulled 3 projects" that opens the results
  dialog when clicked.
- Open project on the root lists every project and top-level space.
