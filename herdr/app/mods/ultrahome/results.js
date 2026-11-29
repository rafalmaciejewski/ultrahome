// Running Ultrahome's commands from the Herdr app, and making their output
// fit it: a notification's summary line, and the status panel's rows. Plain
// JavaScript with no imports, so Node's tests load it too.

// A line printed before the command, on both streams: what the person's
// shell startup files print comes before it, and the command's output after.
export const MARKER = 'ULTRAHOME-OUTPUT-7f1c';

// The program and arguments for exec() that run `npx --yes ultrahome
// <args>` in the person's interactive login shell, where npx is on the PATH
// their terminals have (nvm, fnm, Homebrew); a program the app runs directly
// might not find it. `args` are Ultrahome's own words, such as ["pull"].
export function shellRun(args) {
  const command = [
    `printf '\\n%s\\n' ${MARKER}`,
    `printf '\\n%s\\n' ${MARKER} >&2`,
    `npx --yes ultrahome ${args.join(' ')}`,
  ].join('; ');
  return ['sh', ['-c', 'exec "${SHELL:-sh}" -lic "$1"', 'sh', command]];
}

// What a stream printed after the marker, or all of it without one.
export function afterMarker(text) {
  const at = text.indexOf(`${MARKER}\n`);
  return at < 0 ? text : text.slice(at + MARKER.length + 1);
}

// How each mark that starts one of Ultrahome's result lines shows in a
// notification.
const LEVELS = { '✔': 'success', '!': 'warning', '–': 'warning', '✖': 'error' };

// The last result line of `text` with a mark in `marks`, as { level, text }.
function lastMarked(text, marks) {
  const lines = text.split('\n').map((line) => line.trim());
  for (const line of lines.reverse())
    if (marks.includes(line[0]) && line[1] === ' ')
      return { level: LEVELS[line[0]], text: line.slice(2) };
  return null;
}

// A notification for a finished command, from its output: the summary line
// it ends with, such as "Pulled 3 projects". A command that couldn't start
// prints why on standard error. Without either, it says the exit code.
export function summary(stdout, stderr, code, command) {
  const found =
    lastMarked(stdout, Object.keys(LEVELS)) ??
    lastMarked(stderr, ['✖']) ??
    lastMarked(stderr, Object.keys(LEVELS));
  if (found)
    return code !== 0 && found.level === 'success'
      ? { ...found, level: 'error' }
      : found;
  return code === 0
    ? { level: 'success', text: `ultrahome ${command} finished` }
    : {
        level: 'error',
        text: `ultrahome ${command} failed with exit code ${code}`,
      };
}

// A project's row in the status panel, from `status --json`: its tone
// ("done", "warning" or "failed"), branch, how far it is from its upstream,
// and its uncommitted changes, or why it has no status.
export function statusRow(project) {
  const { id, status, message } = project;
  if (status === 'failed' || status === 'skipped')
    return { id, tone: 'failed', branch: '', sync: '', changes: message };
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
  const changes = [
    project.changed > 0 && `${project.changed} changed`,
    project.untracked > 0 && `${project.untracked} untracked`,
    project.conflicts > 0 && plural(project.conflicts, 'conflict'),
  ].filter(Boolean);
  return {
    id,
    tone: status === 'done' ? 'done' : 'warning',
    branch:
      project.branch ?? `detached at ${(project.commit ?? '').slice(0, 7)}`,
    ahead: project.ahead ?? 0,
    behind: project.behind ?? 0,
    sync: project.upstream ? '' : 'no upstream',
    changes: changes.join(', ') || 'clean',
  };
}

// The status panel's last line, as `status` ends, with the home's status
// when `status --json` gave one.
export function statusSummary(projects, home) {
  const total = projects.length;
  const clean = projects.filter((p) => p.status === 'done').length;
  if (!total && !home) return 'No projects here';
  const all = clean === total;
  const noun = `project${total === 1 ? '' : 's'}`;
  const subject = all
    ? total === 1
      ? 'The project'
      : `All ${total} ${noun}`
    : `${clean} of ${total} ${noun}`;
  const verb = (all ? total : clean) === 1 ? 'is' : 'are';
  if (!home)
    return all
      ? `${subject} ${verb} clean and up to date`
      : `${subject} clean and up to date`;
  const homeClean = home.status === 'done';
  if (!total)
    return `The home ${homeClean ? 'is' : "isn't"} clean and up to date`;
  return homeClean
    ? `The home and ${subject[0].toLowerCase()}${subject.slice(1)} are clean and up to date`
    : `${subject} ${verb} clean and up to date, but the home isn't`;
}
