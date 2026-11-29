import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { startGit } from './git.mjs';
import { progress } from './progress.mjs';
import { failed, nameWidth, row } from './report.mjs';

// How many projects Git works on at once. Clones and pulls mostly wait on
// the network, and a few at a time stay well under the connection limits of
// Git hosts.
const CONCURRENCY = 6;

// Git in the background can't ask for anything: a detached process has no
// terminal to prompt on, and these turn off Git's and SSH's prompt programs.
// Git's messages stay in English so that its progress can be read, and a
// merge commit takes Git's message instead of opening an editor.
const BACKGROUND = {
  GIT_TERMINAL_PROMPT: '0',
  GIT_ASKPASS: '',
  SSH_ASKPASS_REQUIRE: 'never',
  LC_ALL: 'C',
  GIT_MERGE_AUTOEDIT: 'no',
};

// What Git and SSH report when they needed to ask for credentials, a
// passphrase, or a new host key's confirmation.
const PROMPTED =
  /could not read (?:Username|Password)|Host key verification failed|Permission denied \(/;

// Where each step of a transfer starts in its overall progress, and its
// share.
const STEPS = {
  'Receiving objects': [0, 0.8],
  'Resolving deltas': [0.8, 0.15],
  'Updating files': [0.95, 0.05],
};

// A progress line from Git, such as "Receiving objects:  42% (420/1000),
// 1.20 MiB | 3.10 MiB/s", as its phase, percentage, and details. Undefined
// for other lines.
function progressOf(text) {
  const line = text.replace(/^remote: /, '');
  if (/^Total \d+/.test(line)) return {};
  const [, phase, rest] = /^([A-Z][a-z]+(?: [a-z]+)*): +(.*)$/.exec(line) ?? [];
  const percent = /^(\d+)%/.exec(rest ?? '')?.[1];
  if (percent === undefined && !/^\d+, done\.$/.test(rest)) return undefined;
  return {
    phase,
    percent: percent && Number(percent),
    detail: /\), ([^,]+)/.exec(rest)?.[1],
  };
}

// Reads Git's output with --progress. It passes each progress update to
// `update`, with how far Git has come as a fraction, and keeps the other
// lines, such as errors, for message().
export function gitOutput(update = () => {}) {
  let partial = '';
  let fraction = 0;
  const lines = [];
  const read = (text) => {
    const progress = progressOf(text);
    if (progress) {
      const [start, share] = STEPS[progress.phase] ?? [];
      if (start !== undefined && progress.percent !== undefined)
        fraction = Math.max(fraction, start + (share * progress.percent) / 100);
      if (progress.phase) update({ ...progress, fraction });
    } else if (text.trim() && !text.startsWith('Cloning into ')) {
      lines.push(text);
    }
  };
  return {
    // Git rewrites a progress line with a carriage return, and ends it with
    // a newline.
    write(chunk) {
      const parts = (partial + chunk).split(/[\r\n]/);
      partial = parts.pop();
      parts.forEach(read);
    },
    message() {
      read(partial);
      partial = '';
      return lines.join('\n').trim();
    },
  };
}

// Runs Git in `cwd` in the background, reporting its progress to `update`.
// Resolves to whether it succeeded, and what else it printed.
function gitInBackground(cwd, args, { env, update, running }) {
  return new Promise((resolve) => {
    let child;
    try {
      child = startGit(cwd, args, {
        env: { ...BACKGROUND, ...env },
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ ok: false, message: error.message });
      return;
    }
    running.add(child);
    const outputs = [gitOutput(update), gitOutput(update)];
    let failure;
    for (const [stream, output] of [
      [child.stdout, outputs[0]],
      [child.stderr, outputs[1]],
    ]) {
      stream.setEncoding('utf8');
      stream.on('data', output.write);
    }
    child.on('error', (error) => (failure = error.message));
    child.on('close', (code) => {
      running.delete(child);
      const printed = outputs.map((output) => output.message());
      resolve({
        ok: code === 0 && failure === undefined,
        message: failure ?? printed.filter(Boolean).join('\n'),
      });
    });
  });
}

// Runs `task(item, background, start)` for each of `items`, `jobs` at once,
// and shows their progress under `verb`, such as "Pulling". Each item has
// an `id`, and shows as its `name`, if it has one, or else as its ID. Each
// task resolves to its result (see report.mjs). Results show as they come,
// except that an item with `last` set shows its result after all the others.
// `background(cwd, args, env)` runs Git where it can't prompt, and
// `start(command, args, options)` starts another process the same way, so a
// signal stops it too.
//
// In a terminal, items whose Git failed because it needed to ask for
// something run again one at a time through `retry(item)`, which can use the
// terminal. With `quiet` set, nothing shows and nothing runs again. A signal stops the work, and the error says so with `stopped`.
// Returns each item's result by ID.
export async function runTasks(
  items,
  { verb, idle, rows = true, quiet, jobs = CONCURRENCY, stopped, task, retry },
) {
  const results = new Map();
  if (!items.length) return results;
  // Git in the background doesn't get the terminal's Ctrl-C, so a signal
  // stops it here, and the command cleans up before it exits. A second
  // signal exits at once.
  const running = new Set();
  let signaled;
  const stop = (signal) => {
    if (signaled) process.exit(128 + constants.signals[signal]);
    signaled = signal;
    for (const child of running) {
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        // It already exited.
      }
    }
  };
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];
  for (const signal of signals) process.on(signal, stop);
  const ids = items.map(({ id }) => id);
  const names = new Map(items.map(({ id, name = id }) => [id, name]));
  const shown = progress(ids, { verb, idle, rows, quiet, names });
  // Without output to watch, no one answers a prompt either.
  const canRetry = retry && !quiet && process.stdin.isTTY;
  const queue = [...items];
  const worker = async () => {
    for (let item; !signaled && (item = queue.shift());) {
      shown.start(item.id);
      const update = (status) => shown.update(item.id, status);
      const background = (cwd, args, env) =>
        gitInBackground(cwd, args, { env, update, running });
      const start = (command, args, options) => {
        const child = spawn(command, args, { ...options, detached: true });
        running.add(child);
        child.on('close', () => running.delete(child));
        return child;
      };
      let result;
      try {
        result = await task(item, background, start, update);
      } catch (error) {
        result = failed(error.message);
      }
      results.set(item.id, result);
      // One that runs again shows its result then.
      const later = item.last || (canRetry && prompted(result));
      shown.finish(item.id, later ? undefined : result);
    }
  };
  try {
    const workers = Math.min(jobs, items.length);
    await Promise.all(Array.from({ length: workers }, worker));
  } finally {
    shown.stop();
    for (const signal of signals) process.off(signal, stop);
  }
  if (signaled) {
    const error = new Error(stopped);
    error.exitCode = 128 + constants.signals[signaled];
    throw error;
  }
  const width = nameWidth([...names.values()]);
  const show = (item) => {
    if (rows && !quiet)
      process.stdout.write(
        row(names.get(item.id), results.get(item.id), width),
      );
  };
  for (const item of canRetry ? items : []) {
    if (!prompted(results.get(item.id))) continue;
    console.log(
      `${verb} ${names.get(item.id)} again, so Git can prompt you...`,
    );
    let result;
    try {
      result = await retry(item);
    } catch (error) {
      result = failed(error.message);
    }
    results.set(item.id, result);
    if (!item.last) show(item);
  }
  for (const item of items) if (item.last) show(item);
  return results;
}

// Whether `result` failed because Git needed to ask for something.
function prompted(result) {
  return result.status === 'failed' && PROMPTED.test(result.details ?? '');
}
