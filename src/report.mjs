import { styleText } from 'node:util';

// Escapes control characters (keeping newlines and tabs) so text from configs,
// file names, and Git output can't send escape sequences to the terminal.
export function printable(text) {
  return String(text).replace(
    /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

// Quotes `text` for a shell command that the user may copy.
export function shellQuote(text) {
  return /^[\w@%+=:,./-]+$/.test(text)
    ? text
    : `'${text.replaceAll("'", "'\\''")}'`;
}

// How each outcome starts its line. Colors show only on a terminal that
// takes them.
const MARKS = {
  done: ['✔', 'green'],
  skipped: ['–', 'yellow'],
  failed: ['✖', 'red'],
  warning: ['!', 'yellow'],
};

// `text` after the mark of `status`, for `stream`.
export function marked(status, text, stream = process.stdout) {
  const [mark, color] = MARKS[status];
  return `${styleText(color, mark, { stream })} ${printable(text)}`;
}

// `text` in a quieter style, for details under a line.
export function quiet(text, stream = process.stdout) {
  return styleText('dim', printable(text), { stream });
}

export function warn(text) {
  console.error(marked('warning', text, process.stderr));
}

// Prints a detail line, such as which files a command updated.
export function note(text) {
  console.log(quiet(`  ${text}`));
}

// A finished step: done, skipped, or failed, with what to show. Details,
// such as Git's error output, go on lines of their own below it.
export const done = (text) => ({ status: 'done', text });
export const skipped = (text) => ({ status: 'skipped', text });
export const failed = (text, details = '') => ({
  status: 'failed',
  text,
  details,
});

// The line for `text` after the mark of `status`, then each line of
// `details`, quietly, and of `output`, a command's own output, as it is,
// both indented.
function withDetails(status, text, details = '', stream, output = '') {
  const lines = [marked(status, text, stream)];
  for (const detail of details.split('\n'))
    if (detail.trim()) lines.push(quiet(`    ${detail}`, stream));
  for (const line of output.replace(/\n+$/, '').split('\n'))
    if (output) lines.push(printable(`    ${line}`));
  return lines.join('\n') + '\n';
}

// Prints `text` as a failure, with `details`, such as Git's output, below.
export function fail(text, details) {
  process.stderr.write(withDetails('failed', text, details, process.stderr));
}

// The lines for project `id`'s `result`, with the name padded to `width`
// so the results of several projects line up.
export function row(id, result, width, stream = process.stdout) {
  const text = `${id.padEnd(width)}  ${result.text}`;
  return withDetails(
    result.status,
    text,
    result.details,
    stream,
    result.output,
  );
}

// The width of the name column for projects named `ids`.
export function nameWidth(ids) {
  return Math.min(24, Math.max(0, ...ids.map((id) => id.length)));
}

// Sums up the results of a command that worked on each project: "Pulled 3
// projects", or "Pulled 1 of 3 projects, 1 skipped, 1 failed". Returns the
// exit code, which is 1 unless every project is done.
export function summarize(results, past) {
  const counts = { done: 0, skipped: 0, failed: 0 };
  for (const { status } of results.values()) counts[status]++;
  const total = results.size;
  const projects = `${total} project${total === 1 ? '' : 's'}`;
  const parts = [
    `${past} ${counts.done === total ? projects : `${counts.done} of ${projects}`}`,
  ];
  if (counts.skipped) parts.push(`${counts.skipped} skipped`);
  if (counts.failed) parts.push(`${counts.failed} failed`);
  const status = counts.failed ? 'failed' : counts.skipped ? 'skipped' : 'done';
  console.log(marked(status, parts.join(', ')));
  return status === 'done' ? 0 : 1;
}

// Prints `issues` and returns 1, or prints `summary`, if any, and returns 0.
export function report(issues, summary) {
  if (issues.length) {
    for (const issue of issues)
      console.error(marked('failed', issue, process.stderr));
    return 1;
  }
  if (summary) console.log(marked('done', summary));
  return 0;
}
