import * as fs from 'node:fs';
import path from 'node:path';
import {
  LOCAL_SETTINGS,
  syncWorktreeBase,
  syncWorktreeHooks,
} from './agents.mjs';
import { CONFIG } from './config.mjs';
import { atomic, pathInHome, stat } from './filesystem.mjs';
import { git } from './git.mjs';
import { syncGuard } from './guard.mjs';
import { checkedIgnore, searchIgnore } from './ignore.mjs';
import {
  HOME_INSTRUCTIONS,
  syncInstructions,
  updateHomeInstructions,
} from './instructions.mjs';
import { note, report } from './report.mjs';
import { readState, withLock } from './state.mjs';

const emptyConfig =
  JSON.stringify({ version: 1, projects: {}, spaces: {} }, null, 2) + '\n';

export function init(directory) {
  fs.mkdirSync(directory, { recursive: true });
  const root = fs.realpathSync(directory);

  return withLock(root, () => {
    const config = pathInHome(root, CONFIG);
    const agents = pathInHome(root, 'AGENTS.md');
    const ignore = pathInHome(root, '.gitignore');
    const search = pathInHome(root, '.ignore');
    for (const file of [config, agents, ignore, search]) {
      const info = stat(file);
      if (info && !info.isFile())
        throw new Error(`Expected a regular file at ${file}`);
    }
    // Git names the first branch master unless init.defaultBranch says
    // otherwise. A home starts on main unless the user chose a name.
    if (!stat(path.join(root, '.git'))) {
      const chosen = git(
        root,
        ['config', '--get', 'init.defaultBranch'],
        false,
      ).stdout.trim();
      const branch = chosen ? [] : ['--initial-branch=main'];
      git(root, ['init', '--quiet', ...branch]);
    }
    const topLevel = git(root, [
      'rev-parse',
      '--show-toplevel',
    ]).stdout.trimEnd();
    if (fs.realpathSync(topLevel) !== root)
      throw new Error(`Expected a Git repository at ${root}`);

    // Running it again in a home keeps its config and its ignore files.
    if (!stat(config) || !stat(ignore))
      atomic(ignore, checkedIgnore(root, [LOCAL_SETTINGS]));
    if (!stat(config) || !stat(search)) atomic(search, searchIgnore(root));
    if (!stat(agents))
      fs.writeFileSync(agents, HOME_INSTRUCTIONS, { flag: 'wx' });
    else if (updateHomeInstructions(root)) note('Updated AGENTS.md');
    syncInstructions(root, ['.']);
    if (!stat(config)) atomic(config, emptyConfig);
    syncGuard(root, readState(root));
    syncWorktreeBase(root);
    syncWorktreeHooks(root);
    return report(
      [],
      `Initialized a home at ${root}. Add projects with npx ultrahome add <source> [path].`,
    );
  });
}
