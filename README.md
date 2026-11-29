# <picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/rafalmaciejewski/ultrahome/main/docs/logo-dark.png"><img src="https://raw.githubusercontent.com/rafalmaciejewski/ultrahome/main/docs/logo.png" alt="Ultrahome" width="380"></picture>

**The Home Repo pattern for multi-repo AI workspaces.**

Keep all your projects and shared agent setup in one home repo. Give each area
of work its own place for your agent sessions.

## Why Ultrahome?

The [Home Repo pattern](https://www.aihero.dev/the-home-repo-pattern) gives your
agent one place to find shared instructions, skills, and links to your projects.
But as the home grows, its project index gets longer and sessions for unrelated
work pile up in the same workspace.

Ultrahome solves this with **spaces**: folders that bring related projects
together with their own instructions and skills.

- **Keep agent context focused.** Start your agent in a space and it loads only
  the projects, instructions, and skills that matter for that work.
- **Organize sessions by area of work.** Run checkout sessions from
  `checkout/` and fulfillment sessions from `fulfillment/`. Use the home root
  for work that spans everything.
- **Clone once, use everywhere.** A project shared by several spaces is cloned
  once and linked into each of them. Unlike a submodule, it's a plain checkout
  on your own branch, never pinned to a commit.
- **Onboard in one command.** Teammates clone the home and run
  `npx ultrahome setup` to get the same workspace.

## Example

Checkout needs the storefront and payments. Fulfillment needs payments and
shipping. Each project is cloned once and linked into every space that uses it.

```text
team-home/
├── storefront/             # Git checkout
├── payments/               # Git checkout
├── shipping/               # Git checkout
├── checkout/
│   ├── AGENTS.md
│   ├── storefront -> ../storefront
│   └── payments -> ../payments
└── fulfillment/
    ├── AGENTS.md
    ├── payments -> ../payments
    └── shipping -> ../shipping
```

Where you start your agent decides what it sees:

| Start in     | Use it for                               |
| ------------ | ---------------------------------------- |
| `checkout/`  | A feature across storefront and payments |
| `payments/`  | Work in that one project                 |
| `team-home/` | Work across the whole workspace          |

Spaces can nest, and each can have its own skills and instructions.

## Getting started

You need macOS or Linux, Git, and Node.js 22.20 or later.

Run Ultrahome with `npx`, as below, rather than installing it globally: `npx
ultrahome` runs a global install even when it's out of date. Ultrahome tells
you when a newer version is out.

### Join an existing home

Clone the home repo, then run from its root:

```sh
npx ultrahome setup
```

This clones every project and creates the space links. `setup` always works on
the whole home, so it runs only from the root.

### Create a new home

```sh
npx ultrahome init team-home
cd team-home
```

Then add your projects. Each is cloned once, at the home root, and named
after its repository, like a `git clone`:

```sh
npx ultrahome add git@github.com:example/payments.git
npx ultrahome add git@github.com:example/shipping.git
```

Any directory in the home is a space. Create one, and add projects from
inside it to link them there:

```sh
mkdir checkout && cd checkout
npx ultrahome add git@github.com:example/storefront.git
npx ultrahome add git@github.com:example/payments.git
```

This clones `storefront` at the home root and links it into `checkout`.
Adding a repository the home already has, such as `payments`, only adds the
link.

You can also add projects to a space from the home root. A path that ends
with a slash names the space, and the project is named after its repository
as above. To choose the project's ID, put it after the slash:

```sh
npx ultrahome add git@github.com:example/storefront.git checkout/
npx ultrahome add git@github.com:example/payments.git checkout/payments
```

Paths are relative to where you run `add`, so from inside `checkout/`, the
same project is `./` or `payments`.

Give each space an `AGENTS.md` that tells agents what the space is for and how
its projects fit together.

To take a link out of a space, or a project out of the home, run `remove`
with its path. Like `add`, it takes paths from where you run it, so from the
home root:

```sh
npx ultrahome remove checkout/storefront
npx ultrahome remove storefront
```

Ultrahome never deletes a checkout. After you remove a project, it tells you
how to delete the folder once you've saved anything you need from it.

To move a project into another space, run `move` (or `mv`). It creates the
space if it isn't there yet:

```sh
npx ultrahome move checkout/storefront web/shop/
```

Commit the home and push it. Its `.gitignore` keeps checkouts, links, and
local settings and state out of Git, so teammates get the same workspace
with `npx ultrahome setup`. You decide whether to commit the Claude Code
settings that `setup` writes for each space. See [What to commit](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/config.md#what-to-commit).

### Let an agent set it up

Install the [`ultrahome-init` skill](https://github.com/rafalmaciejewski/ultrahome/blob/main/skills/ultrahome-init/SKILL.md):

```sh
npx skills@latest add rafalmaciejewski/ultrahome --skill ultrahome-init -g
```

Then run `ultrahome-init` in your agent and list the repos you want. It can
suggest spaces based on how the repos relate. Once you confirm the layout, it
writes the config and `AGENTS.md` files and runs setup.

## Commands

Run each with `npx ultrahome <command>` inside the home. `setup` and
`set-default-branches` run only from the home root. `status`, `fetch`,
`pull`, `run`, `checkout`, and `validate` work on the whole home from the
root, or on one space from that space's directory. All but `validate` also
take `--only <ids>` to work on some of those projects, such as
`--only api,web`.

| Command                             | What it does                                                           |
| ----------------------------------- | ---------------------------------------------------------------------- |
| `init [dir]`                        | Create a home                                                          |
| `add <source> [path]`               | Add a project, such as `payments`, `checkout/`, or `checkout/payments` |
| `remove <path>`                     | Remove a space link, or a project from the home (alias `rm`)           |
| `move <path> <destination>`         | Move a project into another space, creating it if needed (alias `mv`)  |
| `setup`                             | Clone projects, create links and agent files, and validate             |
| `status [--fetch] [--json]`         | Show each project's branch and changes, in the home or current space   |
| `fetch`                             | Fetch those projects without changing their branches                   |
| `pull [--force] [--json]`           | Pull every project in the home or the current space                    |
| `run <command...>`                  | Run a command in each of those projects, several at once               |
| `checkout [--force] [--fetch]`      | Switch those projects to their default branches                        |
| `default-branch [branch]`           | Set the current project's default branch                               |
| `set-default-branches [branch]`     | Set every project's default branch, from the home root                 |
| `validate [--json]`                 | Check the home without changing anything                               |
| `worktree add\|list\|remove\|prune` | Manage worktrees of a space, which `claude --worktree` also creates    |
| `herdr install\|uninstall`          | Name herdr's spaces after the home's, and add Ultrahome to their menu  |
| `completion <shell>`                | Print a completion script for bash, zsh, or fish                       |
| `help [command]`                    | Show help for the CLI or a command                                     |

See [Commands](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/commands.md)
for details, and the [config reference](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/config.md)
for the `.ultrahome.json` format.

## Agents

Start your agent in a space, a project, or the home root.

- **Claude Code** reads each space's instructions and can edit its projects
  once you've trusted the home.
- **Codex** needs the home as an extra writable directory to edit a space's
  projects:

  ```sh
  codex --add-dir "$(git rev-parse --show-toplevel)"
  ```

- **Search** from a space with `rg --follow`, because its projects are
  symbolic links.

See [Working with agents](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/agents.md)
for how this works.

## herdr

If you run your agents in [herdr](https://herdr.dev), `npx ultrahome herdr
install` names each herdr space after where it is in the home, such as
`checkout` or `payments`, rather than after the home's repo. It adds
Ultrahome's commands to the space's menu, too. See
[herdr](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/herdr.md).

## Security

Treat a home repo like code that runs on your machine: anyone who can commit
to it decides what teammates clone and what their agents load. Protect its
main branch and review changes to it. See
[Security](https://github.com/rafalmaciejewski/ultrahome/blob/main/docs/security.md)
for how Ultrahome protects your checkouts and how to report a vulnerability.

## License

[MIT](LICENSE)
