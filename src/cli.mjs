#!/usr/bin/env node
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Command, InvalidArgumentError } from 'commander';
import { add } from './add.mjs';
import { checkout } from './checkout.mjs';
import { completionScript } from './completion.mjs';
import { fetch } from './fetch.mjs';
import {
  installApp,
  installTui,
  uninstallApp,
  uninstallTui,
} from './herdr.mjs';
import { setDefaultBranch, setDefaultBranches } from './default-branch.mjs';
import { init } from './init.mjs';
import { move } from './move.mjs';
import { remove } from './remove.mjs';
import { run } from './run.mjs';
import { findHome } from './preflight.mjs';
import { pull } from './pull.mjs';
import {
  done,
  fail,
  marked,
  nameWidth,
  note,
  report,
  row,
  warn,
} from './report.mjs';
import { setup } from './setup.mjs';
import { status } from './status.mjs';
import { checkForUpdate, shouldCheck, updateNotice } from './update.mjs';
import { validate } from './validate.mjs';
import {
  createWorktree,
  listWorktrees,
  pruneWorktrees,
  removalMessages,
  removeWorktree,
  worktreeHook,
} from './worktrees.mjs';

// Turns a project path given from the current directory into one from the
// home root. It resolves `.`, `..`, and absolute paths, so `./team/api`
// works, and a path outside the home stays invalid.
function fromRoot({ root, cwd }, projectPath) {
  const relative = path.relative(root, path.resolve(cwd, projectPath));
  return relative.split(path.sep).join('/') || '.';
}

// The --only option of the commands that work on each project, which takes
// IDs separated by commas, as often as it's given.
const ONLY = [
  '--only <ids>',
  'Only these projects, by ID, separated by commas (e.g. api,web)',
  (value, previous = []) => [
    ...previous,
    ...value
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  ],
];

const { version } = JSON.parse(
  readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
);
const program = new Command('ultrahome')
  .description('Organize Git projects and spaces in a shared home repository.')
  .version(version, '-v, --version')
  .helpCommand('help [command]', 'Show help for the CLI or a command')
  .showHelpAfterError()
  // So that run passes options after its command on to that command.
  .enablePositionalOptions();

program
  .command('init')
  .description('Create a home')
  .argument('[dir]', 'Directory for the home', '.')
  .action(async (directory) => {
    process.exitCode = await init(path.resolve(directory));
  });

program
  .command('add')
  .description(
    'Add a project: clone it once at the home root, and link it at [path] when that is in a space',
  )
  .argument(
    '<source>',
    'Git clone URL (HTTP(S) or SSH), a GitHub repository as OWNER/REPO or HOST/OWNER/REPO (needs gh), or a local path: absolute, or relative to the current directory starting with ./ or ../',
  )
  .argument(
    '[path]',
    'Where the project goes, relative to the current directory: an ID (e.g. api), a space and ID (e.g. team/api), or a space with a trailing slash (e.g. team/). Without an ID, the project takes the name git clone would use, and without a path, it goes in the current directory',
  )
  .action(async (source, projectPath) => {
    const home = findHome();
    // A trailing slash marks a space, without a project ID.
    const target =
      projectPath === undefined
        ? undefined
        : fromRoot(home, projectPath) + (projectPath.endsWith('/') ? '/' : '');
    process.exitCode = await add(home.root, source, target, home.cwd);
  });

program
  .command('remove')
  .alias('rm')
  .description(
    'Remove a space link, a project (its checkout stays until you delete it), or a space with its links',
  )
  .argument(
    '<path>',
    'Path of a project or space relative to the current directory (e.g. team/api or team)',
  )
  .action(async (projectPath) => {
    const home = findHome();
    process.exitCode = await remove(
      home.root,
      fromRoot(home, projectPath),
      home.here,
    );
  });

program
  .command('move')
  .alias('mv')
  .description(
    'Move a project into another space, which it creates if needed (its checkout stays at the home root)',
  )
  .argument(
    '<path>',
    'Project path relative to the current directory (e.g. team/api)',
  )
  .argument(
    '<destination>',
    'Where it goes, relative to the current directory: a space (e.g. other or other/), a new space with a trailing slash (e.g. new/), or a space and the project ID (e.g. new/api)',
  )
  .action(async (projectPath, destination) => {
    const home = findHome();
    // A trailing slash marks a space, as it does for add.
    const to =
      fromRoot(home, destination) + (destination.endsWith('/') ? '/' : '');
    process.exitCode = await move(home.root, fromRoot(home, projectPath), to);
  });

program
  .command('setup')
  .description(
    'Clone projects, reconcile links, and validate the home (run it from the home root)',
  )
  .action(async () => {
    const { root, here } = findHome();
    // Setup works on the whole home, so a run from a space or a project
    // would change more than the directory it runs in.
    if (here !== '.')
      throw new Error(
        `Run npx ultrahome setup from the home root, ${root}. It sets up the whole home.`,
      );
    process.exitCode = await setup(root);
  });

program
  .command('status')
  .description(
    'Show the branch and changes of the home and of every project in the current space (the whole home from its root), or of the current project',
  )
  .option('--fetch', 'Fetch each project first')
  .option('--json', 'Print the results as JSON')
  .option(...ONLY)
  .action(async (options) => {
    const { root, here } = findHome();
    process.exitCode = await status(root, here, options);
  });

program
  .command('fetch')
  .description(
    'Fetch every project in the current space (the whole home from its root), or the current project, without changing its branch',
  )
  .option(...ONLY)
  .action(async (options) => {
    const { root, here } = findHome();
    process.exitCode = await fetch(root, here, options);
  });

program
  .command('pull')
  .description(
    'Pull every project in the current space (the whole home from its root), or the current project',
  )
  .option(
    '-f, --force',
    'Pull projects with uncommitted changes too: Git stashes the changes and applies them again',
  )
  .option('--json', 'Print the results as JSON')
  .option(...ONLY)
  .action(async (options) => {
    const { root, here } = findHome();
    process.exitCode = await pull(root, here, options);
  });

program
  .command('run')
  .description(
    'Run a command in every project in the current space (the whole home from its root), or in the current project, several at once',
  )
  .argument(
    '<command...>',
    "Command to run in each project's checkout. One argument runs in the shell (e.g. 'npm ci && npm test'), several run as they are (e.g. -- git log -1)",
  )
  .option(
    '-j, --jobs <count>',
    'How many projects run it at once (default: 6)',
    (value) => {
      const jobs = Number(value);
      if (!Number.isInteger(jobs) || jobs < 1)
        throw new InvalidArgumentError('Give a whole number of 1 or more.');
      return jobs;
    },
  )
  .option(...ONLY)
  .passThroughOptions()
  .action(async (command, options) => {
    const { root, here } = findHome();
    process.exitCode = await run(root, here, command, options);
  });

program
  .command('checkout')
  .description(
    'Switch every project in the current space (the whole home from its root), or the current project, to its default branch or to a branch you name',
  )
  .argument(
    '[branch]',
    "Branch to switch to, created at a project's HEAD where it doesn't exist (default: each project's default branch)",
  )
  .option(
    '-f, --force',
    'Switch projects with uncommitted changes too: Git carries the changes over, and refuses to overwrite them',
  )
  .option(
    '--fetch',
    'Fetch each project first, to find branches that are new on the remote',
  )
  .option(...ONLY)
  .action(async (branch, options) => {
    const { root, here } = findHome();
    process.exitCode = await checkout(root, here, { ...options, branch });
  });

program
  .command('default-branch')
  .description(
    "Set the current project's default branch in .ultrahome.json (run it from inside the project)",
  )
  .argument('[branch]', 'Branch to set (default: the current branch)')
  .action(async (branch) => {
    const { root, here } = findHome();
    process.exitCode = await setDefaultBranch(root, here, branch);
  });

program
  .command('set-default-branches')
  .description(
    "Set every project's default branch in .ultrahome.json (run it from the home root)",
  )
  .argument(
    '[branch]',
    "Branch to set for every project (default: each project's current branch)",
  )
  .action(async (branch) => {
    const { root, here } = findHome();
    process.exitCode = await setDefaultBranches(root, here, branch);
  });

program
  .command('validate')
  .description(
    'Check the current space (the whole home from its root) and its checkouts',
  )
  .option('--json', 'Print the result as JSON')
  .action((options) => {
    const { root, here } = findHome();
    process.exitCode = validate(root, here, options);
  });

// A newer release that an earlier run found, told after the command's own
// output.
const latest = shouldCheck(version) ? checkForUpdate(version) : undefined;
const worktree = program
  .command('worktree')
  .description(
    'Manage worktrees of a space: a directory shaped like the space, with a Git worktree of each project it links',
  );

worktree
  .command('add')
  .description(
    'Create a worktree of the current space (the whole home from its root), and print its path',
  )
  .argument('<name>', 'Name of the worktree, and of its branch worktree-<name>')
  .action((name) => {
    const { root, here } = findHome();
    const { path: dir, skipped } = createWorktree(root, here, name);
    if (skipped.length)
      note(`Left out ${skipped.join(', ')}, which isn't cloned`);
    process.exitCode = report([], `Worktree ${name} is at ${dir}`);
  });

worktree
  .command('list')
  .description("List the home's worktrees")
  .action(() => {
    const { root } = findHome();
    const worktrees = listWorktrees(root);
    if (!worktrees.length) return note('No worktrees');
    const width = nameWidth(worktrees.map(({ name }) => name));
    for (const { name, path: dir, scope, projects } of worktrees) {
      const from = scope === '.' ? 'the home' : scope;
      const text = `${dir}, of ${from}, with ${projects.length} project${projects.length === 1 ? '' : 's'}`;
      process.stdout.write(row(name, done(text), width));
    }
  });

worktree
  .command('remove')
  .alias('rm')
  .description(
    'Remove a worktree, unless something in it is uncommitted, with its unchanged branches',
  )
  .argument('<name>', 'Name of the worktree')
  .action((name) => {
    const { root } = findHome();
    const messages = removalMessages(name, removeWorktree(root, name));
    if (messages.branches) note(messages.branches);
    process.exitCode = messages.kept
      ? report([messages.kept])
      : report([], `Removed worktree ${name}`);
  });

worktree
  .command('prune')
  .description(
    'Remove every worktree that has nothing in it yet: no uncommitted changes, new commits, or changed files',
  )
  .action(() => {
    const { root } = findHome();
    const results = pruneWorktrees(root);
    if (!results.size) return note('No worktrees');
    const width = nameWidth([...results.keys()]);
    for (const [name, result] of results)
      process.stdout.write(row(name, result, width));
    const removed = [...results.values()].filter(
      ({ status }) => status === 'done',
    ).length;
    const total = `${results.size} worktree${results.size === 1 ? '' : 's'}`;
    const kept = results.size - removed;
    report(
      [],
      removed === results.size
        ? `Removed ${total}`
        : `Removed ${removed} of ${total}, ${kept} kept`,
    );
  });

// Claude Code runs this for its WorktreeCreate and WorktreeRemove hooks,
// which setup adds to the home's local settings.
program.command('worktree-hook', { hidden: true }).action(() => {
  process.exitCode = worktreeHook(JSON.parse(readFileSync(0, 'utf8')));
});

// Prints each step's result with its details below, and returns the exit
// code: 1 when a step failed, or when `required` and a step was skipped.
function printSteps(steps, required) {
  for (const { status, text, details } of steps) {
    console.log(marked(status, text));
    if (details) for (const line of details.split('\n')) note(line);
  }
  return steps.some(
    ({ status }) => status === 'failed' || (required && status === 'skipped'),
  )
    ? 1
    : 0;
}

const herdr = program
  .command('herdr')
  .description(
    'Set up Ultrahome in the Herdr app and in herdr, the terminal app',
  );

herdr
  .command('install')
  .description(
    "Install Ultrahome's mod for the Herdr app and its plugin for herdr, for each one that's installed",
  )
  .option('--app', 'Only the Herdr app')
  .option('--tui', 'Only herdr, the terminal app')
  .action(({ app, tui }) => {
    const both = !app && !tui;
    const steps = [
      ...(both || app ? [installApp()] : []),
      ...(both || tui ? [installTui()] : []),
    ];
    process.exitCode = printSteps(steps, !both);
    if (both && steps.every(({ status }) => status === 'skipped'))
      process.exitCode = report(['Neither the Herdr app nor herdr is here']);
  });

herdr
  .command('uninstall')
  .description('Remove what herdr install added')
  .option('--app', 'Only the Herdr app')
  .option('--tui', 'Only herdr, the terminal app')
  .action(({ app, tui }) => {
    const both = !app && !tui;
    const steps = [
      ...(both || app ? [uninstallApp()] : []),
      ...(both || tui ? [uninstallTui()] : []),
    ];
    process.exitCode = printSteps(steps, false);
    if (steps.some(({ status }) => status === 'done'))
      note('Spaces keep the names Ultrahome gave them until you rename them');
  });

program
  .command('completion')
  .description('Print a completion script for bash, zsh, or fish')
  .argument('<shell>', 'bash, zsh, or fish')
  .action((shell) => {
    process.stdout.write(completionScript(program, shell));
  });

try {
  if (process.argv.length === 2) program.outputHelp();
  else await program.parseAsync();
} catch (error) {
  // Some errors, such as add's from gh, carry details for lines of their own.
  fail(error.message, error.details);
  // Set for a command that a signal stopped.
  process.exitCode = error.exitCode ?? 1;
}
if (latest) warn(updateNotice(latest, version));
