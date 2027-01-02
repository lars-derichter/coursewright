const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Linter } = require('eslint');

const EXT_DIR = path.join(__dirname, '..', '..', 'vscode');

/**
 * Which files of the extension may start a process, with what, and why each
 * may. A folder an author opens can come from somebody else, so nothing it
 * holds may start a program of its choosing, and a file that is not here goes
 * through one that is: `runCli` for a run without a terminal, `runInTerminal`
 * for one the author watches. A new entry needs a reason of its own, and the
 * answers the others give: what it does in a workspace that is not trusted,
 * and how a value the author or the course wrote reaches the command line.
 */
const MAY_START = {
  // The CLI of the project, by argv and without a shell, once the workspace is
  // trusted.
  'runner.js': ['execFile', "require('child_process')"],
  // `node --version` of the program `coursewright.nodePath` or PATH names,
  // before the runner uses it. The runner hands it `child_process`.
  'helpers.js': ['execFile'],
  // The pool every streaming command runs in, with its values quoted for the
  // shell, once the workspace is trusted.
  'terminal.js': ['createTerminal', 'sendText'],
  // The preview's own terminal, which stays open beside the pool, and the
  // browser on the address of the server it started itself.
  'commands/preview.js': ['createTerminal', 'openExternal', 'sendText'],
  // The browser, on a web address and nothing else: the system's handler
  // starts a program for a `file:` address as readily. `isWebUrl` holds both
  // what `.env` gives for Canvas and the `external_url` of an item to http
  // and https before either is opened.
  'commands/canvas.js': ['openExternal'],
};

/** Modules that start a process, or hand out what does. */
const STARTING_MODULES = new Set([
  'child_process',
  'cluster',
  'module',
  'node-pty',
  'vm',
  'worker_threads',
]);

/**
 * Names that start a process on whatever they are called on: the functions of
 * `child_process` (`exec` aside, which a regular expression has too, and has
 * a rule of its own below), what Node.js has to load native code or to run a
 * text as code, and what the editor has for it. Any mention counts, a call or
 * not, because a function can be passed on.
 */
const STARTING_NAMES = new Set([
  'CustomExecution',
  'Function',
  'ProcessExecution',
  'ShellExecution',
  '_linkedBinding',
  'binding',
  'createTerminal',
  'dlopen',
  'eval',
  'execFile',
  'execFileSync',
  'execSync',
  'execve',
  'executeTask',
  'fork',
  'getBuiltinModule',
  'openExternal',
  'registerTaskProvider',
  'registerTerminalProfileProvider',
  'sendText',
  'spawn',
  'spawnSync',
  'startDebugging',
]);

/**
 * Commands of the editor that run something in a terminal, a task or a
 * debugger, or install an extension, which is a program as well.
 */
const STARTING_COMMAND = /terminal|tasks?\b|debug|(?<!un)installExtension/i;

/** What `child_process` is called where the extension holds it. */
const PROCESS_MODULE = /^(?:cp|child_?process)$/i;

/**
 * What a file names that starts a process, sorted, each once.
 *
 * A reading of the syntax, so it stops the start nobody meant and not the one
 * somebody hides: a name put together at run time (`cp['ex' + 'ec']`), the
 * module under another name than `PROCESS_MODULE` has, and the address
 * `openExternal` is given are past it. Those are for whoever reads the change.
 */
function startsIn(source, name = 'sample.js') {
  const found = new Set();
  const requireOf = (node, argument) => {
    // A name made at run time could be any of them.
    if (argument?.type !== 'Literal') found.add('require of an expression');
    else if (STARTING_MODULES.has(String(argument.value).replace(/^node:/, '')))
      found.add(`require('${argument.value}')`);
  };
  const messages = new Linter().verify(
    source,
    {
      plugins: {
        starts: {
          rules: {
            capture: {
              create: () => ({
                CallExpression(node) {
                  const { callee } = node;
                  const called = callee.property?.name ?? callee.name;
                  if (called === 'require') requireOf(node, node.arguments[0]);
                  if (called === 'executeCommand') {
                    const [command] = node.arguments;
                    if (command?.type !== 'Literal')
                      found.add('executeCommand of an expression');
                    else if (STARTING_COMMAND.test(command.value))
                      found.add(`executeCommand('${command.value}')`);
                  }
                },
                ImportExpression(node) {
                  requireOf(node, node.source);
                },
                Identifier(node) {
                  if (STARTING_NAMES.has(node.name)) found.add(node.name);
                  const { parent } = node;
                  const isProperty =
                    parent.type === 'MemberExpression' &&
                    parent.property === node &&
                    !parent.computed;
                  // `const load = require`, `require.call(…)`: the name
                  // that reaches it can be any, so the function itself
                  // may only be called where it stands.
                  if (
                    node.name === 'require' &&
                    !(
                      parent.type === 'CallExpression' && parent.callee === node
                    ) &&
                    !(
                      isProperty &&
                      parent.parent.type === 'CallExpression' &&
                      parent.parent.callee === parent
                    )
                  ) {
                    found.add('require handed on');
                  }
                  // `exec` starts a shell. A regular expression has an
                  // `exec` too, so it counts by itself (`const { exec } =`,
                  // `exec(…)`) and on what holds the module (`cp.exec`).
                  if (
                    node.name === 'exec' &&
                    (!isProperty ||
                      PROCESS_MODULE.test(
                        parent.object.name ??
                          parent.object.property?.name ??
                          '',
                      ))
                  ) {
                    found.add('exec');
                  }
                },
                // `vscode.window['createTerminal']`
                Literal(node) {
                  if (STARTING_NAMES.has(node.value)) found.add(node.value);
                },
              }),
            },
          },
        },
      },
      languageOptions: { sourceType: 'commonjs', ecmaVersion: 'latest' },
      linterOptions: { reportUnusedDisableDirectives: 'off' },
      rules: { 'starts/capture': 'error' },
    },
    { allowInlineConfig: false },
  );
  assert.deepEqual(messages, [], `${name} could not be read`);
  return [...found].sort();
}

/** Every source of the extension, by its path under `vscode/`. */
function sources() {
  return fs
    .readdirSync(EXT_DIR, { recursive: true })
    .map((file) => file.split(path.sep).join('/'))
    .filter(
      (file) => /\.[cm]?js$/.test(file) && !/(^|\/)node_modules\//.test(file),
    )
    .sort();
}

describe('VS Code extension: which files may start a process', () => {
  it('starts one in the files of the list, and nowhere else', () => {
    const found = {};
    for (const file of sources()) {
      const starts = startsIn(
        fs.readFileSync(path.join(EXT_DIR, file), 'utf8'),
        file,
      );
      if (starts.length > 0) found[file] = starts;
    }
    assert.deepEqual(
      found,
      MAY_START,
      'a file of vscode/ starts a process in a way this test does not list: go through runCli or runInTerminal, or add it to MAY_START with the reason',
    );
  });

  it('reads the files in the folders too', () => {
    assert.ok(sources().includes('commands/preview.js'));
    assert.ok(sources().includes('extension.js'));
  });

  const cases = {
    "const cp = require('node:child_process');": [
      "require('node:child_process')",
    ],
    "import('child_process');": ["require('child_process')"],
    "require('child_' + 'process');": ['require of an expression'],
    "process.getBuiltinModule('child_process');": ['getBuiltinModule'],
    'const { spawn: start } = tools;': ['spawn'],
    "vscode.window['createTerminal']();": ['createTerminal'],
    'terminal.sendText(line);': ['sendText'],
    'vscode.tasks.executeTask(task);': ['executeTask'],
    "vscode.commands.executeCommand('workbench.action.terminal.sendSequence', x);":
      ["executeCommand('workbench.action.terminal.sendSequence')"],
    'vscode.commands.executeCommand(name);': [
      'executeCommand of an expression',
    ],
    "vscode.commands.executeCommand('workbench.extensions.installExtension', id);":
      ["executeCommand('workbench.extensions.installExtension')"],
    // The function under another name, which then takes any module.
    "const load = require; load('child_process');": ['require handed on'],
    "require.call(null, 'child_process');": ['require handed on'],
    "[require].map((load) => load('child_process'));": ['require handed on'],
    "module.require('child_process');": ["require('child_process')"],
    // A shell, from the module or taken out of it.
    'cp.exec(line);': ['exec'],
    'options.childProcess.exec(line);': ['exec'],
    'const { exec } = tools; exec(line);': ['exec'],
    // Native code, and a text run as code.
    "process.binding('spawn_sync');": ['binding'],
    'process.dlopen(module, file);': ['dlopen'],
    'eval(text);': ['eval'],
    "new Function('return process')();": ['Function'],
    // The system's handler for an address, and a task.
    'vscode.env.openExternal(uri);': ['openExternal'],
    'new vscode.ShellExecution(line);': ['ShellExecution'],
    // `require.resolve` loads nothing and counts all the same: the extension
    // has no use for it, and the rule stays one line.
    "const resolved = require.resolve('./helpers');": ['require handed on'],
    // What is none of it.
    "const fs = require('fs'); /a/.exec(text); pattern.exec(text);": [],
    "vscode.commands.executeCommand('workbench.extensions.uninstallExtension', id);":
      [],
    "vscode.commands.executeCommand('setContext', 'a', true); // spawn": [],
  };
  for (const [source, expected] of Object.entries(cases)) {
    it(`reads ${source}`, () => {
      assert.deepEqual(startsIn(source), expected);
    });
  }
});
