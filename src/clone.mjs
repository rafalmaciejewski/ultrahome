import * as fs from 'node:fs';
import path from 'node:path';
import { META } from './config.mjs';
import { temporary } from './filesystem.mjs';
import { ghCredentials } from './gh.mjs';
import { git, TRANSPORTS } from './git.mjs';
import { done, failed } from './report.mjs';
import { gitOutput, runTasks } from './tasks.mjs';

function cloneArgs(spec, checkout, ...options) {
  const branch = spec.defaultBranch ? ['--branch', spec.defaultBranch] : [];
  return [
    ...TRANSPORTS,
    ...ghCredentials(),
    'clone',
    ...options,
    ...branch,
    '--',
    spec.remote,
    checkout,
  ];
}

// Clones in the foreground, where Git and SSH can prompt on the terminal.
function cloneInForeground(root, entry, spec) {
  temporary(path.join(root, META), '.staging-', (dir) => {
    const checkout = path.join(dir, 'checkout');
    try {
      git(root, cloneArgs(spec, checkout));
    } catch (error) {
      const output = gitOutput();
      output.write(error.message);
      throw new Error(output.message() || error.message);
    }
    fs.renameSync(checkout, path.join(root, entry));
  });
}

// Clones each [entry, spec] of `projects`, several at once, and calls
// `cloned(entry, spec)` as each one lands. It prints the result of each,
// unless `rows` is off. Returns each project's result by entry.
export function cloneProjects(root, projects, cloned, { rows = true } = {}) {
  const land = (entry, spec) => {
    cloned(entry, spec);
    return done('cloned');
  };
  return runTasks(
    projects.map(([id, spec]) => ({ id, spec })),
    {
      verb: 'Cloning',
      idle: 'Connecting',
      rows,
      stopped: 'Stopped cloning. Run npx ultrahome setup to clone the rest.',
      async task({ id, spec }, background) {
        const dir = fs.mkdtempSync(path.join(root, META, '.staging-'));
        try {
          const checkout = path.join(dir, 'checkout');
          const args = cloneArgs(spec, checkout, '--progress');
          const result = await background(root, args);
          if (!result.ok)
            return failed("couldn't clone", result.message || 'Git failed');
          fs.renameSync(checkout, path.join(root, id));
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
        return land(id, spec);
      },
      retry({ id, spec }) {
        try {
          cloneInForeground(root, id, spec);
        } catch (error) {
          return failed("couldn't clone", error.message);
        }
        return land(id, spec);
      },
    },
  );
}
