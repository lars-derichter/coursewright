#!/usr/bin/env node

/**
 * The command this run was given: the first argument that is not a flag, as
 * `unknownCommandRefusal` below reads it, since the two global flags take no
 * value. Read before anything else because of one command: `migrate` turns a
 * course made from the 1.x template into a project, and runs in a folder
 * where the project logic below does not apply yet. It reads no `.env`, which
 * holds Canvas credentials it has no use for, and loads no custom command
 * file, which in a 1.x course may require tooling files it is about to
 * remove.
 */
const INVOKED = process.argv.slice(2).find((arg) => !arg.startsWith('-'));
const MIGRATING = INVOKED === 'migrate';

const {
  PROJECT_FOUND,
  PROJECT_ROOT,
  assertProjectFound,
} = require('./project-root');
// Outside a project, PROJECT_ROOT is only a placeholder (see
// `cli/project-root.js`), and a stray `.env` in whatever folder the terminal is
// in has no business setting Canvas credentials.
if (PROJECT_FOUND && !MIGRATING) {
  require('./project-env').loadProjectEnv(PROJECT_ROOT);
}

const { Command } = require('commander');
const pkg = require('../package.json');
const log = require('./logger');
const { RefusalError } = require('../lib/errors');
const { guardCourseMatch } = require('./sync-state-guard');
const { addCourseChangeListener } = require('./course-changes');
const { syncStateListener } = require('./canvas/sync-renames');

// Every rename an item or module command makes is carried into the sync state
// by this listener; the commands themselves only relink.
addCourseChangeListener(syncStateListener);
const { lockForCommand } = require('./project-lock');
const { commandKey } = require('./command-name');
const {
  customCommandSkipsLock,
  isCustomCommand,
  loadCustomCommands,
} = require('./custom-commands');

/**
 * Commands that run outside a course project. Every other command refuses
 * there, before its action, rather than reading or writing the placeholder
 * root. `--help` and `--version` never reach a hook, so they need no entry.
 *
 * This set and the two tables the hooks below consult are keyed by
 * `commandKey` (`cli/command-name.js`), never by `name()`: a nested command
 * such as `skills status` would otherwise be classified as `status`.
 */
const RUNS_WITHOUT_PROJECT = new Set(['paths', 'migrate']);

/** The release for the lock this run took, if it took one. */
let releaseProjectLock = null;

/**
 * What `commands:` in course.config.yml listed that could not be loaded, set
 * where the files are loaded, below the built-in commands.
 *
 * @type {import('./custom-commands').CommandProblem[]}
 */
let customCommandProblems = [];

/**
 * Set by `check` for the commands it runs as child processes, so a broken
 * custom command file is warned about once per `npx course check`, not once
 * per check.
 */
const COMMAND_WARNINGS_GIVEN = 'CW_COMMAND_WARNINGS_GIVEN';

const program = new Command();

program
  .name('course')
  .description('Sync course content with Canvas LMS')
  .version(pkg.version)
  .option('-v, --verbose', 'Show detailed output including API request info')
  .option('-q, --quiet', 'Only show errors')
  .hook('preAction', () => {
    const opts = program.opts();
    log.configure({ verbose: opts.verbose, quiet: opts.quiet });
  })
  // Then say which custom command files were skipped. Here rather than where
  // they are loaded, so `--quiet` covers the warning like any other, and a
  // warning rather than a refusal, because the command about to run is not one
  // of theirs: a slip in a helper script must not stop a sync. Typing a command
  // no file registered is refused with these same causes, further down.
  .hook('preAction', () => {
    if (process.env[COMMAND_WARNINGS_GIVEN]) return;
    for (const problem of customCommandProblems) {
      if (problem.config) continue;
      log.warn(`[commands] Skipped: ${problem.message}`);
      if (problem.stack) log.verbose(problem.stack);
    }
  })
  // Next, before anything reads the project: refuse a command that needs one
  // when no folder from the working directory up holds course.config.yml.
  // Loading `cli/project-root.js` cannot throw for that, because `--help` has
  // to work anywhere, so the refusal lives here, where the command name is
  // known.
  .hook('preAction', (_program, actionCommand) => {
    if (!RUNS_WITHOUT_PROJECT.has(commandKey(actionCommand))) {
      assertProjectFound();
    }
  })
  // After that, and before any command's action: refuse a sync state that describes
  // another Canvas course. Here rather than in each command because the nine
  // that used to reach the check through `recordRenames` reached it after they
  // had already written to disk, and one of them only sometimes. One hook is
  // also one place to read: `cli/sync-state-guard.js` says which commands are
  // exempt and why. Registered after the logging hook so `--verbose` is already
  // configured if this one throws.
  // A custom command is exempt: nothing its `api` offers reaches the sync
  // state (`cli/custom-commands.js`).
  .hook('preAction', (_program, actionCommand) => {
    if (isCustomCommand(actionCommand)) return;
    guardCourseMatch(commandKey(actionCommand));
  })
  // Last: one writing command at a time per project, so two runs cannot each
  // save a sync state that drops the other's ids. After the course check, so a
  // command that refuses on that never takes the lock. `cli/project-lock.js`
  // says which commands take it; the release is in `postAction`, and on exit
  // and the terminal's signals for a run that never gets there.
  // A custom command takes it only when it asked, through
  // `api.useProjectLock`, and then whatever it is called: the table in
  // `cli/project-lock.js` knows the built-in names only.
  .hook('preAction', (_program, actionCommand) => {
    if (customCommandSkipsLock(actionCommand)) return;
    releaseProjectLock = lockForCommand(
      commandKey(actionCommand),
      actionCommand.opts(),
      { always: isCustomCommand(actionCommand) },
    );
  })
  .hook('postAction', () => {
    if (releaseProjectLock) releaseProjectLock();
    releaseProjectLock = null;
  });

program
  .command('setup')
  .description(
    'First-run wizard: course name, language, templates, look, and Canvas',
  )
  .option('--language <lang>', 'Course label language (en, nl)')
  .option('--title <title>', 'Course name')
  .option('--tagline <text>', 'One-line course descriptor')
  .option('--theme <name>', 'Colour theme name or path')
  .option('--export-style <name>', 'Export style folder name or path')
  .option(
    '--footer <text>',
    'Website footer notice, markdown ("none" for none)',
  )
  .option('--license <id|none>', 'Footer licence button (an SPDX id, or none)')
  .option('--readme <copy|keep>', 'Install the course README template')
  .option(
    '--course-home <copy|keep>',
    'Install the course home page template (course/index.md)',
  )
  .option('--course-context <copy|keep>', 'Install the course-context template')
  .option(
    '--writing-style <variant>',
    'Writing style baseline (en, en-us, nl-be, nl, keep)',
  )
  .option(
    '--tutorial <keep|remove>',
    'Keep or remove course/01-getting-started',
  )
  .option('--no-canvas', 'Skip the Canvas connection question')
  .option('-y, --yes', 'Take the answers from the flags and never prompt')
  .action(require('./setup'));

program
  .command('init')
  .description('Interactive setup for Canvas API credentials and sync file')
  .action(require('./init'));

program
  .command('sync')
  .description('Two-way sync with Canvas: newest wins, nothing is deleted')
  .option('--dry-run', 'Show what would happen without writing anything')
  .option(
    '-m, --module <module...>',
    'Only sync these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
  )
  .option('--prune-canvas', 'Delete Canvas items and modules gone locally')
  .option('--prune-local', 'Delete local files and folders gone from Canvas')
  .option('--prune', 'Both --prune-canvas and --prune-local')
  .option(
    '--conflict <policy>',
    'Who wins when both sides changed: newest, local, canvas, ask',
    'newest',
  )
  .option(
    '--order <policy>',
    'Who wins when both sides reordered: local, canvas, ask',
    'ask',
  )
  .option(
    '-y, --yes',
    'Never ask: confirm a prune, and skip conflict and order questions',
  )
  .action(require('./sync'));

program
  .command('push')
  .description('Push local course content to Canvas')
  .option(
    '-m, --module <module...>',
    'Only push these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
  )
  .option('--dry-run', 'Show what would happen without writing to Canvas')
  .option(
    '--prune-canvas',
    'Delete Canvas modules and items that no longer exist locally',
  )
  .option(
    '--reorder',
    "Put every module's Canvas items in the local order, also where Canvas was reordered",
  )
  // Registered only so the old spelling gets a pointer at the new one; push
  // refuses it. Commander suggests nothing for it on its own.
  .option('--prune', 'Renamed to --prune-canvas')
  .action(require('./push'));

program
  .command('pull')
  .description('Pull course content from Canvas into local markdown files')
  .option(
    '-m, --module <module...>',
    'Only pull these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
  )
  .option('--dry-run', 'Show what would happen without writing anything')
  .option(
    '--prune-local',
    'Delete local files and folders that no longer exist in Canvas',
  )
  .option(
    '-f, --force',
    'Write over local files that hold uncommitted or untracked work',
  )
  .action(require('./pull'));

program
  .command('status')
  .description('Show what a sync would do, without writing anything')
  .option(
    '-m, --module <module...>',
    'Only report on these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
  )
  .action(require('./status'));

program
  .command('new-module')
  .description('Create a new course module folder with _category_.json')
  .option('-n, --name <name>', 'Module name (skips the interactive prompt)')
  .option(
    '-p, --position <number>',
    'Position number (default: after the last module)',
  )
  .action(require('./new-module'));

program
  .command('move-module')
  .description('Move a course module to a different position')
  .option(
    '-m, --module <folder>',
    'Module folder name or number (with --position, skips the interactive prompts)',
  )
  .option('-p, --position <number>', 'New position')
  .action(require('./move-module'));

program
  .command('rename-module')
  .description('Rename a course module')
  .option(
    '-m, --module <folder>',
    'Module folder name or number (with --name, skips the interactive prompts)',
  )
  .option('-n, --name <name>', 'New module name')
  .action(require('./rename-module'));

program
  .command('delete-module')
  .description('Delete a course module and renumber remaining modules')
  .option(
    '-m, --module <folder>',
    'Module folder name or number (skips the interactive prompt)',
  )
  .option(
    '-y, --yes',
    'Confirm deletion without prompting (required with --module)',
  )
  .action(require('./delete-module'));

program
  .command('new-item')
  .description(
    'Create a new item (page, assignment, discussion, url, subsection, file) in a module',
  )
  .option(
    '-m, --module <folder>',
    'Module folder name or number (with --type, skips the interactive prompts)',
  )
  .option(
    '-s, --subsection <folder>',
    'Subsection folder name within the module',
  )
  .option(
    '-t, --type <type>',
    'Item type: page, assignment, discussion, url, subsection, file',
  )
  .option('-n, --name <name>', 'Item name (required unless --type is file)')
  .option('-p, --position <number>', 'Position (default: after the last item)')
  .option('--url <url>', 'External URL (for type url)')
  .option('--points <number>', 'Points possible (for type assignment)')
  .option('--file <path>', 'Path to the file to add (for type file)')
  .action(require('./new-item'));

program
  .command('move-item')
  .description('Move an item to a new position within its module')
  .option(
    '--path <path>',
    'Path to the item (with --position, skips the interactive prompts)',
  )
  .option('-p, --position <number>', 'New position')
  .action(require('./move-item'));

program
  .command('movetomodule-item')
  .description('Move an item to a different module')
  .option(
    '--path <path>',
    'Path to the item (with --to-module, skips the interactive prompts)',
  )
  .option('--to-module <folder>', 'Destination module folder name or number')
  .option('--to-subsection <folder>', 'Destination subsection folder name')
  .option(
    '-p, --position <number>',
    'Position in the destination (default: last)',
  )
  .action(require('./movetomodule-item'));

program
  .command('rename-item')
  .description('Rename an item in a module')
  .option(
    '--path <path>',
    'Path to the item (with --name, skips the interactive prompts)',
  )
  .option('-n, --name <name>', 'New item name')
  .action(require('./rename-item'));

program
  .command('delete-item')
  .description('Delete an item from a module and renumber remaining items')
  .option('--path <path>', 'Path to the item (skips the interactive prompts)')
  .option(
    '-y, --yes',
    'Confirm deletion without prompting (required with --path)',
  )
  .action(require('./delete-item'));

program
  .command('merge-items')
  .description('Merge two items in a module into one')
  .option(
    '-s, --source <path>',
    'Source file, appended under its title then deleted (with --target, skips the interactive prompts)',
  )
  .option('-t, --target <path>', 'Path to target file (keeps frontmatter)')
  .option(
    '-y, --yes',
    'Confirm deleting the source without prompting (required with --source and --target)',
  )
  .action(require('./merge-items'));

program
  .command('split-item')
  .description('Split an item at a given line into two files')
  .option(
    '-f, --file <path>',
    'Path to the file to split (with --line, skips the interactive prompts)',
  )
  .option('-l, --line <number>', 'Line number to split at')
  .option(
    '--title <name>',
    'Title for the new second file (only read with --file and --line)',
  )
  .action(require('./split-item'));

program
  .command('validate')
  .description('Check course content for errors before pushing')
  .action(require('./validate'));

program
  .command('search <keyword>')
  .description('Find a word or phrase in your course markdown files')
  .option(
    '-C, --context <lines>',
    'Lines of context to show around each match',
    '2',
  )
  .option('--evaluations', 'Also search the evaluations/ directory')
  .option('--sources', 'Also search the sources/ directory')
  .option('--case-sensitive', 'Match upper/lower case exactly')
  .action(require('./search'));

program
  .command('build-glossary')
  .description(
    'Regenerate module glossary pages from the canonical glossary YAML',
  )
  .option(
    '-m, --module <name>',
    'Only rebuild one module: a folder name or number',
  )
  // No commander default: an unset flag is what tells the command to read the
  // glossary from the project root instead of from the working directory.
  .option(
    '-g, --glossary <path>',
    'Path to the glossary YAML file (default: sources/reference-materials/glossary.yml)',
  )
  .option('--check', 'Do not write; exit non-zero if any page is out of date')
  .action(require('./build-glossary'));

program
  .command('check-links')
  .description(
    'Report relative markdown and image links whose target does not exist',
  )
  .option(
    '--root <folder>',
    'Scan this folder instead of the configured roots (repeatable)',
    require('./check-links').collectRoot,
    [],
  )
  .action(require('./check-links'));

program
  .command('check')
  .description(
    'Run every pre-ship check: validate, glossary freshness, links, and checks.extra from course.config.yml',
  )
  .action(require('./check'));

program
  .command('export [paths...]')
  .description(
    'Export course materials to PDF, DOCX or plain markdown (PDF and DOCX need pandoc and typst)',
  )
  .option(
    '-m, --module <module...>',
    'Export whole modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
  )
  .option('--toc <file>', 'Export the items listed in a TOC file')
  .option('--flagged', 'Only include items with frontmatter export: true')
  .option('-f, --format <format>', 'Output format: pdf, docx or md', 'pdf')
  .option('-o, --output <path>', 'Output file path')
  .option('--title <text>', 'Title-page title')
  .option('--subtitle <text>', 'Title-page subtitle')
  .option(
    '--style <name|path>',
    'Export style to use, overriding course.config.yml',
  )
  .option('--template <path>', 'Override the Typst template')
  .option('--reference-doc <path>', 'Override the reference.docx')
  .option(
    '--var <key=value>',
    'Pandoc variable (repeatable)',
    require('./export').collectVar,
    {},
  )
  .option('--keep-markdown', 'Also write the intermediate combined markdown')
  .option('--sample', 'Export the kitchen-sink style sample')
  .action(require('./export'));

program
  .command('export-toc')
  .description('Write a TOC file listing course items, for a curated export')
  .option(
    '-m, --module <module...>',
    'Only list items from these modules: a folder name, a number (03), a range (03-05) or a list (03,05)',
  )
  .option('--flagged', 'Only list items with frontmatter export: true')
  .option('--title <text>', 'Title for the TOC frontmatter')
  .option('--subtitle <text>', 'Subtitle for the TOC frontmatter')
  .option('-o, --output <path>', 'Output file path (default exports/toc.md)')
  .option('--force', 'Replace the TOC file when it already exists')
  .action(require('./export-toc'));

// Docusaurus, run on the project. Every argument after the subcommand goes
// through to it untouched (`npm start -- --port 3001`), which is why both
// accept options and operands they do not declare. `preview` answers to
// `--help` alone: `-h` is the host option of `docusaurus start`, and
// `npm start -- -h 0.0.0.0` has to keep reaching it.
program
  .command('preview')
  .description(
    'Start the live preview of the course website; extra arguments go to docusaurus start',
  )
  .helpOption('--help', 'display help for command')
  .allowUnknownOption()
  .allowExcessArguments()
  .action(require('./site').previewCommand);

program
  .command('build')
  .description(
    'Build the course website into build/; extra arguments go to docusaurus build',
  )
  .allowUnknownOption()
  .allowExcessArguments()
  .action(require('./site').buildCommand);

// `serve` answers to `--help` alone for the reason `preview` does: `-h` is
// the host option of `docusaurus serve`.
program
  .command('serve')
  .description(
    'Serve the built website from build/; extra arguments go to docusaurus serve',
  )
  .helpOption('--help', 'display help for command')
  .allowUnknownOption()
  .allowExcessArguments()
  .action(require('./site').serveCommand);

program
  .command('clear')
  .description(
    "Delete the website build and Docusaurus's cache (build/, .docusaurus/)",
  )
  .allowUnknownOption()
  .allowExcessArguments()
  .action(require('./site').clearCommand);

program
  .command('paths')
  .description(
    'Print where the package keeps its export styles, themes, templates, docs and skills',
  )
  .option('--json', 'Print the folders as a JSON object')
  .action(require('./paths'));

// The skills the engine ships, copied into the project's own .agents/skills.
// Nested, so every hook above classifies these by `commandKey`: `skills
// status`, not `status`.
const skills = program
  .command('skills')
  .description(
    "Copy the engine's skills into this project and keep them up to date",
  );

skills
  .command('status')
  .description('Show, per skill, what an install would change; writes nothing')
  .option('--json', 'Print the report as a JSON object')
  .action(require('./skills').statusCommand);

skills
  .command('install')
  .alias('update')
  .description(
    'Install the skills, or update them; files you edited or removed stay as they are',
  )
  .option('--dry-run', 'Show what would change without writing anything')
  .option(
    '--force',
    'Also replace files you edited and a skill already there under a shipped name, restore files you removed, and delete edited files no longer shipped',
  )
  .action(require('./skills').installCommand);

// The files the engine keeps in the project besides the skills, and then the
// skills: what to run after the course moved to a new version of the engine.
program
  .command('upgrade')
  .description(
    'Bring the workflows, .gitignore block, package.json scripts, AGENTS.md section and skills up to date with this version',
  )
  .option('--dry-run', 'Show what would change without writing anything')
  .option(
    '--force',
    'Also replace what you edited, restore what you removed, and append a block to a file without markers',
  )
  .action(require('./upgrade').upgradeCommand);

// The one command for a course that is not a project yet: a course made from
// the 1.x template, which holds a copy of the tooling. See the top of this
// file for what it is spared.
program
  .command('migrate')
  .description(
    'Turn a course made from the 1.x template into a project that installs Coursewright; shows the plan unless --apply',
  )
  .option(
    '--apply',
    'Carry out the migration, in a clean git tree; without it nothing is written',
  )
  .action(require('./migrate').migrateCommand);

program
  .command('reset-sync-state')
  .description(
    'Delete .canvas-sync.json and clear any Canvas ids older versions left in course files',
  )
  .action(require('./reset-sync-state'));

program
  .command('reset-canvas')
  .description(
    'Delete all modules, pages, assignments, and files from the Canvas course',
  )
  .option('--dry-run', 'Show what would be deleted without deleting anything')
  .action(require('./reset-canvas'));

// Commands the course adds itself, listed under `commands:` in
// course.config.yml, after the built-ins so a clash with one is caught.
// Outside a project there is no config to list them, and `migrate` loads none
// (top of this file). A file that cannot be loaded is skipped and reported as
// a problem; the run goes on without it.
if (PROJECT_FOUND && !MIGRATING) {
  customCommandProblems = loadCustomCommands(program, {
    projectRoot: PROJECT_ROOT,
  });
}

/**
 * The refusal for a command nothing registered, when a custom command file was
 * skipped: the command typed may well be one of that file's, and commander's
 * own "unknown command" would send the author looking for a typo. Null when
 * the command is known, or when every file loaded and commander's answer is
 * the right one.
 *
 * The two global flags take no value, so the first argument that is not a flag
 * is the command.
 *
 * @param {string[]} argv - The arguments after `course`.
 * @returns {string|null}
 */
function unknownCommandRefusal(argv) {
  if (customCommandProblems.length === 0) return null;
  const typed = argv.find((arg) => !arg.startsWith('-'));
  if (!typed || typed === 'help') return null;
  const known = program.commands.some(
    (command) => command.name() === typed || command.aliases().includes(typed),
  );
  if (known) return null;
  return [
    `Unknown command "${typed}". If it is a custom command, this is why it was not loaded:`,
    ...customCommandProblems.map((problem) => `  - ${problem.message}`),
  ].join('\n');
}

// Parse argv explicitly rather than letting commander auto-detect the runtime.
// When the VS Code extension runs this via process.execPath (VS Code's Electron
// binary with an inherited ELECTRON_RUN_AS_NODE=1), commander's electron
// detection slices argv by only one element, leaving the script path as the
// first command and producing "unknown command '.../cli/index.js'". Slicing off
// node + script ourselves and parsing the rest as user args avoids that.
//
// `parseAsync` rather than `parse` for one reason: most of these commands are
// async, and `parse` drops the promise they return, so anything one of them
// rejects with surfaces as an unhandled rejection — a stack dump around the
// message rather than the message. Awaiting it is what gives a rejection
// somewhere to land.
const unknownCommand = unknownCommandRefusal(process.argv.slice(2));
if (unknownCommand) {
  log.error(unknownCommand);
  process.exitCode = 1;
} else {
  program.parseAsync(process.argv.slice(2), { from: 'user' }).catch((err) => {
    // A refusal is a decision this tool made and can explain — a question
    // that reached the end of its input stream, a sync state describing
    // another Canvas course. It earns the message it was written with and the
    // non-zero exit that stops a pipeline reading the silence as success, and
    // nothing else: the stack frames say where the check lives, which is no
    // help to the person who has to act on it, and printing them makes a
    // deliberate stop read as a crash.
    //
    // Anything else keeps its stack. A TypeError in the planner has no message
    // worth reading and every frame worth keeping, and swallowing it would turn
    // the defects this tool still has into silent one-liners. The class at the
    // throw site is the whole of the distinction — see `lib/errors.js`.
    //
    // `--verbose` still shows the stack for both, because the flag exists to
    // answer "why is it doing that", and a refusal nobody expected is exactly
    // that question.
    if (err instanceof RefusalError) {
      log.error(program.opts().verbose ? err.stack : err.message);
      process.exitCode = 1;
      return;
    }
    throw err;
  });
}
