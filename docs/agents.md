# Working with agents

`setup` prepares each home so agents such as Claude Code and Codex load its
instructions, can edit its projects, and can search them. How agents do this
can change between versions. This page was last checked with Claude Code
2.1.330 and Codex 0.171.0.

## Instructions

Put instructions for the whole home in its root `AGENTS.md`, and for each
space in the space's own `AGENTS.md`. Agents such as Codex and Claude Code
read the `AGENTS.md` in the directory they start in and in the directories
above it.

To give Claude Code instructions of its own, replace a link with a file that
includes the line `@AGENTS.md`. Claude Code also reads `.claude/CLAUDE.md`,
and `setup` adds no link beside an `AGENTS.md` that has one. It resolves
imports from the file that holds them, so `.claude/CLAUDE.md` needs the line
`@../AGENTS.md`. `validate` warns about a `CLAUDE.md` that neither links to
nor imports its `AGENTS.md`.

## Editing projects from a space

A space's projects are links to checkouts at the home root. Agents let a
session edit files only inside the directory it starts in, and they check the
real path of each file. So without more access, a session started in a space
can read its projects but not edit them.

For Claude Code, `setup` writes a `.claude/settings.json` in each space that
lists the checkouts its links point to as `permissions.additionalDirectories`.
Both Claude Code's file tools and its sandbox then allow edits there, once
you've trusted the home. Ultrahome manages only the entries that point to
checkouts in the home and leaves the rest of the file alone.

The entries are relative to the space, so they work for every teammate, and
the home decides whether to commit these files. Commit them to share them
along with the space's other settings, or add them to `.gitignore` so each
teammate's `setup` writes their own. If the home starts committing them after
you've run `setup`, Git won't pull over your copies: delete them, then pull.
`validate` checks that each space's settings still give access to every
checkout the space links to. An entry you add yourself counts too, such as
one for the whole home, and then `setup` adds nothing for those checkouts.

Ultrahome has no file it can commit to give Codex the same access, so start
Codex in a space with the home as an extra writable directory:

```sh
codex --add-dir "$(git rev-parse --show-toplevel)"
```

## Parallel sessions

Each project has one checkout, and every space that links the project shares
it. So two sessions that change the same project, from one space or from
several, edit the same files on the same branch.

To work in parallel, give each session a worktree: start it with
`claude --worktree <name>` (`-w`) from a space. `setup` adds hooks to the
home's local Claude Code settings so that Ultrahome creates the worktree,
for subagents with `isolation: "worktree"` too. A worktree of a space is a
directory beside the home, at `<home>.worktrees/<name>`, shaped like the
space:

- A Git worktree of each project the space and its subspaces link, on the
  branch `worktree-<name>`, started from the project's current commit.
- Copies of the space's own files, such as its `AGENTS.md`, `CLAUDE.md`, and
  Claude Code settings, so the session gets the space's instructions.

From the home root, a worktree has every project, linked into the spaces.
For other agents, `npx ultrahome worktree add <name>` creates the same
worktree from a space and prints its path.

When Claude Code removes a worktree, or you run `npx ultrahome worktree
remove <name>`, Ultrahome deletes each project's worktree, and its branch
if nothing new was committed on it. It keeps the whole worktree while a
project in it has uncommitted changes, or the copies of the space's files
were edited or added to, and says what's left. Branches with new commits
stay, so push or merge them as usual. Claude Code doesn't remove a
subagent's worktree, or a worktree from `claude -p`. `worktree prune`
removes the ones with nothing in them, and `worktree list` shows what's
left.

A `WorktreeCreate` hook of your own in the home's
`.claude/settings.local.json` replaces Ultrahome's, and `setup` leaves it
alone. Ultrahome's hook runs `npx --yes ultrahome@latest worktree-hook`, so
a global install that's out of date can't get in its way.

## Searching the workspace

Checkouts and links are ignored files in the home, and ripgrep, fd, and agent
search tools built on them skip ignored files. So `setup` keeps a `.ignore`
file at the home root that lets them search the projects again. Git doesn't
read it. Commit it with the home.

From the home root, a search covers every project once. In a space, the
projects are symbolic links, which ripgrep follows only with `--follow` or
when you name the project's path. The `AGENTS.md` that `init` writes tells
agents this.

## Reading the workspace's state

An agent can run `npx ultrahome status --json` to see each project's branch,
how far it is from its upstream branch, and its uncommitted changes, and the
same for the home, without parsing lines meant for people. `pull --json` and `validate --json` work the
same way. See [JSON output](commands.md#json-output).
