// Completion scripts for the shells people use, made from the CLI's own
// commands and options, so they can't fall behind it. Paths complete as
// files, which covers projects and spaces: they're directories.

// A command's description, short enough for a completion menu: without its
// asides in parentheses, and up to its first colon.
function brief(text) {
  return text
    .replace(/ \([^)]*\)/g, '')
    .split(': ')[0]
    .trim();
}

// Each command that `program` shows in its help, with its names,
// description, options, and the names of its own commands, if it has any.
function commands(program) {
  const help = program.createHelp();
  return help.visibleCommands(program).map((command) => ({
    names: [command.name(), ...command.aliases()],
    description: brief(command.description()),
    options: command.options
      .filter((option) => !option.hidden)
      .map((option) => ({
        flags: [option.short, option.long].filter(Boolean),
        description: brief(option.description),
        value: option.required || option.optional,
      })),
    subcommands: help
      .visibleCommands(command)
      .filter((sub) => sub.name() !== 'help')
      .flatMap((sub) => [sub.name(), ...sub.aliases()]),
  }));
}

const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;

function bash(list) {
  const names = list.flatMap(({ names }) => names).join(' ');
  const cases = list
    .map(({ names, options, subcommands }) => {
      const flags = [...options.flatMap(({ flags }) => flags), '--help'];
      return `    ${names.join('|')}) options=${quote(flags.join(' '))} subcommands=${quote(subcommands.join(' '))} ;;`;
    })
    .join('\n');
  return `# Bash completion for ultrahome. Load it with:
#   eval "$(npx ultrahome completion bash)"
_ultrahome() {
  local current=\${COMP_WORDS[COMP_CWORD]} options='' subcommands=''
  if [ "$COMP_CWORD" -eq 1 ]; then
    COMPREPLY=($(compgen -W ${quote(`${names} --help --version`)} -- "$current"))
    return
  fi
  case \${COMP_WORDS[1]} in
${cases}
  esac
  if [[ $current == -* ]]; then
    COMPREPLY=($(compgen -W "$options" -- "$current"))
  elif [ "$COMP_CWORD" -eq 2 ] && [ -n "$subcommands" ]; then
    COMPREPLY=($(compgen -W "$subcommands" -- "$current"))
  else
    # Nothing here, so Bash completes file names.
    COMPREPLY=()
  fi
}
complete -o default -F _ultrahome ultrahome
`;
}

function zsh(list) {
  const escape = (text) =>
    text.replaceAll(':', '\\:').replaceAll('[', '(').replaceAll(']', ')');
  const entries = list
    .flatMap(({ names, description }) =>
      names.map((name) => `    ${quote(`${name}:${escape(description)}`)}`),
    )
    .join('\n');
  const cases = list
    .map(({ names, options, subcommands }) => {
      const specs = options.map(({ flags, description, value }) => {
        // -f and --force are one option, so either hides the other.
        const names =
          flags.length > 1
            ? `${quote(`(${flags.join(' ')})`)}{${flags.join(',')}}`
            : flags[0];
        const argument = value ? `:${flags.at(-1).replace(/^-+/, '')}:` : '';
        return `${names}${quote(`[${escape(description)}]${argument}`)}`;
      });
      if (subcommands.length)
        specs.push(quote(`1:command:(${subcommands.join(' ')})`));
      return `    ${names.join('|')}) _arguments ${[...specs, "'*:file:_files'"].join(' ')} ;;`;
    })
    .join('\n');
  return `#compdef ultrahome
# Zsh completion for ultrahome. Load it after compinit with:
#   eval "$(npx ultrahome completion zsh)"
_ultrahome() {
  local -a commands
  commands=(
${entries}
  )
  if (( CURRENT == 2 )); then
    _describe command commands
    return
  fi
  local command=$words[2]
  shift words
  (( CURRENT-- ))
  case $command in
${cases}
    *) _files ;;
  esac
}
compdef _ultrahome ultrahome
`;
}

function fish(list) {
  const lines = [
    '# Fish completion for ultrahome. Load it with:',
    '#   npx ultrahome completion fish | source',
  ];
  for (const { names, description, options, subcommands } of list) {
    if (subcommands.length)
      lines.push(
        `complete -c ultrahome -n ${quote(`__fish_seen_subcommand_from ${names.join(' ')}`)} -a ${quote(subcommands.join(' '))}`,
      );
    for (const name of names)
      lines.push(
        `complete -c ultrahome -n __fish_use_subcommand -a ${name} -d ${quote(description)}`,
      );
    for (const { flags, description: text, value } of options) {
      const parts = flags.map((flag) =>
        flag.startsWith('--') ? `-l ${flag.slice(2)}` : `-s ${flag.slice(1)}`,
      );
      const takes = value ? ' -r' : '';
      lines.push(
        `complete -c ultrahome -n ${quote(`__fish_seen_subcommand_from ${names.join(' ')}`)} ${parts.join(' ')}${takes} -d ${quote(text)}`,
      );
    }
  }
  return lines.join('\n') + '\n';
}

const SHELLS = { bash, zsh, fish };

// The completion script of `program` for `shell`.
export function completionScript(program, shell) {
  const make = SHELLS[shell];
  if (!make)
    throw new Error(
      `Ultrahome has completion for ${Object.keys(SHELLS).join(', ')}, not ${shell}`,
    );
  return make(commands(program));
}
