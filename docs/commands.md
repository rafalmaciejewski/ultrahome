# Commands

Run each command with `npx ultrahome <command>` inside the home. Commands find
the home by looking up from the current directory for the first Git
repository with a `.ultrahome.json` at its top. `setup` and
`set-default-branches` run only from the home root. `pull`, `checkout`, and
`validate` work on the whole home from the root, or on one space from that
space's directory.

## init

```sh
npx ultrahome init [dir]
```

Creates a home in `dir`, the current directory by default: a Git repository
with an empty `.ultrahome.json`, an `AGENTS.md`, a `CLAUDE.md` that links to
it, and the ignore files. A new repository starts on `main`, or on the branch
that Git's `init.defaultBranch` names. Like `setup`, it also installs the
fetch guard and sets the home's local `.claude/settings.local.json`. See
[Security](security.md).
Running it again in an existing home keeps its config and `AGENTS.md`, unless
that `AGENTS.md` is still the unedited one from an earlier version, which it
updates like `setup` does.

To start from a layout you already have, write it to `.ultrahome.json` in the
[config format](config.md) and run `setup`.

## add

```sh
npx ultrahome add <source> [path]
```

Adds a project to `.ultrahome.json` and clones it. Every project is cloned
once, at the home root, under its ID. If the clone fails, `add` leaves
`.ultrahome.json` as it was, so you can fix the URL or your access and run
it again.

`[path]` is where the project goes. Its last part is the name, and any parts
before it are spaces:

```sh
npx ultrahome add git@github.com:example/payments.git payments
npx ultrahome add git@github.com:example/storefront.git checkout/storefront
```

The first command clones `payments` at the home root. The second clones
`storefront` at the home root and links it into the `checkout` space, which
it creates if needed.

Paths are relative to where you run `add`. From `checkout/`, the same project
is just `storefront`.

Without a path, the project goes where you run `add`, named the way
`git clone` names its directory: after the last part of the URL, without
`.git`. So from `checkout/`, this links `storefront` into the space:

```sh
npx ultrahome add git@github.com:example/storefront.git
```

A path that ends with a slash names only the space, and the project gets the
same name. From the home root, this does the same:

```sh
npx ultrahome add git@github.com:example/storefront.git checkout/
```

Any directory in the home outside the projects is a space, so to start one,
create its directory and run `add` there. The config declares a space once
`add` links a project into it. Space names follow the same rules as project
IDs, so `add` refuses hidden directories, such as `.notes`.

When the home already has the repository, `add` links the existing checkout
instead of cloning it again, whatever URL form you give. A link is always
named after its project, so without a name `add` uses the project's ID. It's
an error to give a repository the home already has another name, or to add
another repository under a name the home already uses.

`<source>` is an HTTP(S) or SSH clone URL, a GitHub repository as
`OWNER/REPO`, or a local path. A local path is absolute, or starts with `./`
or `../` and is relative to where you run `add`, so it never reads as
`OWNER/REPO`. The config stores a relative path from the home root, such as
`./vendor/lib` or `../shared/lib`.

`OWNER/REPO` needs the [GitHub CLI](#github-cli). `add` asks each host gh is
logged in to for the repository, starting with the default one, which is
github.com unless `GH_HOST` names another, and uses the first host where your
account there can see it. So repositories on different hosts work the same
way, each with the account gh uses there:

```sh
npx ultrahome add example/payments
```

The config stores the clone URL from that host, such as
`https://github.example.com/example/payments.git`, in the protocol gh clones
with there (`gh config get git_protocol -h <host>`). The URL names the host,
so later clones, fetches, and pulls go to the same place, and teammates
without gh can clone it too. To choose the host yourself, write
`HOST/OWNER/REPO`, such as `github.example.com/example/payments`.

If the clone fails, the project stays in the config. Run `add` again, or
`setup`, to retry.

## remove

```sh
npx ultrahome remove <path>
npx ultrahome rm <path>
```

Takes `<path>`, a project, a space's link to one, or a space, out of
`.ultrahome.json`. Paths are relative to where you run it, like `add`.

For a link in a space, `remove` deletes the link and keeps the checkout at the
home root. When no other space links to it, it tells you how to remove that
project too.

For a project at the home root, `remove` takes it out of the config but keeps
its checkout, because Ultrahome never deletes checkouts. The checkout stays
ignored by the home until you delete it, and `remove`, `setup`, and `validate`
tell you how. `remove` refuses a project that spaces still link to, so remove
those links first.

A space keeps its place in the config after you remove its last link. To
remove the space itself, name it, with or without a trailing slash, from
outside it:

```sh
npx ultrahome remove checkout
```

That takes the space and its subspaces out of the config, deletes their
links, and removes Ultrahome's entries from their Claude Code settings and
their parent spaces'. The checkouts stay at the home root, and `remove` names
the ones no space links anymore. It keeps the space's own files, such as its
`AGENTS.md` and `CLAUDE.md`, and says how to delete them, and a directory
with nothing else in it goes with the space. Then commit the change.

## move

```sh
npx ultrahome move <path> <destination>
```

Moves the project at `<path>` into another space. The alias is `mv`. Like
`add`, it takes paths from where you run it, so from inside a space, `move
api ../other/` moves that space's `api` link into `other`.

The destination is a space: one that's in the config or already a directory,
such as `other`, or any space path that ends with a slash, such as
`work/backend/`. `move` creates a space that isn't there yet, with its
parents. A destination can also end with the project's ID, such as
`work/backend/api`. Spaces link projects under their IDs, so `move` can't
rename a project.

Every checkout stays at the home root, so `move` only changes links. For a
link in a space, it moves the link and updates both spaces' Claude Code
settings. For a project at the home root, it links the project in the
destination. Moving a link to the home root, such as with `move team/api .`
from the root, removes the link. `move` moves one project at a time and
doesn't move spaces.

## setup

```sh
npx ultrahome setup
```

Brings the whole home in line with `.ultrahome.json`:

- Clones missing projects and creates the space links.
- Removes the links that the config no longer has. Checkouts it no longer has
  stay where they are, ignored, until you delete them.
- Updates the managed blocks in `.gitignore` and `.ignore`.
- Adds a `CLAUDE.md` link beside each `AGENTS.md`, and writes each space's
  `.claude/settings.json`. See [Working with agents](agents.md).
- Updates the home's `AGENTS.md` if it's still the unedited one that an
  earlier version wrote, such as the 1.0.x one that calls spaces groups.
- Installs the fetch guard, and sets the home's local
  `.claude/settings.local.json` so Claude Code creates worktrees without
  fetching past it. See [Security](security.md).
- Then validates the home.

Run it from the home root after you clone a home, pull changes to its config,
or edit the config by hand. It fails anywhere else, such as in a space or a
project, because changes to one space also affect its parent spaces and the
checkouts that other spaces share.

A checkout already at a project's path is used as is when any of its remotes
points to the project's repository, over HTTPS or SSH. So a fork setup that
keeps the project as `upstream` works. If something else holds a project's
path, `setup` reports it and sets up the rest of the home.

`setup` clones missing projects, but doesn't update existing ones. Run
[`pull`](#pull) for that.

It clones up to six projects at once and shows their progress. Those clones
can't prompt you, so one that needs a password, a key passphrase, or your OK
for a new SSH host fails at first. In a terminal, `setup` then clones it again
on its own, where Git and SSH can ask. If you stop `setup` with Ctrl-C, it
removes partial clones, and the next run clones the rest.

## status

```sh
npx ultrahome status
```

Shows a line for every project, in the same projects that [`pull`](#pull)
works on: its branch, how far it is ahead of or behind its upstream branch,
and how many files are changed, untracked, or in conflict. A project that's
clean and in step with its upstream gets a `✔`, and one that needs attention
gets a `!`, such as one with no upstream branch or a detached `HEAD`.

From the home root or a space, the last line before the summary is the home
repository's own, under the home's folder name, so you also see changes to
the home that you haven't committed, and commits that teammates pushed to it.
After you pull those, run `setup` if they changed `.ultrahome.json`. Inside
a project, or with `--only`, `status` shows only projects.

Ahead and behind count from your last fetch. With `--fetch`, `status`
fetches each project first, and the home from its branch's remote, or
`origin`. It exits with an error only when it can't check a project or the
home, such as a project that isn't cloned yet.

## fetch

```sh
npx ultrahome fetch
```

Fetches every project, in the same projects that [`pull`](#pull) works on,
without changing any branch or file. Each project fetches the remote that
points to its repository, so a fork setup that keeps the project as
`upstream` fetches `upstream`. Like `pull`, it works on several projects at
once, and a fetch that needs to prompt runs again where Git can ask.

## pull

```sh
npx ultrahome pull [--force]
```

Runs `git pull` in every project: from the home root, in all of them, and
from a space, in the projects that the space and its subspaces link to. From
inside a project, it pulls only that project. Your own pull settings, such as
`pull.rebase`, apply.

To work on fewer of those projects, name them with `--only`, by ID,
separated by commas or with `--only` again: `npx ultrahome pull --only
api,web`. `status`, `fetch`, `run`, and `checkout` take it too. For `run`,
put it before the command.

Like `setup`'s clones, it pulls up to six projects at once and shows their
progress, then gives each project a line: how many commits it pulled, or why
it skipped or couldn't pull it, with Git's error below. A pull that needs to
prompt you runs again on its own, where Git and SSH can ask.

`pull` skips a project that isn't on a branch, whose branch has no upstream
branch, or that has uncommitted changes to tracked files. With `--force`, it
pulls projects with uncommitted changes too: Git stashes the changes, pulls,
and applies them again. If they conflict with what it pulled, they stay in
the stash, so nothing is lost.

`pull` doesn't clone missing projects, so run `setup` for those. It exits
with an error when it skipped or couldn't pull any project.

## run

```sh
npx ultrahome run [--jobs <count>] <command...>
```

Runs a command in every project, in the same projects that [`pull`](#pull)
works on, with each project's checkout as the working directory. A single
argument runs in the shell, so it can use pipes and `&&`. Several arguments
run as they are, without a shell:

```sh
npx ultrahome run 'npm ci && npm test'
npx ultrahome run -- git log -1 --format='%h %s'
```

It runs in six projects at once, or as many as `--jobs` (`-j`) says, and
shows each project's latest line of output while it runs. Each project then
gets a line, with its output below. The command can read the project's ID
from `ULTRAHOME_PROJECT`. It gets no input, so it can't prompt. `run` exits
with an error when the command fails in any project.

## checkout

```sh
npx ultrahome checkout [branch] [--force] [--fetch]
```

Switches every project to its default branch, or to a branch you name, in the
same projects that [`pull`](#pull) works on. A project's default branch is its
`defaultBranch` in `.ultrahome.json`, or else the branch that its remote's `HEAD` points to,
such as `origin/main`. It uses the remote that points to the project's
repository, so a fork setup that keeps the project as `upstream` switches to
`upstream`'s default branch. When there's no local branch of that name yet,
`checkout` creates one that tracks the remote's.

With `[branch]`, each project switches to that branch, such as one for a
feature that spans the space's projects:

```sh
npx ultrahome checkout feature/gift-cards
```

A project that has the branch locally switches to it, and one whose remote
has it gets a local branch that tracks the remote's. Any other project gets
it as a new branch, starting at the commit it's on and tracking nothing, so
run `npx ultrahome checkout` first to start every new branch from its
project's default branch.

`checkout` doesn't fetch unless you add `--fetch`, which finds a branch
that's new on the remote. Without it, a branch that a teammate pushed since
your last fetch starts as a new branch instead.

It works on several projects at once and gives each a line, like
[`pull`](#pull). It skips a project that has uncommitted changes to tracked
files. With `--force`, it switches those projects too: Git carries the changes
over to the branch, and refuses to switch a project when that would overwrite
them.

## default-branch

```sh
npx ultrahome default-branch [branch]
```

Sets the `defaultBranch` of the project you run it in, from anywhere inside
its checkout or through a space's link to it. Without `[branch]`, it uses the
branch the project is on. The first clone of the project checks out its
default branch, and [`checkout`](#checkout) switches to it.

Because teammates' clones check out the default branch, it has to be on the
remote that points to the project's repository. `default-branch` refuses a
branch that the remote doesn't have, such as a new branch you haven't pushed
yet. It reads the remote's branches from your last fetch.

## set-default-branches

```sh
npx ultrahome set-default-branches [branch]
```

Runs [`default-branch`](#default-branch) for every project in the home: it
sets each project's `defaultBranch` to the branch it's on, or to `[branch]`
for all of them. It runs only from the home root, because it changes every
project, whichever spaces link to it.

It sets the projects it can in one change to `.ultrahome.json`, and gives
each project a line: the branch it set, or why it couldn't, such as a project
that isn't cloned yet or whose remote doesn't have the branch.

## validate

```sh
npx ultrahome validate
```

Checks the home against its config without changing anything: missing or
stale checkouts, links, ignore rules, agent files, and the fetch guard. Each
issue says how to fix it, usually by running `setup`. It also checks that each
space's Claude Code settings let sessions there edit the space's projects.

From a space directory, it checks only that space, its subspaces, and the
checkouts they link to. A directory the config doesn't declare yet counts as
an empty space.

## help

```sh
npx ultrahome help [command]
npx ultrahome <command> --help
npx ultrahome --version
```

`help` shows the commands, or the arguments of one command, as does `--help`
(`-h`). `--version` (`-v`) prints the version of Ultrahome that runs.

## worktree

```sh
npx ultrahome worktree add <name>
npx ultrahome worktree list
npx ultrahome worktree remove <name>
npx ultrahome worktree prune
```

`worktree add` creates a worktree of the space you run it in, or of the
whole home from its root, at `<home>.worktrees/<name>`, and prints its path:
a Git worktree of each project the space links, on the branch
`worktree-<name>`, and copies of the space's own files. `worktree list`
shows the home's worktrees. `worktree remove` (alias `rm`) deletes one,
with the branches that have nothing new, unless something in it is
uncommitted or edited. `worktree prune` removes every worktree that has
nothing in it yet, with no uncommitted changes, new commits, or edited
files, and says why it kept the others. Claude Code runs the same steps
through the hooks that `setup` adds. See
[Parallel sessions](agents.md#parallel-sessions).

## herdr

```sh
npx ultrahome herdr install [--app] [--tui]
npx ultrahome herdr uninstall [--app] [--tui]
```

`herdr install` installs Ultrahome's mod for the Herdr app and its plugin
for herdr, the terminal app, for each one that's on this machine. They name
herdr's spaces after where they are in a home, and add Ultrahome's commands
to each space's menu. `--app` or `--tui` installs just one, and fails if it
isn't there. `herdr uninstall` removes them. It runs anywhere, not just in a
home. See [herdr](herdr.md).

## completion

```sh
npx ultrahome completion <bash|zsh|fish>
```

Prints a script that completes Ultrahome's commands and options in your
shell. Paths complete as files, which covers projects and spaces.

Shells complete a command by its name, so define `ultrahome` as a function
that runs `npx ultrahome`, and save the script once rather than running npx
each time a shell starts. For zsh, after `compinit` in `~/.zshrc`:

```sh
npx ultrahome completion zsh > ~/.ultrahome-completion.zsh
```

```sh
# ~/.zshrc
ultrahome() { npx ultrahome "$@"; }
source ~/.ultrahome-completion.zsh
```

Bash works the same way with `completion bash` and `~/.bashrc`. For fish,
save the script as `~/.config/fish/completions/ultrahome.fish`, and define
the function with `function ultrahome; npx ultrahome $argv; end`.

## GitHub CLI

Install the [GitHub CLI](https://cli.github.com) (`gh`) and log in with
`gh auth login` to each GitHub host you use. With gh installed, Ultrahome:

- Adds projects by `OWNER/REPO`, from the first host that has them. See
  [add](#add).
- Signs in to HTTPS remotes with gh's account for their host when it clones,
  fetches, or pulls: in `add`, `setup`, `fetch`, `pull`, and in `status` and
  `checkout` with `--fetch`. Like `gh repo clone`, it gives Git gh's token in
  place of any other credential helper, for each host gh is logged in to.
  Other hosts, and SSH remotes, work as before.

Ultrahome asks gh which hosts it's logged in to once per command, and only
when the command reaches a remote. To have your own `git` commands in a
checkout use gh's login too, run `gh auth setup-git`.

## JSON output

`status`, `pull`, and `validate` take `--json`, for agents and scripts. They
then print only JSON, without progress, and exit as they would otherwise.

`status` and `pull` print `{ "ok": ..., "projects": [...] }`, with the
projects in the config's order. Each has its `id`, a `status` (`done`,
`warning`, `skipped`, or `failed`), the `message` its line would show, and
any `details`, such as Git's error. `status` adds `branch`, `commit`,
`upstream`, `ahead`, `behind`, `changed`, `untracked`, and `conflicts`, with
`null` for what doesn't apply, such as the branch of a detached `HEAD`.
`pull` adds `commits`, how many it pulled. `ok` is false when a project was
skipped or failed.

`status` also prints `home`, with the same fields as a project but no `id`,
whenever its text shows the home's line: `{ "ok": ..., "home": {...},
"projects": [...] }`. `ok` is false when it couldn't check the home either.

`validate` prints `{ "ok": ..., "issues": [...], "warnings": [...] }`.

A command that can't start, such as one run outside a home, still prints its
error as text, to standard error.

## Updates

Once a day at most, Ultrahome asks the npm registry for its latest version,
in the background, so the check never slows a command down. When a newer
version is out, the next command ends with a line that says so. The request
only names the package, and goes to the registry npm uses.

It doesn't check in CI, when its output isn't a terminal, or when
`ULTRAHOME_NO_UPDATE_CHECK` or `NO_UPDATE_NOTIFIER` is set. The result is kept
in `~/.cache/ultrahome`, or under `$XDG_CACHE_HOME` when that's set.
