import { stripVTControlCharacters } from 'node:util';
import { eachProject } from './projects.mjs';
import { done, failed } from './report.mjs';

// What `run` starts for `command`: a single argument through the shell, so
// it can use pipes and &&, and several arguments as they are.
function invocation(command) {
  return command.length === 1
    ? ['/bin/sh', ['-c', command[0]]]
    : [command[0], command.slice(1)];
}

// The command as the summary names it.
function label(command) {
  const text = command.join(' ');
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

// Runs `command` in the checkout of `item`, and resolves to its result with
// its output. Its latest line of output shows as its progress.
function runIn({ id, checkout }, command, start, update) {
  return new Promise((resolve) => {
    const [file, args] = invocation(command);
    let child;
    try {
      child = start(file, args, {
        cwd: checkout,
        env: { ...process.env, ULTRAHOME_PROJECT: id },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve(failed(`couldn't run ${file}`, error.message));
      return;
    }
    let output = '';
    let failure;
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        output += chunk;
        const last = chunk.split(/[\r\n]/).findLast((line) => line.trim());
        if (last) update({ phase: stripVTControlCharacters(last).trim() });
      });
    }
    child.on('error', (error) => (failure = error.message));
    child.on('close', (code, signal) => {
      const shown = stripVTControlCharacters(output);
      if (failure !== undefined)
        resolve(failed(`couldn't run ${file}`, failure));
      else if (code === 0) resolve({ ...done('done'), output: shown });
      else
        resolve({
          ...failed(
            signal ? `stopped by ${signal}` : `exited with code ${code}`,
          ),
          output: shown,
        });
    });
  });
}

// Runs `command`, a list of arguments, in every project that a command that
// runs in `here` works on, `jobs` at once, and shows each one's output under
// its line.
export function run(root, here, command, { jobs, only } = {}) {
  return eachProject(root, here, {
    only,
    verb: 'Running',
    idle: 'Starting',
    past: `Ran ${label(command)} in`,
    jobs,
    stopped: `Stopped running ${label(command)}.`,
    task(item, background, start, update) {
      return runIn(item, command, start, update);
    },
  });
}
