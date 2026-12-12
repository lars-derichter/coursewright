const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const {
  COMMAND_SYNC_STATE_POLICY,
} = require('../../cli/canvas/sync-state-guard');
const { COMMAND_LOCK_POLICY } = require('../../cli/project-lock');
const { LOCK_POLICY: CANVAS_LOCK_POLICY } = require('../../cli/canvas');

const CLI_DIR = path.join(__dirname, '..', '..', 'cli');
const INDEX = path.join(CLI_DIR, 'index.js');
const CANVAS_DIR = path.join(CLI_DIR, 'canvas');
const CANVAS_INDEX = path.join(CANVAS_DIR, 'index.js');
const EXTENSION = path.join(__dirname, '..', '..', 'vscode', 'extension.js');

/**
 * The command table, read as source rather than by requiring it: the core's
 * in `cli/index.js`, and the Canvas module's in `cli/canvas/index.js`, which
 * `cli/index.js` registers through `cli/builtin-modules.js`.
 *
 * `cli/index.js` calls `program.parse` at the bottom of the file, so requiring
 * it in a test would run whatever command the test runner's own argv looks
 * like. Everything worth checking here is visible in the text.
 */
const coreSource = fs.readFileSync(INDEX, 'utf8');
const canvasSource = fs.readFileSync(CANVAS_INDEX, 'utf8');
const SOURCES = [
  { dir: CLI_DIR, source: coreSource },
  { dir: CANVAS_DIR, source: canvasSource },
];
const extensionSource = fs.readFileSync(EXTENSION, 'utf8');

/**
 * Every `.command('x')`, down to the bare name: `search <keyword>` is
 * `search`. A command registered on a parent held in a variable
 * (`const skills = program.command('skills')`, then `skills.command('status')`)
 * is listed by its whole path, `skills status`, the way `commandKey` names it
 * for the hooks, and the parent itself, which has no action of its own and
 * never reaches a hook, is left out.
 */
function registeredCommands() {
  return SOURCES.flatMap(({ source }) => registeredIn(source));
}

/** `registeredCommands` for one source file. */
function registeredIn(source) {
  const parents = new Map(
    [
      ...source.matchAll(
        /const (\w+) = program\s*\.command\('([^']+)'(?:,[^)]*)?\)/g,
      ),
    ].map((match) => [match[1], match[2].split(' ')[0]]),
  );
  const parentNames = new Set(parents.values());
  return [...source.matchAll(/(\w+)\s*\.command\('([^']+)'(?:,[^)]*)?\)/g)]
    .map(([, receiver, spec]) => {
      const name = spec.split(' ')[0];
      return parents.has(receiver) ? `${parents.get(receiver)} ${name}` : name;
    })
    .filter((name) => !parentNames.has(name));
}

/**
 * Every `require('./x')` the command tables resolve at load time, as the path
 * it names (a folder resolves to its `index.js`).
 */
function requiredModules() {
  return SOURCES.flatMap(({ dir, source }) =>
    [...source.matchAll(/require\('\.\/([^']+)'\)/g)].map((match) =>
      path.join(dir, match[1]),
    ),
  );
}

/**
 * Every CLI command the VS Code extension invokes, from both shapes it uses:
 * the `npx coursewright <cmd>` strings it runs in a terminal, and the argv arrays it
 * hands to `runCli`. It does not claim to catch an argv array built somewhere
 * other than its own literal.
 */
function commandsTheExtensionCalls() {
  const names = new Set();
  for (const match of extensionSource.matchAll(
    /npx coursewright ([a-z][\w-]*)/g,
  )) {
    names.add(match[1]);
  }
  for (const match of extensionSource.matchAll(/runCli\(\[\s*'([^']+)'/g)) {
    names.add(match[1]);
  }
  for (const match of extensionSource.matchAll(
    /const args = \[\s*'([^']+)'/g,
  )) {
    names.add(match[1]);
  }
  return [...names];
}

describe('the CLI command table', () => {
  it('registers every command against a module that exists', () => {
    // A command whose module was deleted is not a lint error, it is a crash on
    // the next `npx coursewright anything`: the requires run when the table is built,
    // before commander has looked at argv.
    const missing = requiredModules().filter(
      (name) =>
        !fs.existsSync(`${name}.js`) &&
        !fs.existsSync(path.join(name, 'index.js')),
    );
    assert.deepEqual(missing, []);
  });

  it('registers each command name once', () => {
    const names = registeredCommands();
    assert.deepEqual([...new Set(names)], names);
  });

  it('says of every command whether the sync state has to match', () => {
    // The one thing that keeps `COMMAND_SYNC_STATE_POLICY` from rotting into a
    // list somebody forgot. A command missing from it is guarded anyway, so
    // ignoring this failure costs a spurious refusal rather than a silent hole
    // — but the classification is a decision, and this is where it gets made.
    // A name left in the table after its command went away is the other half:
    // it reads as a promise the CLI no longer keeps.
    const registered = registeredCommands().sort();
    const classified = Object.keys(COMMAND_SYNC_STATE_POLICY).sort();
    assert.deepEqual(classified, registered);
  });

  it('says of every command whether it takes the project lock', () => {
    // The same rule for the lock table: a command missing from it takes the
    // lock anyway, but whether it should is a decision made here. The core
    // lists its own commands; Canvas hands its rows over when it registers.
    // Required here, the core table holds the core's rows alone, since no
    // module has registered in this process.
    const registered = registeredCommands().sort();
    const core = Object.keys(COMMAND_LOCK_POLICY);
    const canvas = Object.keys(CANVAS_LOCK_POLICY);
    assert.deepEqual(
      core.filter((name) => canvas.includes(name)),
      [],
      'a command classified in both tables',
    );
    assert.deepEqual([...core, ...canvas].sort(), registered);
    assert.deepEqual(canvas.sort(), registeredIn(canvasSource).sort());
  });

  it('takes the project lock only once the course check has passed', () => {
    // A command that refuses on the course check must not leave a lock behind,
    // so the lock hook has to come after it. The check is Canvas's, run from
    // the core's hook for the checks built-in modules add.
    const hooks = coreSource.indexOf('runBeforeCommandHooks(actionCommand)');
    const lock = coreSource.indexOf('lockForCommand(');
    assert.ok(hooks > 0 && lock > hooks);
    assert.match(coreSource, /\.hook\('postAction'/);
    assert.match(canvasSource, /addBeforeCommandHook\(guardSyncState\)/);
    assert.match(
      canvasSource,
      /function guardSyncState[\s\S]*guardCourseMatch\(commandKey\(command\)\)/,
    );
  });

  it('registers the built-in modules before the custom commands', () => {
    // A custom command that takes a Canvas command's name has to be caught as
    // a clash, which only works when Canvas registered first.
    const builtins = coreSource.indexOf('builtin.register(program, api)');
    const custom = coreSource.indexOf('loadCustomCommands(program');
    assert.ok(builtins > 0 && custom > builtins);
    assert.doesNotMatch(coreSource, /require\('\.\/canvas/);
  });
});

describe('-m on the four sync commands', () => {
  it('takes several modules on each, push included', () => {
    // Push took one folder name, for no reason but the reference table saying
    // so; the command itself always read a list.
    for (const name of ['sync', 'push', 'pull', 'status']) {
      const block = canvasSource
        .split(`.command('${name}'`)[1]
        .split('.action(')[0];
      assert.match(block, /'-m, --module <module\.\.\.>'/, name);
    }
  });
});

describe('--reorder', () => {
  it('is a push flag and nothing else', () => {
    // It reverts Canvas drags on purpose, so it belongs to the one command
    // that writes Canvas alone. `sync --order` already settles a contested
    // order, and `status` writes nothing it could reorder.
    const blockOf = (name) =>
      canvasSource.split(`.command('${name}'`)[1].split('.action(')[0];
    assert.match(blockOf('push'), /'--reorder',/);
    for (const name of ['sync', 'pull', 'status']) {
      assert.doesNotMatch(blockOf(name), /--reorder/, name);
    }
  });
});

describe('the VS Code extension against the CLI', () => {
  it('calls no command the CLI does not register', () => {
    // A palette entry pointing at a command that no longer exists is a runtime
    // error for the author, and nothing in the extension's own tests would see
    // it: they check extension.js against package.json, and both can agree on
    // a command that went away.
    const registered = new Set(
      registeredCommands().map((name) => name.split(' ')[0]),
    );
    const unknown = commandsTheExtensionCalls().filter(
      (name) => !registered.has(name),
    );
    assert.deepEqual(unknown, []);
  });
});
