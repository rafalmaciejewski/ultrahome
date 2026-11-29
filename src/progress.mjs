import { styleText } from 'node:util';
import { nameWidth, printable, row } from './report.mjs';

const FRAMES = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
const BAR = 24;
const HIDE_CURSOR = '\x1b[?25l';
const SHOW_CURSOR = '\x1b[?25h';

// Shows the progress of a step, such as a clone or a pull, that runs in each
// project of `ids`. `verb` names the step, such as "Cloning", and `idle` what
// a project shows before Git reports progress. In a terminal, it redraws the
// running projects under an overall bar. Elsewhere, such as in CI or a log,
// it only prints each result. Either way, it prints the result of each
// project as it finishes, unless `rows` is off. `names` maps an ID to the
// name it shows as, when that differs.
// With `quiet` set, it shows nothing, for a command that prints JSON.
export function progress(ids, options, stream = process.stdout) {
  if (options.quiet) return { start() {}, update() {}, finish() {}, stop() {} };
  return stream.isTTY && process.env.TERM !== 'dumb'
    ? new LiveProgress(ids, options, stream)
    : new LineProgress(ids, options, stream);
}

// The name that project `id` shows as.
const shownName = (names, id) => names?.get(id) ?? id;

class LineProgress {
  constructor(ids, { rows = true, names }, stream) {
    this.stream = stream;
    this.rows = rows;
    this.names = names;
    this.width = nameWidth(ids.map((id) => shownName(names, id)));
  }

  start() {}

  update() {}

  finish(id, result) {
    if (this.rows && result)
      this.stream.write(
        row(shownName(this.names, id), result, this.width, this.stream),
      );
  }

  stop() {}
}

// What a project's Git is doing, such as "Receiving objects 42%, 1.20 MiB |
// 3.10 MiB/s". The details come from the remote, so control characters are
// escaped.
function describe({ phase, percent, detail } = {}, idle) {
  if (!phase) return idle;
  const share = percent === undefined ? '' : ` ${percent}%`;
  return printable(`${phase}${share}${detail ? `, ${detail}` : ''}`);
}

export class LiveProgress {
  constructor(ids, { verb, idle = 'Starting', rows = true, names }, stream) {
    this.stream = stream;
    this.names = names;
    this.verb = verb;
    this.idle = idle;
    this.rows = rows;
    this.total = ids.length;
    this.done = 0;
    this.running = new Map();
    this.nameWidth = nameWidth(ids.map((id) => shownName(names, id)));
    this.frame = 0;
    // The number of lines drawn below the log, which the next draw replaces.
    this.height = 0;
    // A forced exit skips stop(), so the cursor comes back here.
    this.restore = () => stream.write(SHOW_CURSOR);
    process.on('exit', this.restore);
    stream.write(HIDE_CURSOR);
    this.timer = setInterval(() => this.draw(), 80);
  }

  start(id) {
    this.running.set(id, {});
    this.draw();
  }

  update(id, status) {
    this.running.set(id, status);
  }

  // Counts a finished project, and logs its result above the live lines.
  finish(id, result) {
    this.running.delete(id);
    this.done++;
    const log = this.rows && result;
    const name = shownName(this.names, id);
    this.draw(log ? row(name, result, this.nameWidth, this.stream) : '');
  }

  stop() {
    clearInterval(this.timer);
    this.stream.write(this.erase() + SHOW_CURSOR);
    process.off('exit', this.restore);
  }

  // Moves to the first live line and clears from there down.
  erase() {
    const up = this.height ? `\x1b[${this.height}A` : '';
    this.height = 0;
    return `\r${up}\x1b[J`;
  }

  // Redraws the live lines, after `log` if given, in one write so they don't
  // flicker.
  draw(log = '') {
    const lines = this.lines();
    this.stream.write(this.erase() + log + lines.map((l) => l + '\n').join(''));
    this.height = lines.length;
  }

  lines() {
    if (!this.running.size) return [];
    const width = (this.stream.columns || 80) - 1;
    const spinner = FRAMES[this.frame++ % FRAMES.length];
    const partial = [...this.running.values()].reduce(
      (sum, status) => sum + (status.fraction ?? 0),
      0,
    );
    const filled = Math.round(((this.done + partial) / this.total) * BAR);
    const bar = [
      ['━'.repeat(filled), 'cyan'],
      ['─'.repeat(BAR - filled), 'dim'],
    ];
    // A single project fits on one line.
    if (this.total === 1) {
      const [[id, status]] = this.running;
      return [
        this.fit(width, [
          [`${spinner} `, 'cyan'],
          [`${this.verb} ${shownName(this.names, id)} `],
          ...bar,
          [`  ${describe(status, this.idle)}`, 'dim'],
        ]),
      ];
    }
    const header = this.fit(width, [
      [`${spinner} `, 'cyan'],
      [`${this.verb} ${this.total} projects `],
      ...bar,
      [` ${this.done}/${this.total}`],
    ]);
    const column = this.nameWidth;
    const rows = [...this.running].map(([id, status]) => {
      const shown = shownName(this.names, id);
      const name =
        shown.length > column
          ? shown.slice(0, column - 1) + '…'
          : shown.padEnd(column);
      const text = describe(status, this.idle);
      return this.fit(width, [[`  ${name}  `], [text, 'dim']]);
    });
    return [header, ...rows];
  }

  // Joins styled `parts` into one line of at most `width` columns, so no
  // line wraps and the next draw knows how far up to go.
  fit(width, parts) {
    let room = width;
    let line = '';
    for (const [text, style] of parts) {
      const shown =
        text.length <= room ? text : text.slice(0, Math.max(room - 1, 0)) + '…';
      room -= shown.length;
      line += style ? styleText(style, shown, { stream: this.stream }) : shown;
      if (room <= 0) break;
    }
    return line;
  }
}
