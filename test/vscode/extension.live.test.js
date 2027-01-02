const {
  describe,
  it,
  before,
  after,
  beforeEach,
  afterEach,
} = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');
const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');
const http = require('http');

/**
 * The extension, executed rather than read.
 *
 * `test/vscode/extension.test.js` matches patterns against the extension's
 * source as text, because it requires `vscode` and cannot be loaded outside the
 * host. That catches a line going missing and nothing else: changing
 * `if (!cliPath)` to `if (cliPath === undefined)` leaves every assertion there
 * green while sending `null` into execFile. This file loads the real
 * `extension.js` against a stub `vscode` and a stub `child_process`, calls
 * `activate`, and drives the runner and the command handlers end to end.
 *
 * It began as the silent runner's own test, and the name said so. It outgrew
 * that: `activate()` hands out its command handlers here, so the preview, the
 * new-item flow and the TOC export are driven through the same stub, and the
 * file is now the executed half of the extension's coverage rather than one
 * function's.
 *
 * What it is not: proof that the extension works in VS Code. The stub is this
 * project's model of the host, not the host, and a behaviour VS Code has that
 * the stub does not is invisible here — an extension-host smoke test
 * (`@vscode/test-electron`) is a different and still-open job. What it does
 * prove is that the extension's own logic runs: the queue, the refusal, the
 * spawn options, the reporting, what happens when reporting fails, and what
 * each driven handler actually asks for and sends.
 *
 * The stub covers what `activate()` touches today. When the extension starts
 * touching more of the API, this file fails with a TypeError naming the member
 * — loudly, in the suite, rather than in a course author's window.
 */

const EXT_DIR = path.join(__dirname, '..', '..', 'vscode');

// Node built-ins only, so it loads outside the host; the spawn test asks it
// which node the runner should have found.
const { findNodeOnPath } = require(path.join(EXT_DIR, 'helpers.js'));

/** The manifest, which is what the palette offers and therefore what has to work. */
const packageJson = JSON.parse(
  fs.readFileSync(path.join(EXT_DIR, 'package.json'), 'utf8'),
);

/** Everything the extension told the host about, in order. */
let events = [];
let progressOpen = 0;
let progressPeak = 0;

/** Every execFile call the runner made, with the options it passed. */
let spawns = [];

/** Every `node --version` the runner asked, and what the stub answers. */
let versionChecks = [];
let nodeVersion = 'v26.13.0\n';

/**
 * The command handlers `activate` registered, by id. The palette and the menus
 * are the only callers in the host; here they are what lets a test invoke one.
 */
let registered = {};

/**
 * What the viewer clicks. A stub that always answered `undefined` made
 * `if (choice === 'Show Log') outputChannel.show()` dead code: rewriting the
 * comparison to a string nothing matches passed the whole suite. Tests that
 * care set the answer for the kind of message they expect.
 *
 * `quickPick` is the same problem one step earlier: a command that gives up at
 * its first question never reaches the work it exists to do, so everything past
 * that question is unpinned. It is handed the items the command offered and
 * returns the one that was picked, or undefined to dismiss. `inputBox` does the
 * same for a typed answer, and is handed the options, `validateInput`
 * included — the host runs that function, so a test that wants to know whether
 * a box really validates has to run it too.
 */
let answers = {};

/** The workspace's settings, keyed `section.key`, as `getConfiguration` reads them. */
let settings = {};

/**
 * What the next child does: a test sets this to
 * `(args) => ({ delayMs, err, stdout, stderr })`, or takes over `cp.execFile`
 * outright for the shapes a plan cannot express.
 */
let plan = () => ({ stdout: 'ok\n' });

const disposable = () => ({ dispose() {} });

const vscodeStub = {
  ProgressLocation: { SourceControl: 1, Window: 10, Notification: 15 },
  EventEmitter: class {
    constructor() {
      this._listeners = [];
      this.event = (fn) => {
        this._listeners.push(fn);
        return disposable();
      };
    }
    fire(value) {
      for (const fn of this._listeners) fn(value);
    }
    dispose() {}
  },
  Uri: { parse: (s) => ({ fsPath: s }), file: (s) => ({ fsPath: s }) },
  RelativePattern: class {
    constructor(base, pattern) {
      this.base = base;
      this.pattern = pattern;
    }
  },
  TreeItem: class {
    constructor(label, collapsibleState) {
      this.label = label;
      this.collapsibleState = collapsibleState;
    }
  },
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  ThemeIcon: class {
    constructor(id) {
      this.id = id;
    }
  },
  DataTransferItem: class {
    constructor(value) {
      this.value = value;
    }
  },
  window: {
    createOutputChannel: () => ({
      appendLine: (line) => events.push({ kind: 'log', text: String(line) }),
      show: () => events.push({ kind: 'channel.show' }),
      dispose() {},
    }),
    // `reveal` is recorded by the row's id, which is its path: what a test
    // can check without holding the element the provider built.
    createTreeView: () => ({
      reveal: (element, options) => {
        events.push({ kind: 'reveal', id: element.id, options });
        return Promise.resolve();
      },
      dispose() {},
    }),
    showTextDocument: (doc) => {
      events.push({ kind: 'document.show', fileName: doc.fileName });
      return Promise.resolve();
    },
    createTerminal: (options = {}) => {
      // `cwd` is recorded, not just the name: it is the only observable the
      // workspace root reaches from the terminal module, so it is what says
      // whether that module was handed a root at all.
      events.push({
        kind: 'terminal.create',
        name: options.name,
        cwd: options.cwd,
      });
      return {
        name: options.name,
        show: () => events.push({ kind: 'terminal.show', name: options.name }),
        sendText: (text) =>
          events.push({ kind: 'terminal.send', name: options.name, text }),
        dispose() {},
      };
    },
    terminals: [],
    showErrorMessage: (text, ...items) => {
      events.push({ kind: 'error', text, items });
      return Promise.resolve(answers.error);
    },
    showWarningMessage: (text, ...items) => {
      events.push({ kind: 'warning', text, items });
      return Promise.resolve(answers.warning);
    },
    showInformationMessage: (text, ...items) => {
      events.push({ kind: 'info', text, items });
      return Promise.resolve(answers.info);
    },
    setStatusBarMessage: (text) => {
      events.push({ kind: 'status', text });
      return disposable();
    },
    withProgress: (options, task) => {
      progressOpen++;
      progressPeak = Math.max(progressPeak, progressOpen);
      // Recorded before the task runs, so the order of the events is the order
      // they happened in; `done` is attached after, for the callers that fire
      // one of these and do not await it.
      const event = { kind: 'progress', ...options };
      events.push(event);
      event.done = Promise.resolve(task({ report() {} })).then(
        (value) => {
          progressOpen--;
          return value;
        },
        (error) => {
          progressOpen--;
          throw error;
        },
      );
      return event.done;
    },
    showQuickPick: (items, options) => {
      events.push({ kind: 'quickpick', items, options });
      return Promise.resolve(
        answers.quickPick ? answers.quickPick(items, options) : undefined,
      );
    },
    showInputBox: (options) => {
      events.push({ kind: 'inputbox', options });
      return Promise.resolve(
        answers.inputBox ? answers.inputBox(options) : undefined,
      );
    },
    activeTextEditor: undefined,
    onDidCloseTerminal: () => disposable(),
    onDidStartTerminalShellExecution: () => disposable(),
    onDidEndTerminalShellExecution: () => disposable(),
    onDidChangeTerminalShellIntegration: () => disposable(),
  },
  workspace: {
    workspaceFolders: undefined, // set in `before`, once the temp root exists
    getConfiguration: (section) => ({
      get: (key, fallback) => {
        const value = settings[`${section}.${key}`];
        return value === undefined ? fallback : value;
      },
      inspect: (key) => ({ globalValue: settings[`${section}.${key}`] }),
    }),
    isTrusted: true,
    createFileSystemWatcher: () => ({
      onDidCreate: () => disposable(),
      onDidDelete: () => disposable(),
      onDidChange: () => disposable(),
      dispose() {},
    }),
    textDocuments: [],
    openTextDocument: (target) =>
      Promise.resolve({ fileName: typeof target === 'string' ? target : '' }),
  },
  commands: {
    registerCommand: (id, handler) => {
      registered[id] = handler;
      return disposable();
    },
    executeCommand: (...args) => {
      events.push({ kind: 'command', args });
      return Promise.resolve();
    },
  },
  extensions: { getExtension: () => undefined },
  env: {
    shell: '/bin/bash',
    openExternal: (uri) => {
      events.push({ kind: 'open', uri });
      return Promise.resolve(true);
    },
  },
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const of = (kind) => events.filter((event) => event.kind === kind);

/**
 * The child every test starts from: it does what `plan` says. Reinstalled
 * before each test, because a test that needs a shape `plan` cannot express
 * replaces `cp.execFile` outright, and the next test must not inherit it.
 */
function installExecFileStub() {
  cp.execFile = (file, args, options, callback) => {
    // The runner's `node --version` check, before its first CLI run: answered
    // from `nodeVersion` and kept out of `spawns`, which are CLI runs.
    if (args.length === 1 && args[0] === '--version') {
      versionChecks.push({ file, args, options });
      setTimeout(() => callback(null, nodeVersion, ''), 0);
      return { pid: 1 };
    }
    spawns.push({ file, args, options });
    const scripted = plan(args, options);
    setTimeout(
      () =>
        callback(
          scripted.err || null,
          scripted.stdout === undefined ? '' : scripted.stdout,
          scripted.stderr || '',
        ),
      scripted.delayMs || 0,
    );
    return { pid: 1 };
  };
}

describe('VS Code extension: activated, and run', () => {
  let workspace;
  let extension;
  let runCli;
  let treeProvider;
  let runner;
  let realExecFile;
  let realHttpGet;
  let realResolve;
  let unhandled;
  let collectUnhandled;

  before(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-runner-'));
    fs.mkdirSync(path.join(workspace, 'cli'));
    fs.mkdirSync(path.join(workspace, 'course'));
    fs.writeFileSync(path.join(workspace, 'cli', 'index.js'), '', 'utf8');
    // The floor the runner checks `node --version` against.
    fs.writeFileSync(
      path.join(workspace, 'package.json'),
      JSON.stringify({ engines: { node: '>=24.0.0' } }),
      'utf8',
    );
    vscodeStub.workspace.workspaceFolders = [{ uri: { fsPath: workspace } }];

    // `require('vscode')` has nothing to resolve to outside the host, so it is
    // pointed at the stub before anything that requires it is loaded.
    realResolve = Module._resolveFilename;
    Module._resolveFilename = function (request, ...rest) {
      if (request === 'vscode') return 'vscode-stub';
      return realResolve.call(this, request, ...rest);
    };
    require.cache['vscode-stub'] = {
      id: 'vscode-stub',
      filename: 'vscode-stub',
      loaded: true,
      exports: vscodeStub,
    };

    realExecFile = cp.execFile;
    realHttpGet = http.get;
    installExecFileStub();

    // The extension hands runCli to the tree provider; that is the only place
    // it leaves the module, so it is where the tests pick it up.
    const providerModule = require(path.join(EXT_DIR, 'CourseTreeProvider.js'));
    const RealProvider = providerModule.CourseTreeProvider;
    providerModule.CourseTreeProvider = class extends RealProvider {
      constructor(root, actions) {
        super(root, actions);
        runCli = actions.runCli;
        treeProvider = this;
      }
    };

    extension = require(path.join(EXT_DIR, 'extension.js'));
    extension.activate({ subscriptions: [] });
    assert.ok(runCli, 'activate() must hand runCli to the tree provider');
    runner = require(path.join(EXT_DIR, 'runner.js'));

    // Deliberate, and it has a cost worth naming: while this listener is
    // installed, node --test no longer fails the process on an unhandled
    // rejection anywhere in this file. The tests that care assert `unhandled`
    // themselves, and `after` puts the default behaviour back.
    unhandled = [];
    collectUnhandled = (reason) => unhandled.push(reason);
    process.on('unhandledRejection', collectUnhandled);
  });

  after(() => {
    process.off('unhandledRejection', collectUnhandled);
    cp.execFile = realExecFile;
    http.get = realHttpGet;
    Module._resolveFilename = realResolve;
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  beforeEach(async () => {
    events = [];
    spawns = [];
    versionChecks = [];
    nodeVersion = 'v26.13.0\n';
    progressOpen = 0;
    progressPeak = 0;
    plan = () => ({ stdout: 'ok\n' });
    answers = {};
    settings = {};
    unhandled.length = 0;
    http.get = realHttpGet;
    installExecFileStub();
    // Resolve the runner's `node` once under the default stub, so a test that
    // takes over `cp.execFile` outright sees only the CLI run it is about.
    runner._forgetCliNode();
    await runCli(['validate']);
    events = [];
    spawns = [];
    versionChecks = [];
  });

  // The preview polls for two minutes before it gives up, and it is fired
  // without being awaited. A test that starts one and then fails an assertion
  // would leave that loop running long after the suite has finished — a
  // regression would look like a hung suite instead of a red one. Answering
  // whatever it polls ends the loop at its next tick, whatever the test did.
  afterEach(async () => {
    const outstanding = of('progress').map((event) => event.done);
    if (outstanding.length === 0) return;
    // Any answer the probe can classify ends the loop: an empty 200 is
    // 'foreign', which stops the poll with the port-conflict message.
    http.get = (url, callback) => {
      const handlers = {};
      const res = {
        statusCode: 200,
        setEncoding() {},
        destroy() {},
        resume() {},
        on(name, fn) {
          handlers[name] = fn;
          return res;
        },
      };
      callback(res);
      if (handlers.end) handlers.end();
      return { on() {}, setTimeout() {}, destroy() {} };
    };
    await Promise.all(outstanding.map((done) => done.catch(() => {})));
  });

  it('prefills a palette rename with the title, and ignores an unchanged one', async () => {
    const dir = path.join(workspace, 'course', '07-rename');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, '03-loops.md');
    fs.writeFileSync(file, '---\ntitle: For Loops\n---\n\nBody.\n');
    try {
      // A row with no label is the palette's case once the item is picked.
      answers.inputBox = (options) => options.value;
      await registered['coursewright.renameItem']({ filePath: file });
      assert.equal(of('inputbox')[0].options.value, 'For Loops');
      assert.deepEqual(spawns, [], 'Enter on the default renames nothing');

      answers.inputBox = () => 'While Loops';
      await registered['coursewright.renameItem']({ filePath: file });
      assert.equal(spawns.length, 1);
      assert.deepEqual(spawns[0].args.slice(1), [
        'rename-item',
        '--path',
        file,
        '--name',
        'While Loops',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('Split Item at Cursor', () => {
    const editorFor = (file, { saves = true, stillDirty = false } = {}) => ({
      document: {
        fileName: file,
        uri: { scheme: 'file', fsPath: file },
        isDirty: true,
        save() {
          events.push({ kind: 'save' });
          if (saves && !stillDirty) this.isDirty = false;
          return Promise.resolve(saves);
        },
      },
      selection: { active: { line: 4 } },
    });

    let file;
    beforeEach(() => {
      file = path.join(workspace, 'course', '07-split', '01-page.md');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '---\ntitle: Page\n---\n\nA\n\nB\n');
    });

    afterEach(() => {
      vscodeStub.window.activeTextEditor = undefined;
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    });

    it('splits after a successful save', async () => {
      vscodeStub.window.activeTextEditor = editorFor(file);
      await registered['coursewright.splitItem']();
      assert.equal(of('save').length, 1);
      assert.deepEqual(spawns[0].args.slice(1), [
        'split-item',
        '--file',
        file,
        '--line',
        '5',
      ]);
    });

    it('stops when the save fails', async () => {
      vscodeStub.window.activeTextEditor = editorFor(file, { saves: false });
      await registered['coursewright.splitItem']();
      assert.deepEqual(spawns, []);
      assert.match(of('error')[0].text, /Could not save 01-page\.md/);
    });

    it('stops when the document is still dirty after saving', async () => {
      vscodeStub.window.activeTextEditor = editorFor(file, {
        stillDirty: true,
      });
      await registered['coursewright.splitItem']();
      assert.deepEqual(spawns, []);
      assert.equal(of('error').length, 1);
    });

    it('refuses a markdown file that is not a course item', async () => {
      const asset = path.join(path.dirname(file), '_files', 'pack.md');
      fs.mkdirSync(path.dirname(asset), { recursive: true });
      fs.writeFileSync(asset, '# Pack\n');
      vscodeStub.window.activeTextEditor = editorFor(asset);
      await registered['coursewright.splitItem']();
      assert.deepEqual(spawns, []);
      assert.deepEqual(of('save'), [], 'nothing is saved for a refused split');
      assert.match(of('error')[0].text, /course item/);
    });
  });

  describe('merge source and the delete confirmations', () => {
    const dir = () => path.join(workspace, 'course', '09-merge');
    const source = () => path.join(dir(), '01-source.md');
    const target = () => path.join(dir(), '02-target.md');
    const contextKeys = () =>
      of('command')
        .filter((e) => e.args[0] === 'setContext')
        .map((e) => e.args.slice(1));

    // The confirmations mention Canvas only in a course that uses it, so each
    // test here starts in one: a sync file, which settles the rule whatever
    // the shell's environment holds. The test that wants a course without
    // Canvas takes it away and clears the three variables itself.
    const syncFile = () => path.join(workspace, '.canvas-sync.json');

    beforeEach(() => {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(source(), '---\ntitle: Source Page\n---\n');
      fs.writeFileSync(target(), '---\ntitle: Target Page\n---\n');
      fs.writeFileSync(syncFile(), '{}\n');
    });

    afterEach(async () => {
      // Leave no source armed for the next test.
      await registered['coursewright.mergeClearSource']();
      fs.rmSync(dir(), { recursive: true, force: true });
      fs.rmSync(syncFile(), { force: true });
    });

    it('confirms a merge by title, and says Canvas waits for a push', async () => {
      await registered['coursewright.mergeSetSource']({ filePath: source() });
      answers.warning = 'Merge';
      await registered['coursewright.mergeWithSource']({ filePath: target() });
      const [modal] = of('warning');
      assert.equal(modal.text, 'Merge "Source Page" into "Target Page"?');
      assert.equal(modal.items[0].modal, true);
      assert.match(modal.items[0].detail, /Keeps "Target Page"/);
      assert.match(modal.items[0].detail, /Removes "Source Page"/);
      assert.match(modal.items[0].detail, /next push/);
      assert.equal(spawns.length, 1);
      assert.deepEqual(contextKeys().at(-1), [
        'coursewright.mergeSourceSet',
        false,
      ]);
    });

    it('refuses to merge the source into itself, before the confirmation', async () => {
      // The menu offers Merge with Source on the source's own row too, and the
      // CLI refuses such a merge, which used to come after the confirmation.
      await registered['coursewright.mergeSetSource']({ filePath: source() });
      events = [];
      answers.warning = 'Merge';
      await registered['coursewright.mergeWithSource']({ filePath: source() });
      assert.deepEqual(of('warning'), [], 'nothing to confirm');
      assert.deepEqual(spawns, []);
      assert.deepEqual(
        of('error').map(({ text }) => text),
        [
          'Coursewright: "Source Page" is the merge source itself. Right-click another item to merge it into, or run "Coursewright: Clear Merge Source" to cancel.',
        ],
      );
      // The source stays set, for the item it was meant for.
      assert.deepEqual(contextKeys(), []);
      await registered['coursewright.mergeWithSource']({ filePath: target() });
      assert.equal(of('warning').length, 1);
      assert.deepEqual(spawns[0].args.slice(1), [
        'merge-items',
        '--source',
        source(),
        '--target',
        target(),
        '--yes',
      ]);
    });

    it('drops a source that was deleted, on the next tree refresh', async () => {
      await registered['coursewright.mergeSetSource']({ filePath: source() });
      fs.rmSync(source());
      await registered['coursewright.refreshTree']();
      assert.deepEqual(contextKeys().at(-1), [
        'coursewright.mergeSourceSet',
        false,
      ]);
      assert.match(
        of('info').at(-1).text,
        /Merge source cleared: 01-source\.md/,
      );
      // A refresh with nothing armed says nothing.
      events = [];
      await registered['coursewright.refreshTree']();
      assert.deepEqual(of('info'), []);
    });

    it('drops a source that vanished before any refresh, and merges nothing', async () => {
      await registered['coursewright.mergeSetSource']({ filePath: source() });
      fs.rmSync(source());
      await registered['coursewright.mergeWithSource']({ filePath: target() });
      assert.deepEqual(
        of('warning'),
        [],
        'no modal for a merge that cannot run',
      );
      assert.deepEqual(spawns, []);
      assert.deepEqual(contextKeys().at(-1), [
        'coursewright.mergeSourceSet',
        false,
      ]);
    });

    it('clears an armed source on request', async () => {
      await registered['coursewright.mergeSetSource']({ filePath: source() });
      await registered['coursewright.mergeClearSource']();
      assert.deepEqual(contextKeys().at(-1), [
        'coursewright.mergeSourceSet',
        false,
      ]);
      await registered['coursewright.mergeWithSource']({ filePath: target() });
      assert.deepEqual(spawns, [], 'nothing is left to merge from');
    });

    it('lists items in the palette pick by title, filterable by file name', async () => {
      // No tree row, so Delete Item asks: the module first, then the item.
      answers.quickPick = (items) =>
        items.find((item) => item.folder === '09-merge') ||
        items.find((item) => item.description === '02-target.md');
      await registered['coursewright.deleteItem']();
      const [, itemPick] = of('quickpick');
      assert.deepEqual(
        itemPick.items.map((item) => [item.label, item.description]),
        [
          ['Source Page', '01-source.md'],
          ['Target Page', '02-target.md'],
        ],
      );
      assert.equal(itemPick.options.matchOnDescription, true);
      assert.equal(of('warning')[0].text, 'Delete "Target Page"?');
    });

    /** Answer each pick of Merge Items with the next of these descriptions. */
    const pickInTurn = (...descriptions) => {
      answers.quickPick = (items) => {
        const wanted = descriptions.shift();
        return items.find((item) => item.description.startsWith(wanted));
      };
    };
    const offered = () =>
      of('quickpick').map((pick) => pick.items.map((i) => i.description));

    it('offers every item but the source to merge into', async () => {
      pickInTurn('09-merge', '01-source.md', '09-merge', '02-target.md');
      answers.warning = 'Merge';
      await registered['coursewright.mergeItems']();
      const picks = offered();
      assert.deepEqual(picks[1], ['01-source.md', '02-target.md']);
      assert.deepEqual(picks[3], ['02-target.md']);
      assert.deepEqual(spawns[0].args.slice(1), [
        'merge-items',
        '--source',
        source(),
        '--target',
        target(),
        '--yes',
      ]);
    });

    it('offers every other item of a subsection, and the same name elsewhere', async () => {
      const sub = path.join(dir(), '03-sub');
      fs.mkdirSync(sub);
      for (const name of ['01-source.md', '02-target.md']) {
        fs.writeFileSync(path.join(sub, name), '---\ntitle: In Sub\n---\n');
      }
      pickInTurn('09-merge', '03-sub', '01-source.md', '09-merge', '03-sub');
      await registered['coursewright.mergeItems']();
      const picks = offered();
      assert.deepEqual(picks[2], ['01-source.md', '02-target.md']);
      assert.deepEqual(picks[4], [
        '01-source.md',
        '02-target.md',
        '03-sub · subsection',
      ]);
      assert.deepEqual(picks[5], ['02-target.md']);
    });

    it('offers markdown files alone to merge, which is all the CLI merges', async () => {
      // A file that is not markdown and a subsection as an item both ended in
      // "Both files must be markdown (.md) files", after the confirmation.
      const sub = path.join(dir(), '03-sub');
      const files = path.join(dir(), '05-files');
      fs.mkdirSync(sub);
      fs.mkdirSync(files);
      fs.writeFileSync(path.join(sub, '01-in.md'), '---\ntitle: In Sub\n---\n');
      fs.writeFileSync(path.join(sub, '02-handout.pdf'), '');
      fs.writeFileSync(path.join(dir(), '04-slides.pdf'), '');
      fs.writeFileSync(path.join(files, '01-sheet.pdf'), '');
      const inModule = [
        '01-source.md',
        '02-target.md',
        '03-sub · subsection',
        '05-files · subsection',
      ];

      // The source from a subsection, then a folder without markdown for the
      // target.
      pickInTurn('09-merge', '03-sub', '01-in.md', '09-merge', '05-files');
      await registered['coursewright.mergeItems']();
      let picks = offered();
      assert.deepEqual(picks[1], inModule);
      assert.deepEqual(picks[2], ['01-in.md']);
      assert.deepEqual(picks[4], inModule);
      assert.equal(picks.length, 5);
      assert.deepEqual(
        of('error').map(({ text }) => text),
        [
          'Coursewright: There is nothing to merge "In Sub" with there: that folder holds no other markdown file.',
        ],
      );

      // The same folder for the source.
      events = [];
      pickInTurn('09-merge', '05-files');
      await registered['coursewright.mergeItems']();
      assert.equal(offered().length, 2);
      assert.deepEqual(
        of('error').map(({ text }) => text),
        ['Coursewright: There is no markdown file to merge in that folder.'],
      );
      assert.deepEqual(of('warning'), [], 'no confirmation');
      assert.deepEqual(spawns, []);

      // Every other command still lists all of it, the subsection as an item
      // included.
      events = [];
      pickInTurn('09-merge', '03-sub');
      await registered['coursewright.renameItem']();
      picks = offered();
      assert.deepEqual(picks[1], [
        '01-source.md',
        '02-target.md',
        '03-sub · subsection',
        '04-slides.pdf',
        '05-files · subsection',
      ]);
      assert.deepEqual(picks[2], ['03-sub', '01-in.md', '02-handout.pdf']);
    });

    it('says so when the source is the only item there, and asks no more', async () => {
      const sub = path.join(dir(), '03-sub');
      fs.mkdirSync(sub);
      fs.writeFileSync(path.join(sub, '01-only.md'), '---\ntitle: Only\n---\n');
      const alone = path.join(workspace, 'course', '08-alone');
      fs.mkdirSync(alone);
      fs.writeFileSync(
        path.join(alone, '01-only.md'),
        '---\ntitle: Only\n---\n',
      );
      try {
        for (const [count, ...picks] of [
          [3, '08-alone', '01-only.md', '08-alone'],
          [5, '09-merge', '03-sub', '01-only.md', '09-merge', '03-sub'],
        ]) {
          events = [];
          pickInTurn(...picks);
          await registered['coursewright.mergeItems']();
          assert.equal(of('quickpick').length, count);
          assert.deepEqual(
            of('error').map(({ text }) => text),
            [
              'Coursewright: There is nothing to merge "Only" with there: that folder holds no other markdown file.',
            ],
          );
          assert.deepEqual(of('warning'), [], 'no confirmation');
        }
        assert.deepEqual(spawns, []);
      } finally {
        fs.rmSync(alone, { recursive: true, force: true });
      }
    });

    it('confirms deleting an item by title and place', async () => {
      fs.writeFileSync(
        path.join(dir(), '_category_.json'),
        JSON.stringify({ label: 'Merging' }),
      );
      await registered['coursewright.deleteItem']({ filePath: target() });
      const [modal] = of('warning');
      assert.equal(modal.text, 'Delete "Target Page"?');
      assert.match(
        modal.items[0].detail,
        /^Removes course\/09-merge\/02-target\.md from Merging;/,
      );
      assert.deepEqual(spawns, [], 'dismissed, so nothing is deleted');
    });

    it('confirms deleting a module by its label', async () => {
      fs.writeFileSync(
        path.join(dir(), '_category_.json'),
        JSON.stringify({ label: 'Merging' }),
      );
      await registered['coursewright.deleteModule']({
        contextValue: 'module',
        moduleFolderName: '09-merge',
      });
      const [modal] = of('warning');
      assert.equal(
        modal.text,
        'Delete the module "Merging" and all its contents?',
      );
      assert.match(modal.items[0].detail, /course\/09-merge\//);
      assert.match(modal.items[0].detail, /prune/);
    });

    it('says nothing about Canvas in a course that does not use it', async () => {
      fs.rmSync(syncFile());
      const keys = ['CANVAS_API_URL', 'CANVAS_API_TOKEN', 'CANVAS_COURSE_ID'];
      const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
      for (const key of keys) delete process.env[key];
      try {
        await registered['coursewright.deleteItem']({ filePath: target() });
        await registered['coursewright.deleteModule']({
          contextValue: 'module',
          moduleFolderName: '09-merge',
        });
        await registered['coursewright.mergeSetSource']({ filePath: source() });
        await registered['coursewright.mergeWithSource']({
          filePath: target(),
        });
      } finally {
        for (const key of keys) {
          if (saved[key] === undefined) delete process.env[key];
          else process.env[key] = saved[key];
        }
      }
      const modals = of('warning');
      assert.equal(modals.length, 3);
      for (const modal of modals) {
        assert.equal(modal.items[0].modal, true);
        assert.doesNotMatch(modal.items[0].detail, /Canvas|push|prune/);
      }
      assert.deepEqual(spawns, [], 'dismissed, so nothing is changed');
    });
  });

  describe('Publish and Unpublish', () => {
    const at = (...names) => path.join(workspace, 'course', ...names);
    const page = (name) => ({ filePath: at('01-a', name) });
    const module = () => ({
      folderPath: at('01-a'),
      contextValue: 'module',
    });
    const subsection = () => ({
      folderPath: at('01-a', '03-sub'),
      contextValue: 'subheader',
    });
    const ran = () => spawns.map((spawn) => spawn.args.slice(1));
    const engine = () => path.join(workspace, 'cli', 'publish.js');

    /** An editor with unsaved changes, and whether saving it succeeds. */
    const dirty = (file, saves = true) => {
      const doc = {
        uri: { scheme: 'file', fsPath: file },
        isDirty: true,
        save: () => {
          events.push({ kind: 'save', file });
          doc.isDirty = !saves;
          return Promise.resolve(saves);
        },
      };
      return doc;
    };
    const saves = () => of('save').map((event) => event.file);

    beforeEach(() => {
      fs.writeFileSync(engine(), '');
      fs.writeFileSync(path.join(workspace, '.canvas-sync.json'), '{}');
    });
    afterEach(() => {
      vscodeStub.workspace.textDocuments = [];
      fs.rmSync(engine(), { force: true });
      fs.rmSync(path.join(workspace, '.canvas-sync.json'), { force: true });
    });

    it('marks the row that was clicked', async () => {
      await registered['coursewright.unpublishItem'](page('01-x.md'));
      await registered['coursewright.publishItem'](module());
      await registered['coursewright.publishFolder'](module());
      await registered['coursewright.unpublishFolder'](module());
      assert.deepEqual(ran(), [
        ['unpublish', '--', at('01-a', '01-x.md')],
        ['publish', '--', at('01-a')],
        ['publish', '--all', '--', at('01-a')],
        ['unpublish', '--all', '--', at('01-a')],
      ]);
    });

    it('marks a whole selection in one run', async () => {
      const rows = [page('01-x.md'), page('02-y.zip'), module()];
      await registered['coursewright.publishItem'](rows[0], rows);
      assert.deepEqual(ran(), [
        [
          'publish',
          '--',
          at('01-a', '01-x.md'),
          at('01-a', '02-y.zip'),
          at('01-a'),
        ],
      ]);
    });

    it('takes all but a subsection in a course without Canvas', async () => {
      // What the website leaves out there: a page, a file or a module marked
      // as unpublished. A subsection has no entry in its menu, and comes along
      // in a selection only.
      fs.rmSync(path.join(workspace, '.canvas-sync.json'));
      const rows = [page('01-x.md'), page('02-y.zip'), subsection(), module()];
      await registered['coursewright.unpublishItem'](rows[0], rows);
      await registered['coursewright.unpublishItem'](rows[1]);
      await registered['coursewright.unpublishItem'](module(), [module()]);
      await registered['coursewright.publishItem'](module());
      assert.deepEqual(ran(), [
        [
          'unpublish',
          '--',
          at('01-a', '01-x.md'),
          at('01-a', '02-y.zip'),
          at('01-a'),
        ],
        ['unpublish', '--', at('01-a', '02-y.zip')],
        ['unpublish', '--', at('01-a')],
        ['publish', '--', at('01-a')],
      ]);
      // Told once, for the selection that held one: its items stay on the
      // website, which is not what unpublishing it on Canvas does.
      assert.deepEqual(
        of('info').map(({ text }) => text),
        [
          'Coursewright: Left 1 subsection out. In a course that does not use Canvas a subsection hides nothing: publish or unpublish its items, or the module.',
        ],
      );
      await registered['coursewright.unpublishItem'](subsection());
      assert.equal(ran().length, 4);
      assert.match(
        of('info')[1].text,
        /unpublishing a subsection hides nothing/,
      );
    });

    it('says so when the engine is from before the commands', async () => {
      fs.rmSync(engine());
      await registered['coursewright.publishItem'](page('01-x.md'));
      await registered['coursewright.publishCourse']();
      assert.deepEqual(ran(), []);
      assert.equal(of('error').length, 2);
      assert.match(of('error')[0].text, /npm install coursewright@latest/);
    });

    it('saves the open editors of the files it writes, and no others', async () => {
      const files = [
        at('01-a', '01-x.md'),
        at('01-a', '03-z.md'),
        at('01-a', '_category_.json'),
        at('02-b', '01-x.md'),
      ];
      const open = () => {
        events = [];
        vscodeStub.workspace.textDocuments = files.map((file) => dirty(file));
      };

      open();
      await registered['coursewright.publishItem'](page('01-x.md'));
      assert.deepEqual(saves(), [files[0]]);
      open();
      await registered['coursewright.publishItem'](page('02-y.zip'));
      assert.deepEqual(saves(), [files[2]], 'where its state is kept');
      open();
      await registered['coursewright.publishFolder'](module());
      assert.deepEqual(saves(), files.slice(0, 3));
    });

    it('runs nothing when such an editor cannot be saved', async () => {
      vscodeStub.workspace.textDocuments = [
        dirty(at('01-a', '01-x.md'), false),
      ];
      await registered['coursewright.publishItem'](page('01-x.md'));
      assert.deepEqual(ran(), []);
      assert.match(of('error')[0].text, /Could not save 01-x\.md/);
    });

    it('asks before it publishes the whole course', async () => {
      await registered['coursewright.publishCourse']();
      assert.deepEqual(ran(), [], 'dismissed');
      assert.equal(of('warning')[0].items[0].modal, true);

      answers.warning = 'Publish Everything';
      await registered['coursewright.publishCourse']();
      assert.deepEqual(ran(), [['publish', '--all']]);
    });
  });

  describe('Open in Canvas and Open External Link', () => {
    const dir = () => path.join(workspace, 'course', '08-links');
    const link = () => path.join(dir(), '01-docs.md');
    const page = () => path.join(dir(), '02-intro.md');
    const write = (name, content) =>
      fs.writeFileSync(path.join(workspace, name), content, 'utf8');

    beforeEach(() => {
      fs.mkdirSync(dir(), { recursive: true });
      fs.writeFileSync(
        link(),
        '---\ntitle: Docs\ncanvas_type: external_url\nexternal_url: https://example.org/docs\n---\n',
      );
      fs.writeFileSync(page(), '---\ntitle: Intro\n---\n\nBody.\n');
      write(
        '.env',
        'CANVAS_API_URL=https://school.instructure.com/api/v1/\nCANVAS_COURSE_ID=42\n',
      );
      write(
        '.canvas-sync.json',
        JSON.stringify({
          course_id: 42,
          canvas_base_url: 'https://school.instructure.com',
          modules: {
            '08-links': {
              canvas_module_id: 7,
              items: {
                '08-links/01-docs.md': { canvas_id: 501 },
                '08-links/02-intro.md': { canvas_id: 'intro' },
              },
            },
          },
        }),
      );
    });

    afterEach(() => {
      fs.rmSync(dir(), { recursive: true, force: true });
      for (const name of ['.env', '.canvas-sync.json']) {
        fs.rmSync(path.join(workspace, name), { force: true });
      }
    });

    it('opens a page in the course .env names', async () => {
      await registered['coursewright.openInCanvas']({
        contextValue: 'page',
        filePath: page(),
      });
      assert.deepEqual(
        of('open').map((e) => e.uri.fsPath),
        ['https://school.instructure.com/courses/42/pages/intro'],
      );
    });

    it('opens nothing when .env and the sync state name different courses', async () => {
      write(
        '.env',
        'CANVAS_API_URL=https://school.instructure.com\nCANVAS_COURSE_ID=43\n',
      );
      await registered['coursewright.openInCanvas']({
        contextValue: 'page',
        filePath: page(),
      });
      assert.deepEqual(of('open'), []);
      const [error] = of('error');
      assert.match(error.text, /different Canvas courses/);
      assert.match(error.text, /course 42 \(\.env names course 43\)/);
      assert.match(
        error.text,
        /node_modules\/coursewright\/docs\/new-academic-year\.md explains/,
      );
      // The scratch workspace carries no docs, so there is no guide to open.
      assert.deepEqual(error.items, []);
    });

    it('offers the guide the installed package carries', async (t) => {
      write(
        '.env',
        'CANVAS_API_URL=https://school.instructure.com\nCANVAS_COURSE_ID=43\n',
      );
      const docs = path.join(workspace, 'node_modules', 'coursewright', 'docs');
      fs.mkdirSync(docs, { recursive: true });
      t.after(() =>
        fs.rmSync(path.join(workspace, 'node_modules'), {
          recursive: true,
          force: true,
        }),
      );
      fs.writeFileSync(path.join(docs, 'new-academic-year.md'), '# Guide\n');
      await registered['coursewright.openInCanvas']({
        contextValue: 'page',
        filePath: page(),
      });
      const [error] = of('error');
      assert.deepEqual(error.items, ['Open Guide']);
    });

    it('opens a web address only, whatever .env names as the Canvas', async () => {
      // `.env` comes with the folder, and the system's handler opens a file:
      // address, a program in the folder included, as readily as a site.
      fs.rmSync(path.join(workspace, '.canvas-sync.json'));
      for (const address of [
        'file:///Applications/Calculator.app',
        `file://${workspace}/run-me.command?`,
        'vscode://some.extension/do',
        'javascript:alert(1)//',
        'https://',
        'school.instructure.com',
      ]) {
        events = [];
        write('.env', `CANVAS_API_URL=${address}\nCANVAS_COURSE_ID=42\n`);
        for (const row of [
          { contextValue: 'module', moduleFolderName: '08-links' },
          { contextValue: 'page', filePath: page() },
        ]) {
          await registered['coursewright.openInCanvas'](row);
        }
        assert.deepEqual(of('open'), [], address);
        const warnings = of('warning').map((warning) => warning.text);
        assert.equal(warnings.length, 2, address);
        assert.match(warnings[0], /CANVAS_API_URL in \.env/);
        assert.match(warnings[0], /is not a web address/);
        assert.ok(warnings[0].includes(address), warnings[0]);
      }
    });

    it('opens a link row as its Canvas module item', async () => {
      await registered['coursewright.openInCanvas']({
        contextValue: 'external_url',
        filePath: link(),
      });
      assert.deepEqual(
        of('open').map((e) => e.uri.fsPath),
        ['https://school.instructure.com/courses/42/modules/items/501'],
      );
    });

    it('says an unpushed module opens the modules page unanchored', async () => {
      await registered['coursewright.openInCanvas']({
        contextValue: 'module',
        moduleFolderName: '09-unpushed',
      });
      assert.deepEqual(
        of('open').map((e) => e.uri.fsPath),
        ['https://school.instructure.com/courses/42/modules'],
      );
      assert.match(of('info')[0].text, /not been pushed/);
    });

    it('opens the URL itself, with no Canvas configured at all', async () => {
      fs.rmSync(path.join(workspace, '.env'));
      fs.rmSync(path.join(workspace, '.canvas-sync.json'));
      await registered['coursewright.openExternalLink']({
        contextValue: 'external_url',
        filePath: link(),
      });
      assert.deepEqual(
        of('open').map((e) => e.uri.fsPath),
        ['https://example.org/docs'],
      );
      assert.deepEqual(of('warning'), []);
    });

    it('opens an address the engine folded onto the next line', async () => {
      fs.writeFileSync(
        link(),
        '---\ntitle: Docs\ncanvas_type: "external_url"\nexternal_url: >-\n  https://example.org/docs\n---\n',
      );
      await registered['coursewright.openExternalLink']({
        contextValue: 'external_url',
        filePath: link(),
      });
      assert.deepEqual(
        of('open').map((e) => e.uri.fsPath),
        ['https://example.org/docs'],
      );
      assert.deepEqual(of('warning'), []);
    });

    it('opens no external_url that is no web address, and says why', async () => {
      for (const url of [
        'javascript:alert(1)',
        'file:///etc/passwd',
        'vscode://file/etc/passwd',
        'data:text/html,hi',
      ]) {
        events.length = 0;
        fs.writeFileSync(
          link(),
          `---\ntitle: Docs\ncanvas_type: external_url\nexternal_url: ${url}\n---\n`,
        );
        await registered['coursewright.openExternalLink']({
          contextValue: 'external_url',
          filePath: link(),
        });
        assert.deepEqual(of('open'), [], url);
        const [warning] = of('warning');
        assert.ok(warning, url);
        assert.match(
          warning.text,
          /is not a web address, so it was not opened/,
        );
      }
    });
  });

  it('registers exactly the commands the manifest declares', () => {
    // `activate()` is a list of `register*(wiring)` calls, and a list is a
    // thing that silently loses an entry. Dropping `registerStreamingCommands`
    // takes nineteen of these out of the palette — setup, init, all four sync
    // directions, validate, search, the four module-scoped Canvas actions,
    // build-glossary and both resets — and every source-text check still
    // passes, because the handlers are still written down in
    // `commands/streaming.js`. They are just never registered, and each one is
    // a live "command not found" for whoever clicks it.
    //
    // Before the split that list was `activate()`'s own body, so a scan for
    // `register('id'` in the source meant what it looked like. It does not any
    // more, and this is what replaces it: what the host was actually told,
    // after activation, against what the manifest promises.
    const declared = packageJson.contributes.commands
      .map((command) => command.command)
      .sort();
    assert.deepEqual(
      Object.keys(registered).sort(),
      declared,
      'every declared command has to be registered, and nothing else',
    );
  });

  it('hands the workspace root to the pickers and to the terminals', async () => {
    // The three `init*` lines are the same kind of list, one level down, and
    // each drops a different thing on the floor. Without the root the pickers
    // throw ERR_INVALID_ARG_TYPE out of `path.join` at the first quick pick,
    // and the terminal module opens its terminals in the host's cwd instead of
    // in the project. `initRunner` is pinned by the spawn-options test below.
    //
    // Driven rather than read: asserting that the three calls appear in the
    // source is the same text scan that let a missing registration through.
    // Push This Module goes through both — a module quick pick, then a line
    // typed into a pooled terminal — so one flow answers for two of them.
    const moduleDir = path.join(workspace, 'course', '01-seeded');
    fs.mkdirSync(moduleDir, { recursive: true });
    try {
      answers.quickPick = (items) => items[0];
      await registered['coursewright.pushModule']();
    } finally {
      fs.rmSync(moduleDir, { recursive: true, force: true });
    }

    const offered = of('quickpick');
    assert.equal(offered.length, 1, 'the module pick has to have happened');
    assert.deepEqual(
      offered[0].items.map((item) => item.folder),
      ['01-seeded'],
      'the pickers read course/ under the root they were handed',
    );

    const created = of('terminal.create');
    assert.ok(
      created.length > 0,
      'no pooled terminal was created, so nothing here saw a cwd. The pool is ' +
        'module state shared by this whole file, and at the pickTerminal cap a ' +
        'run reuses rather than creates',
    );
    for (const create of created) {
      assert.equal(
        create.cwd,
        workspace,
        'a pooled terminal has to open in the workspace',
      );
    }
    assert.deepEqual(
      of('terminal.send').map((event) => event.text),
      ["npx --no-install coursewright push --module '01-seeded'"],
    );
  });

  it('runs one command at a time', async () => {
    // Two structural commands that overlap both renumber a directory and both
    // rewrite .canvas-sync.json.
    let live = 0;
    let peak = 0;
    const order = [];
    cp.execFile = (file, args, options, callback) => {
      spawns.push({ file, args, options });
      live++;
      peak = Math.max(peak, live);
      order.push(`start:${args[2]}`);
      setTimeout(() => {
        live--;
        order.push(`end:${args[2]}`);
        callback(null, 'done\n', '');
      }, 40);
      return { pid: 1 };
    };

    await Promise.all([
      runCli(['rename-item', 'first']),
      runCli(['rename-item', 'second']),
    ]);

    assert.equal(peak, 1, 'two CLI children were alive at once');
    assert.deepEqual(order, [
      'start:first',
      'end:first',
      'start:second',
      'end:second',
    ]);
  });

  it('queues a run that an earlier run only seeded', async () => {
    // The escape hatch that keeps a nested call from deadlocking must not
    // outlive the run that opened it. A timer registered inside a run — the
    // shape of a button handler on the runner's own notifications — fires long
    // afterwards, and must take its turn like anything else.
    let seeded;
    const order = [];
    cp.execFile = (file, args, options, callback) => {
      const tag = args[2];
      order.push(`start:${tag}`);
      setTimeout(
        () => {
          order.push(`end:${tag}`);
          callback(null, 'done\n', '');
          if (tag === 'seeder') {
            setTimeout(() => {
              seeded = runCli(['rename-item', 'seeded']);
            }, 0);
          }
        },
        tag === 'held' ? 120 : 10,
      );
      return { pid: 1 };
    };

    await runCli(['rename-item', 'seeder']);
    const held = runCli(['rename-item', 'held']);
    await sleep(40); // the seeded call has been made by now
    assert.deepEqual(
      order,
      ['start:seeder', 'end:seeder', 'start:held'],
      'the seeded run started beside the held one instead of queueing',
    );

    await held;
    await seeded;
    assert.deepEqual(order, [
      'start:seeder',
      'end:seeder',
      'start:held',
      'end:held',
      'start:seeded',
      'end:seeded',
    ]);
  });

  it('spawns node on the workspace CLI with the options it means to', async () => {
    process.env.CW_LIVE_PROBE = 'probe value';
    const before = { ...process.env };
    plan = () => ({ stdout: 'ok\n' });
    try {
      await runCli(['rename-item', '--path', 'x']);
    } finally {
      delete process.env.CW_LIVE_PROBE;
    }

    assert.equal(spawns.length, 1);
    const [spawn] = spawns;
    // The author's own node from PATH, never the editor's Electron binary,
    // whose bundled Node cannot load the CLI on the supported VS Code floor.
    assert.equal(spawn.file, findNodeOnPath(process.env));
    assert.notEqual(spawn.file, null);
    assert.equal(spawn.args[0], path.join(workspace, 'cli', 'index.js'));
    assert.deepEqual(spawn.args.slice(1), ['rename-item', '--path', 'x']);
    assert.equal(spawn.options.cwd, workspace);
    assert.equal('ELECTRON_RUN_AS_NODE' in spawn.options.env, false);
    // The rest of the environment reaches the child. Not asserted through
    // `PATH`: Windows spells that key `Path`, and a plain object keeps whatever
    // casing it was given, while `process.env` answers either — so the obvious
    // assertion passes here and fails the Windows leg. The probe is a variable
    // this test controls, and the key lookup below is done the way a program
    // reading the child block has to do it.
    assert.equal(spawn.options.env.CW_LIVE_PROBE, 'probe value');
    const pathKey = Object.keys(spawn.options.env).find(
      (key) => key.toLowerCase() === 'path',
    );
    assert.ok(pathKey, 'the child needs a PATH under some casing');
    assert.equal(
      spawn.options.env[pathKey],
      process.env[pathKey],
      'the child needs the environment a hand-run command would have had',
    );
    assert.deepEqual(
      { ...process.env, CW_LIVE_PROBE: 'probe value' },
      before,
      'building the child environment must not edit this process',
    );
    assert.ok(
      spawn.options.maxBuffer > 1024 * 1024,
      'the child needs more room than the one-megabyte default',
    );
    assert.ok(
      spawn.options.timeout >= 60 * 1000,
      'a run that hangs has to be killed, and not before a real one finishes',
    );
  });

  it('checks the node version once, then reuses the answer', async () => {
    runner._forgetCliNode();
    await runCli(['rename-item', '--path', 'a']);
    await runCli(['rename-item', '--path', 'b']);

    assert.equal(versionChecks.length, 1);
    assert.equal(versionChecks[0].options.cwd, workspace);
    assert.equal(spawns.length, 2);
  });

  it('refuses to start the CLI on a node older than the project allows', async () => {
    runner._forgetCliNode();
    nodeVersion = 'v20.15.1\n';

    assert.equal(await runCli(['rename-item', '--path', 'x']), false);
    assert.deepEqual(spawns, [], 'the CLI itself never starts');
    const [error] = of('error');
    assert.match(error.text, /v20\.15\.1/);
    assert.match(error.text, /24\.0\.0 or later/);

    // A refusal is not kept: once a good node answers, the next run goes.
    nodeVersion = 'v26.13.0\n';
    assert.equal(await runCli(['rename-item', '--path', 'x']), true);
    assert.equal(spawns.length, 1);
  });

  it('names coursewright.nodePath when it points at nothing', async () => {
    runner._forgetCliNode();
    settings['coursewright.nodePath'] = path.join(workspace, 'no-such-node');

    assert.equal(await runCli(['rename-item', '--path', 'x']), false);
    assert.deepEqual(spawns, []);
    assert.match(of('error')[0].text, /coursewright\.nodePath is /);
  });

  it('says nothing while a quick run is quick', async () => {
    plan = () => ({ delayMs: 10, stdout: '[done] renamed\n' });
    await runCli(['rename-item', '--path', 'x']);
    await sleep(900); // past the progress delay, had it not been cleared

    assert.equal(progressPeak, 0, 'a fast rename flashed a spinner');
    assert.equal(
      of('status').length,
      1,
      'the result belongs in the status bar',
    );
    assert.match(of('status')[0].text, /renamed/);
  });

  it('shows one status-bar progress for a slow run, and takes it down', async () => {
    plan = () => ({ delayMs: 900, stdout: 'done\n' });
    const run = runCli(['export-toc']);
    await sleep(800);
    assert.equal(progressOpen, 1, 'a slow run has to say it is running');

    await run;
    await sleep(20);
    assert.equal(progressPeak, 1, 'one indicator, not one per settle path');
    assert.equal(progressOpen, 0, 'the indicator has to come down');
    const [progress] = of('progress');
    assert.equal(progress.location, vscodeStub.ProgressLocation.Window);
    assert.match(progress.title, /export-toc/);
  });

  it('shows one spinner for a batch, not one per row', async () => {
    // Six rows dropped on a module are six runs, and the ones still queued at
    // the delay are precisely the ones nobody has been told about. Arming per
    // run and showing per run are different things: before the gate, this
    // opened one indicator for every row still waiting, and unwound them one
    // at a time.
    plan = () => ({ delayMs: 200, stdout: 'ok\n' });
    await Promise.all(
      ['a', 'b', 'c', 'd', 'e', 'f'].map((row) =>
        runCli(['movetomodule-item', '--path', row]),
      ),
    );
    await sleep(20);

    assert.equal(progressPeak, 1, 'one spinner for the batch, not one per row');
    assert.equal(of('progress').length, 1, 'and it is opened once');
    assert.equal(progressOpen, 0, 'and released when the last row settles');
  });

  describe('after a structural run: open or reveal what it left', () => {
    const mod = () => path.join(workspace, 'course', '12-results');
    const sub = () => path.join(mod(), '02-sub');
    const resultLine = (result) => `CW_RESULT ${JSON.stringify(result)}\n`;

    beforeEach(() => {
      fs.mkdirSync(sub(), { recursive: true });
      fs.writeFileSync(path.join(mod(), '01-a.md'), '---\ntitle: A\n---\n');
      fs.writeFileSync(path.join(sub(), '01-b.md'), '---\ntitle: B\n---\n');
    });

    afterEach(() => {
      fs.rmSync(mod(), { recursive: true, force: true });
    });

    it('asks the CLI for its result line, and keeps the line to itself', async () => {
      plan = () => ({
        stdout:
          '[rename-item] Renamed 01-a.md -> 01-c.md\n' +
          resultLine({
            renamed: {
              from: 'course/12-results/01-a.md',
              to: 'course/12-results/01-c.md',
            },
          }),
      });
      await runCli(['rename-item', '--path', 'x', '--name', 'C']);
      assert.equal(spawns[0].options.env.CW_RESULT, '1');
      assert.equal(
        of('status').at(-1).text,
        'Coursewright: Renamed 01-a.md -> 01-c.md',
      );
      assert.ok(
        of('log').every((event) => !event.text.includes('CW_RESULT')),
        'the output channel shows what the author reads, not the result line',
      );
    });

    it('opens a new markdown item', async () => {
      plan = () => ({
        stdout: resultLine({ created: ['course/12-results/03-new.md'] }),
      });
      answers.quickPick = (items) => items.find((i) => i.type === 'page');
      answers.inputBox = () => 'New';
      await registered['coursewright.newItem']({
        contextValue: 'module',
        moduleFolderName: '12-results',
      });
      assert.deepEqual(
        of('document.show').map((e) => e.fileName),
        [path.join(mod(), '03-new.md')],
      );
      assert.deepEqual(of('reveal'), []);
    });

    it('reveals a new subsection rather than opening anything', async () => {
      fs.mkdirSync(path.join(mod(), '03-extra'));
      plan = () => ({
        stdout: resultLine({ created: ['course/12-results/03-extra'] }),
      });
      answers.quickPick = (items) => items.find((i) => i.type === 'subsection');
      answers.inputBox = () => 'Extra';
      await registered['coursewright.newItem']({
        contextValue: 'module',
        moduleFolderName: '12-results',
      });
      assert.deepEqual(of('document.show'), []);
      assert.deepEqual(
        of('reveal').map((e) => [e.id, e.options.select]),
        [[path.join(mod(), '03-extra'), true]],
      );
    });

    it('selects a renamed item where it now is', async () => {
      // The stub CLI renames nothing, so the test does it.
      plan = () => {
        fs.renameSync(path.join(sub(), '01-b.md'), path.join(sub(), '01-c.md'));
        return {
          stdout: resultLine({
            renamed: {
              from: 'course/12-results/02-sub/01-b.md',
              to: 'course/12-results/02-sub/01-c.md',
            },
          }),
        };
      };
      answers.inputBox = () => 'C';
      await registered['coursewright.renameItem']({
        filePath: path.join(sub(), '01-b.md'),
        label: 'B',
      });
      assert.deepEqual(
        of('reveal').map((e) => e.id),
        [path.join(sub(), '01-c.md')],
      );
    });

    it('shows nothing more for a run that failed', async () => {
      plan = () => ({
        err: new Error('exit 1'),
        stderr: 'Error: nope\n',
        stdout: resultLine({
          moved: { from: 'course/a.md', to: 'course/b.md' },
        }),
      });
      answers.quickPick = (items) => items[0];
      await registered['coursewright.moveItem']({
        filePath: path.join(mod(), '01-a.md'),
      });
      assert.deepEqual(of('reveal'), []);
      assert.equal(of('error').length, 1);
    });

    it('builds the parents VS Code walks up to reveal a row', () => {
      const item = treeProvider.findItem(path.join(sub(), '01-b.md'));
      assert.equal(item.id, path.join(sub(), '01-b.md'));
      const subheader = treeProvider.getParent(item);
      assert.equal(subheader.id, sub());
      assert.equal(subheader.contextValue, 'subheader');
      const module = treeProvider.getParent(subheader);
      assert.equal(module.id, mod());
      assert.equal(treeProvider.getParent(module), undefined);
      assert.equal(
        treeProvider.getParent(
          treeProvider.findItem(path.join(mod(), '01-a.md')),
        ).id,
        mod(),
      );
      assert.equal(
        treeProvider.findItem(path.join(workspace, 'README.md')),
        null,
      );
    });
  });

  describe('a batch drop that stops part-way', () => {
    const from = () => path.join(workspace, 'course', '10-from');
    const to = () => path.join(workspace, 'course', '11-to');
    const titles = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth'];
    const rows = () =>
      titles.map((title, i) => ({
        contextValue: 'page',
        filePath: path.join(from(), `0${i + 1}-${title.toLowerCase()}.md`),
        moduleFolderName: '10-from',
        subfolderName: null,
        entryName: `0${i + 1}-${title.toLowerCase()}.md`,
        position: i + 1,
        label: title,
      }));
    const drop = (dragged) =>
      treeProvider.handleDrop(
        {
          contextValue: 'module',
          moduleFolderName: '11-to',
          folderPath: to(),
        },
        {
          get: (mime) =>
            mime === 'application/vnd.code.tree.coursetree'
              ? { value: dragged }
              : undefined,
        },
      );

    beforeEach(() => {
      fs.mkdirSync(from(), { recursive: true });
      fs.mkdirSync(to(), { recursive: true });
      for (const row of rows()) {
        fs.writeFileSync(row.filePath, `---\ntitle: ${row.label}\n---\n`);
      }
    });

    afterEach(() => {
      fs.rmSync(from(), { recursive: true, force: true });
      fs.rmSync(to(), { recursive: true, force: true });
    });

    it('says how many moved, where it stopped and why, and what did not', async () => {
      // The stub CLI moves nothing, so every row still resolves; the second
      // run is the one that fails.
      let run = 0;
      plan = () =>
        ++run === 2
          ? {
              err: new Error('exit 1'),
              stderr: 'Error: the destination is locked\n',
            }
          : { stdout: 'moved\n' };
      await drop(rows());
      assert.equal(spawns.length, 2, 'the batch stops at the failing row');
      const errors = of('error');
      assert.equal(errors.length, 1, 'one notification, not the CLI error too');
      assert.equal(
        errors[0].text,
        'Coursewright: Moved 1 of 6; stopped at "Second": Error: the destination is locked. Not moved: "Third", "Fourth", "Fifth", 1 more.',
      );
      assert.deepEqual(errors[0].items, ['Show Log']);
    });

    it('stays quiet when every row moved', async () => {
      await drop(rows().slice(0, 2));
      assert.equal(spawns.length, 2);
      assert.deepEqual(of('error'), []);
      assert.deepEqual(of('info'), []);
    });
  });

  it('releases the spinner when a run behind a slow one rejects', async () => {
    // Queueing is what makes this reachable: a spawn that throws takes its
    // turn after a run slower than the delay, so it rejects with the spinner
    // already up. Counting only fulfilment would leave it turning with nothing
    // behind it for the rest of the session.
    cp.execFile = (file, args, options, callback) => {
      if (args[1] === 'move-item') {
        throw new TypeError('The "args" argument must be of type string');
      }
      spawns.push({ file, args, options });
      setTimeout(() => callback(null, 'ok\n', ''), 900);
      return { pid: 1 };
    };
    const slow = runCli(['export-toc']);
    const rejecting = runCli(['move-item', '--position', '2']);

    await assert.rejects(rejecting, /must be of type string/);
    await slow;
    await sleep(20);
    assert.equal(progressPeak, 1, 'the slow run had to raise a spinner');
    assert.equal(progressOpen, 0, 'and the rejected run had to release it');
    assert.deepEqual(unhandled, []);
  });

  it('opens the log when the author takes the Show Log button', async () => {
    // The handler behind that button is real code, and a stub that always
    // answers `undefined` never runs it: rewriting the comparison to a string
    // nothing matches used to pass the entire suite.
    answers.warning = 'Show Log';
    plan = () => ({ stdout: 'ok\n', stderr: 'gave up the sync row\n' });
    await runCli(['delete-item', '--path', 'x', '--yes']);
    await sleep(5);
    assert.equal(of('channel.show').length, 1, 'the warning button shows it');

    events = [];
    answers.error = 'Show Log';
    plan = () => ({
      err: Object.assign(new Error('Command failed'), { code: 1 }),
      stderr: 'nope\n',
    });
    await runCli(['move-item', '--position', '9']);
    await sleep(5);
    assert.equal(of('channel.show').length, 1, 'and so does the error button');
  });

  it('leaves the log alone when the notification is dismissed', async () => {
    // The other half of the comparison: no button taken, no channel revealed.
    answers.warning = undefined;
    plan = () => ({ stdout: 'ok\n', stderr: 'gave up the sync row\n' });
    await runCli(['delete-item', '--path', 'x', '--yes']);
    await sleep(5);
    assert.equal(of('warning').length, 1);
    assert.deepEqual(of('channel.show'), []);
  });

  it('takes the progress down when the run fails, quietly', async () => {
    plan = () => ({
      delayMs: 900,
      err: Object.assign(new Error('Command failed'), { code: 1 }),
      stderr: 'Position must be between 1 and 4\n',
    });
    const failed = await runCli(['move-item', '--position', '9']);
    await sleep(20);

    assert.equal(failed, false, 'a failed run has to report false');
    assert.equal(
      progressOpen,
      0,
      'the indicator has to come down on a failure',
    );
    assert.equal(of('error').length, 1);
    assert.match(of('error')[0].text, /Position must be between 1 and 4/);
    assert.deepEqual(of('error')[0].items, ['Show Log']);
    assert.deepEqual(
      unhandled,
      [],
      'a failed run must not reach the host as an unhandled rejection',
    );
  });

  it('surfaces the stderr of a run that succeeded, with the log behind it', async () => {
    // Where delete-item names the Canvas objects a renumber collision put out
    // of reach: the one warning in this tool that cannot be undone.
    plan = () => ({
      stdout: '[ok] deleted 03-old-page\n',
      stderr: 'Gave up the sync row for 03-old-page (Canvas page 91234)\n',
    });
    assert.equal(await runCli(['delete-item', '--path', 'x', '--yes']), true);

    assert.equal(of('warning').length, 1);
    assert.match(of('warning')[0].text, /Canvas page 91234/);
    assert.deepEqual(
      of('warning')[0].items,
      ['Show Log'],
      'the warning has to offer the channel: the CLI lists one object per line',
    );
  });

  it('refuses a workspace with no CLI in it, and runs nothing', async () => {
    fs.rmSync(path.join(workspace, 'cli'), { recursive: true, force: true });
    try {
      const refused = await runCli(['new-module', '--name', 'x']);
      assert.equal(refused, false);
      assert.deepEqual(spawns, [], 'nothing may be spawned without a CLI path');
      assert.equal(of('error').length, 1);
      assert.match(of('error')[0].text, /cli\/index\.js/);
    } finally {
      fs.mkdirSync(path.join(workspace, 'cli'));
      fs.writeFileSync(path.join(workspace, 'cli', 'index.js'), '', 'utf8');
    }

    // And the refusal settles, so the queue behind it still moves.
    assert.equal(await runCli(['validate']), true);
  });

  it('types nothing into a terminal when the workspace has no CLI', async () => {
    // A project that has not run `npm install` yet: a typed `npx coursewright`
    // would offer to download a release from the registry, so the
    // terminal commands say what to do instead and type nothing.
    fs.rmSync(path.join(workspace, 'cli'), { recursive: true, force: true });
    try {
      await registered['coursewright.validate']();
      await registered['coursewright.preview']();
      assert.deepEqual(of('terminal.send'), [], 'nothing may be typed');
      assert.equal(of('error').length, 2);
      for (const error of of('error')) {
        assert.match(error.text, /No course CLI in this workspace/);
      }
    } finally {
      fs.mkdirSync(path.join(workspace, 'cli'));
      fs.writeFileSync(path.join(workspace, 'cli', 'index.js'), '', 'utf8');
    }
  });

  it('starts nothing in a workspace that is not trusted, until it is', async () => {
    // The CLI these run is the workspace's own code.
    runner._forgetCliNode();
    vscodeStub.workspace.isTrusted = false;
    try {
      assert.equal(await runCli(['validate']), false);
      await registered['coursewright.validate']();
      await registered['coursewright.preview']();
      assert.deepEqual(spawns, [], 'no CLI in the background');
      assert.deepEqual(versionChecks, [], 'no node asked for its version');
      assert.deepEqual(of('terminal.create'), [], 'no terminal');
      assert.deepEqual(of('terminal.send'), [], 'nothing typed');
      const refusals = of('error').map((error) => error.text);
      assert.equal(refusals.length, 3);
      assert.equal(new Set(refusals).size, 1, 'and one sentence for all three');
      assert.match(refusals[0], /does not trust this workspace/);
      assert.match(refusals[0], /Workspaces: Manage Workspace Trust/);
    } finally {
      vscodeStub.workspace.isTrusted = true;
    }

    // Trust given in this window: no reload, no second activation.
    events = [];
    assert.equal(await runCli(['validate']), true);
    await registered['coursewright.validate']();
    assert.equal(of('terminal.send').length, 1);
    assert.deepEqual(of('error'), []);
  });

  it('says that a workspace is not trusted before a command asks anything', async () => {
    // Every registered command, from the palette and from each kind of row. A
    // command counts as one that starts a process when it starts one here,
    // with every question answered, so a new command is measured, not listed.
    // What counts is a terminal that is opened or typed into and a call of
    // anything in `child_process` that starts a program, so a command that
    // starts one some other way than the runner does is not taken for one
    // that starts nothing.
    const starters = [
      'exec',
      'execFileSync',
      'execSync',
      'fork',
      'spawn',
      'spawnSync',
    ];
    const real = Object.fromEntries(starters.map((name) => [name, cp[name]]));
    let otherStarts = 0;
    for (const name of starters) {
      cp[name] = () => {
        otherStarts += 1;
        throw new Error(`child_process.${name} is not the runner's way`);
      };
    }
    const dir = path.join(workspace, 'course', '01-trust');
    const pages = ['01-first.md', '02-second.md'].map((n) => path.join(dir, n));
    const made = [
      dir,
      path.join(workspace, 'exports'),
      path.join(workspace, 'cli', 'publish.js'),
      path.join(workspace, '.canvas-sync.json'),
      path.join(workspace, '.env'),
    ];
    fs.mkdirSync(path.join(dir, '03-sub'), { recursive: true });
    // With an address in each page and a Canvas course in `.env`, so that the
    // two commands that open an address get as far as opening one.
    for (const page of pages) {
      fs.writeFileSync(
        page,
        '---\ntitle: T\nexternal_url: https://example.com/\n---\n',
      );
    }
    fs.mkdirSync(made[1]);
    fs.writeFileSync(path.join(made[1], 'toc.md'), '');
    fs.writeFileSync(made[2], '');
    fs.writeFileSync(made[3], '{}');
    fs.writeFileSync(
      made[4],
      'CANVAS_API_URL=https://canvas.example/api/v1\nCANVAS_COURSE_ID=42\n',
    );

    const unsaved = (file) => ({
      fileName: file,
      uri: { scheme: 'file', fsPath: file },
      isDirty: true,
      save() {
        events.push({ kind: 'save', file });
        this.isDirty = false;
        return Promise.resolve(true);
      },
    });
    const rows = [
      undefined,
      {
        contextValue: 'module',
        moduleFolderName: '01-trust',
        folderPath: dir,
      },
      {
        contextValue: 'subheader',
        moduleFolderName: '01-trust',
        folderPath: path.join(dir, '03-sub'),
      },
      {
        contextValue: 'page',
        moduleFolderName: '01-trust',
        filePath: pages[1],
      },
    ];
    /** What one command does, its questions answered so that it goes on. */
    const run = async (id, row, trusted) => {
      vscodeStub.workspace.isTrusted = true;
      await registered['coursewright.mergeSetSource']({ filePath: pages[0] });
      const doc = unsaved(pages[1]);
      vscodeStub.workspace.textDocuments = [doc];
      vscodeStub.window.activeTextEditor = {
        document: doc,
        selection: { active: { line: 2 } },
      };
      vscodeStub.workspace.isTrusted = trusted;
      events = [];
      spawns = [];
      otherStarts = 0;
      await registered[id](row);
      return {
        events,
        started:
          spawns.length +
            otherStarts +
            of('terminal.create').length +
            of('terminal.send').length >
          0,
      };
    };

    answers = {
      quickPick: (items) => items[0],
      inputBox: () => 'Answered',
      // The button a modal offers.
      get warning() {
        return of('warning').at(-1).items.at(-1);
      },
    };
    // Nothing answers on the preview's port.
    http.get = () => {
      const req = {
        on(name, fn) {
          if (name === 'error') setImmediate(fn, new Error('refused'));
          return req;
        },
        setTimeout() {},
        destroy() {},
      };
      return req;
    };

    const startsNothing = [];
    const askedFirst = [];
    const sentences = new Set();
    const previews = [];
    const opened = {};
    try {
      for (const id of Object.keys(registered).sort()) {
        let starts = false;
        for (const row of rows) {
          const { started, events: done } = await run(id, row, true);
          previews.push(...done.filter((event) => event.kind === 'progress'));
          starts ||= started;
        }
        if (!starts) startsNothing.push(id);
        for (const row of rows) {
          const { started, events: done } = await run(id, row, false);
          assert.equal(started, false, `${id} started a process`);
          for (const { uri } of done.filter(({ kind }) => kind === 'open')) {
            opened[id] = [...new Set(opened[id]).add(uri.fsPath)];
          }
          if (!starts) {
            assert.ok(
              !done.some(({ text }) => /does not trust/.test(text)),
              `${id} starts nothing, and is refused`,
            );
            continue;
          }
          if (done.length !== 1 || done[0].kind !== 'error') {
            const on = row ? `a ${row.contextValue} row` : 'the palette';
            askedFirst.push(
              `${id} from ${on}: ${done.map((event) => event.kind).join(', ') || 'nothing'}`,
            );
          } else sentences.add(done[0].text);
        }
      }
    } finally {
      Object.assign(cp, real);
      vscodeStub.workspace.isTrusted = true;
      vscodeStub.workspace.textDocuments = [];
      vscodeStub.window.activeTextEditor = undefined;
      await registered['coursewright.mergeClearSource']();
      for (const file of made) fs.rmSync(file, { recursive: true });
      // For `afterEach`, which ends the preview's wait for its server.
      events = previews;
    }

    assert.deepEqual(askedFirst, [], 'did something before it refused');
    assert.equal(sentences.size, 1, 'one sentence for all of them');
    assert.match([...sentences][0], /does not trust this workspace/);
    // One that starts a process after all would be refused too late.
    assert.deepEqual(startsNothing, [
      'coursewright.mergeClearSource',
      'coursewright.mergeSetSource',
      'coursewright.openExternalLink',
      'coursewright.openInCanvas',
      'coursewright.refreshTree',
    ]);
    // What the two that open something hand to the editor there: a web
    // address and nothing else, which `isWebUrl` sees to.
    assert.deepEqual(opened, {
      'coursewright.openExternalLink': ['https://example.com/'],
      'coursewright.openInCanvas': [
        'https://canvas.example/courses/42/modules',
      ],
    });
  });

  describe('several files dropped on the tree at once', () => {
    const mod = () => path.join(workspace, 'course', '12-drop');
    const dropped = () =>
      ['a.pdf', 'b.pdf', 'c.pdf'].map((name) => path.join(mod(), name));
    const dropFiles = () =>
      treeProvider.handleDrop(
        {
          contextValue: 'module',
          moduleFolderName: '12-drop',
          folderPath: mod(),
        },
        {
          get: (mime) =>
            // The stub's `Uri.parse` takes a path for the address it stands for.
            mime === 'text/uri-list'
              ? { asString: async () => dropped().join('\r\n') }
              : undefined,
        },
      );

    beforeEach(() => {
      fs.mkdirSync(mod(), { recursive: true });
      for (const file of dropped()) fs.writeFileSync(file, 'pdf');
    });

    afterEach(() => {
      fs.rmSync(mod(), { recursive: true, force: true });
    });

    it('adds each of them with a run of its own', async () => {
      await dropFiles();
      assert.deepEqual(
        spawns.map(({ args }) => args.slice(1)),
        dropped().map((file) => [
          'new-item',
          '--module',
          '12-drop',
          '--type',
          'file',
          '--file',
          file,
        ]),
      );
      assert.deepEqual(of('error'), []);
    });

    it('says once that the workspace is not trusted, and adds none', async () => {
      // What stops one run stops them all, so the drop has one thing to say.
      vscodeStub.workspace.isTrusted = false;
      try {
        await dropFiles();
        assert.deepEqual(spawns, []);
        assert.equal(of('error').length, 1, 'one sentence for one drop');
        assert.match(of('error')[0].text, /does not trust this workspace/);
      } finally {
        vscodeStub.workspace.isTrusted = true;
      }
    });

    it('says once that the `node` of the setting is not there', async () => {
      settings['coursewright.nodePath'] = path.join(workspace, 'no-such-node');
      await dropFiles();
      assert.deepEqual(spawns, []);
      assert.equal(of('error').length, 1, 'one sentence for one drop');
      assert.match(of('error')[0].text, /coursewright\.nodePath is /);
    });

    it('goes on with the next file after a run that failed by itself', async () => {
      // A name that is taken stops one file, and says nothing of the others.
      plan = (args) =>
        args.includes(dropped()[0])
          ? { err: new Error('refused'), stderr: 'refused\n' }
          : { stdout: 'ok\n' };
      await dropFiles();
      assert.equal(spawns.length, 3);
      assert.equal(of('error').length, 1);
    });

    it('says once that the project has no CLI installed', async () => {
      fs.rmSync(path.join(workspace, 'cli'), { recursive: true });
      try {
        await dropFiles();
        assert.deepEqual(spawns, []);
        assert.equal(of('error').length, 1, 'one sentence for one drop');
        assert.match(of('error')[0].text, /No course CLI in this workspace/);
      } finally {
        fs.mkdirSync(path.join(workspace, 'cli'));
        fs.writeFileSync(path.join(workspace, 'cli', 'index.js'), '', 'utf8');
      }
    });
  });

  it('still says that no folder is open in a window without one', async () => {
    // An empty window can be one VS Code does not trust either, and then there
    // is no Coursewright in it to warn about.
    const { workspaceFolders } = vscodeStub.workspace;
    vscodeStub.workspace.workspaceFolders = undefined;
    vscodeStub.workspace.isTrusted = false;
    try {
      await registered['coursewright.newModule']();
      assert.deepEqual(
        of('error').map(({ text }) => text),
        ['Coursewright: No workspace folder open.'],
      );
      assert.deepEqual(of('inputbox'), []);
    } finally {
      vscodeStub.workspace.workspaceFolders = workspaceFolders;
      vscodeStub.workspace.isTrusted = true;
    }
  });

  it('names the folder to open there for a command that checks for none', () => {
    // Setup, Init and the two resets go to the terminal without asking
    // `validateWorkspace`. The trust sentence speaks of the Coursewright
    // installed in the workspace, and a window without a folder has none.
    const file = require.resolve('../../vscode/terminal');
    const loaded = require.cache[file];
    delete require.cache[file];
    vscodeStub.workspace.isTrusted = false;
    try {
      const terminals = require(file);
      terminals.initTerminals({
        context: { subscriptions: [] },
        workspaceRoot: undefined,
      });
      terminals.runInTerminal(() => 'npx --no-install coursewright setup');
      assert.deepEqual(
        of('error').map(({ text }) => text),
        [
          'Coursewright: No course CLI in this workspace: neither node_modules/coursewright nor cli/index.js is here. Open the course project folder itself, the one that holds course.config.yml.',
        ],
      );
      assert.deepEqual(of('terminal.create'), []);

      // With a folder the trust sentence comes first, as it did.
      events = [];
      terminals.initTerminals({
        context: { subscriptions: [] },
        workspaceRoot: workspace,
      });
      terminals.runInTerminal(() => 'npx --no-install coursewright setup');
      assert.match(of('error')[0].text, /does not trust this workspace/);
      assert.deepEqual(of('terminal.create'), []);
    } finally {
      vscodeStub.workspace.isTrusted = true;
      require.cache[file] = loaded;
    }
  });

  it('hands on what a handler answers and throws, and asks for the trust at each call', async () => {
    const { refusingUntrusted } = require('../../vscode/workspace');
    const calls = [];
    const handler = refusingUntrusted(
      'coursewright.notListed',
      async (...args) => {
        calls.push(args);
        if (args[0] === 'fail') throw new Error('the handler failed');
        return 'answered';
      },
    );
    try {
      assert.equal(await handler('a', 'b'), 'answered');
      await assert.rejects(handler('fail'), /the handler failed/);
      assert.deepEqual(calls, [['a', 'b'], ['fail']]);

      // Refused while the workspace is not trusted, and not a call later.
      vscodeStub.workspace.isTrusted = false;
      assert.equal(handler('c'), undefined);
      assert.equal(calls.length, 2);
      assert.equal(of('error').length, 1);
      assert.match(of('error')[0].text, /does not trust this workspace/);
      vscodeStub.workspace.isTrusted = true;
      assert.equal(await handler('d'), 'answered');

      // One that starts nothing is registered as it is.
      const own = () => 'mine';
      assert.equal(refusingUntrusted('coursewright.refreshTree', own), own);
    } finally {
      vscodeStub.workspace.isTrusted = true;
    }
  });

  it('types nothing from a folder npm cannot start a command in on Windows', () => {
    // A terminal line goes through npm's launcher for the project's CLI, which
    // fails in such a folder: see `unstartableFolderMessage`.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-r&d-'));
    fs.mkdirSync(path.join(root, 'cli'));
    fs.writeFileSync(path.join(root, 'cli', 'index.js'), '', 'utf8');
    const file = require.resolve('../../vscode/terminal');
    const loaded = require.cache[file];
    const platform = Object.getOwnPropertyDescriptor(process, 'platform');
    delete require.cache[file];
    try {
      // A terminal pool of its own, for a window opened on that folder.
      const terminals = require(file);
      terminals.initTerminals({
        context: { subscriptions: [] },
        workspaceRoot: root,
      });
      events = [];
      Object.defineProperty(process, 'platform', {
        ...platform,
        value: 'linux',
      });
      assert.equal(terminals.cliAvailable(), true);
      assert.deepEqual(of('error'), []);

      Object.defineProperty(process, 'platform', {
        ...platform,
        value: 'win32',
      });
      assert.equal(terminals.cliAvailable(), false);
      const refusals = of('error').map((error) => error.text);
      assert.equal(refusals.length, 1);
      assert.match(refusals[0], /^Coursewright: This project is in /);
      assert.ok(refusals[0].includes(root));
      assert.match(refusals[0], /with & in its path/);
      assert.deepEqual(of('terminal.create'), []);
      assert.deepEqual(of('terminal.send'), []);
    } finally {
      Object.defineProperty(process, 'platform', platform);
      require.cache[file] = loaded;
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('types a value into no terminal that was open before a reload', () => {
    const file = require.resolve('../../vscode/terminal');
    const loaded = require.cache[file];
    const listeners = vscodeStub.window.onDidChangeTerminalShellIntegration;
    let integrationStarts;
    const typed = [];
    const left = {
      name: 'Coursewright',
      show() {},
      sendText: (text) => typed.push(text),
    };
    delete require.cache[file];
    try {
      // The pool of a window that has just reloaded, and the terminal in it at
      // its prompt.
      vscodeStub.window.terminals = [left];
      vscodeStub.window.onDidChangeTerminalShellIntegration = (fn) => {
        integrationStarts = fn;
        return disposable();
      };
      const terminals = require(file);
      terminals.initTerminals({
        context: { subscriptions: [] },
        workspaceRoot: workspace,
      });
      integrationStarts({ terminal: left });
      events = [];

      terminals.runInTerminal(
        (q) => `npx --no-install coursewright search ${q('a & b')}`,
      );
      assert.deepEqual(typed, []);
      assert.deepEqual(
        of('terminal.send').map(({ name, text }) => [name, text]),
        [['Coursewright 2', "npx --no-install coursewright search 'a & b'"]],
      );

      terminals.runInTerminal(() => 'npx --no-install coursewright validate');
      assert.deepEqual(typed, ['npx --no-install coursewright validate']);
      assert.equal(of('terminal.create').length, 1);
    } finally {
      vscodeStub.window.terminals = [];
      vscodeStub.window.onDidChangeTerminalShellIntegration = listeners;
      require.cache[file] = loaded;
    }
  });

  it('keeps the queue moving when the spawn itself throws', async () => {
    // execFile validates its arguments synchronously, so a bad argv throws
    // where the run is started rather than where it ends. That rejection
    // belongs to the caller — but it must not leave the turn open, or every
    // command after it waits on a run that already ended.
    cp.execFile = () => {
      throw new TypeError('The "args" argument must be of type string');
    };
    await assert.rejects(
      runCli(['rename-item', '--path', 'x']),
      /must be of type string/,
    );

    installExecFileStub();
    assert.equal(
      await Promise.race([
        runCli(['validate']),
        sleep(1000).then(() => 'HUNG'),
      ]),
      true,
      'the command behind a thrown spawn must still run',
    );
    assert.deepEqual(unhandled, [], 'and nothing may reach the host unhandled');
  });

  // --- Preview ---
  //
  // The port decides two things at once: which address is polled to see whether
  // a server is already running, and which one the browser is sent to. A
  // hardcoded 3000 with Docusaurus on 3001 opened whatever else answered on
  // 3000, or waited two minutes for a preview that had been up the whole time.

  /**
   * What the dev server answers with: Docusaurus's generator tag, and no title
   * check, because the workspace has no course.config.yml to name one.
   */
  const DOCUSAURUS_SHELL =
    '<!DOCTYPE html><html><head><meta name="generator" content="Docusaurus">' +
    '<title>Course</title></head><body></body></html>';

  /**
   * Stand in for `http.get`, answering every probe with `body` and status
   * `status`, the way a response stream would: data, then end.
   */
  function answerEveryProbe(body = DOCUSAURUS_SHELL, status = 200) {
    http.get = (url, callback) => {
      events.push({ kind: 'http.get', url });
      const handlers = {};
      const res = {
        statusCode: status,
        setEncoding() {},
        destroy() {},
        on(name, fn) {
          handlers[name] = fn;
          return res;
        },
      };
      callback(res);
      if (handlers.data) handlers.data(body);
      if (handlers.end) handlers.end();
      return { on() {}, setTimeout() {}, destroy() {} };
    };
  }

  /**
   * Bind a server, resolving when it is up and REJECTING when it cannot be.
   * A `listen` with only a success callback never settles when the bind fails,
   * and `node --test` has no default timeout, so a port taken from under the
   * test would hang the suite instead of failing it.
   */
  function listen(server, options) {
    return new Promise((resolve, reject) => {
      const failed = (error) => reject(error);
      server.once('error', failed);
      server.listen(options, () => {
        server.removeListener('error', failed);
        resolve();
      });
    });
  }

  /**
   * An http server on a free port, and the port it got.
   *
   * Bound on every localhost address rather than on 127.0.0.1, because the
   * extension polls the NAME `localhost`, which resolves to ::1 first on a
   * dual-stack host. Node's Happy Eyeballs papers over the mismatch today; the
   * dual bind means the test does not depend on it.
   *
   * The fallback is not an IPv4 bind by request: `listen({ port: 0 })` asks for
   * the wildcard, which is `::` wherever IPv6 exists and 0.0.0.0 where it does
   * not. It is there for the host that refuses `::` outright, and on that host
   * 0.0.0.0 is what `localhost` resolves to anyway.
   */
  async function serverOnAFreePort(body = DOCUSAURUS_SHELL) {
    const server = http.createServer((req, res) => {
      res.end(body);
    });
    await listen(server, { port: 0, host: '::', ipv6Only: false }).catch(() =>
      listen(server, { port: 0 }),
    );
    return { server, port: server.address().port };
  }

  it('opens the port the setting names, and re-reads it every time', async () => {
    const first = await serverOnAFreePort();
    const second = await serverOnAFreePort();
    try {
      settings['coursewright.previewPort'] = first.port;
      await registered['coursewright.preview']();
      assert.deepEqual(
        of('open').map((event) => event.uri.fsPath),
        [`http://localhost:${first.port}`],
      );
      assert.deepEqual(
        of('terminal.create'),
        [],
        'a server that is already up needs no terminal',
      );

      // Changed while the window stays open, which is the whole point of a
      // setting read at use time.
      events = [];
      settings['coursewright.previewPort'] = second.port;
      await registered['coursewright.preview']();
      assert.deepEqual(
        of('open').map((event) => event.uri.fsPath),
        [`http://localhost:${second.port}`],
      );
    } finally {
      first.server.close();
      second.server.close();
    }
  });

  it('names npx.cmd in the Preview terminal when its shell is a Windows one', async () => {
    const shell = vscodeStub.env.shell;
    vscodeStub.env.shell = 'C:\\Windows\\System32\\cmd.exe';
    try {
      const { server, port } = await serverOnAFreePort();
      await new Promise((resolve) => server.close(resolve));
      settings['coursewright.previewPort'] = port;
      await registered['coursewright.preview']();
      assert.deepEqual(
        of('terminal.send').map((event) => event.text),
        [`npx.cmd --no-install coursewright preview --port ^"${port}^"`],
      );
      answerEveryProbe();
      await of('progress')[0].done;
    } finally {
      vscodeStub.env.shell = shell;
    }
  });

  it('starts it in the Preview terminal that was open before a reload, the port bare', async () => {
    // Nobody here knows the shell of that terminal, and nothing in the line
    // depends on it: the one value is the port, which is digits. So no second
    // terminal opens under the name.
    const shell = vscodeStub.env.shell;
    const typed = [];
    vscodeStub.window.terminals = [
      {
        name: 'Coursewright: Preview',
        show() {},
        sendText: (text) => typed.push(text),
      },
    ];
    try {
      for (const [profile, npx] of [
        ['/bin/bash', 'npx'],
        ['C:\\Windows\\System32\\cmd.exe', 'npx.cmd'],
      ]) {
        const { server, port } = await serverOnAFreePort();
        await new Promise((resolve) => server.close(resolve));
        vscodeStub.env.shell = profile;
        settings['coursewright.previewPort'] = port;
        events = [];
        http.get = realHttpGet;
        await registered['coursewright.preview']();
        assert.deepEqual(typed.splice(0), [
          `${npx} --no-install coursewright preview --port ${port}`,
        ]);
        assert.deepEqual(of('terminal.create'), []);
        assert.deepEqual(of('terminal.send'), []);
        answerEveryProbe();
        await of('progress')[0].done;
      }
    } finally {
      vscodeStub.env.shell = shell;
      vscodeStub.window.terminals = [];
    }
  });

  it('starts the dev server on the configured port', async () => {
    const { server, port } = await serverOnAFreePort();
    // Free again, so the command finds nothing there and starts one.
    await new Promise((resolve) => server.close(resolve));

    settings['coursewright.previewPort'] = port;
    await registered['coursewright.preview']();

    assert.deepEqual(
      of('terminal.send').map((event) => event.text),
      [`npx --no-install coursewright preview --port '${port}'`],
    );
    assert.deepEqual(of('open'), [], 'nothing to open until it answers');

    // Now let it answer, and let the poll behind the progress indicator find
    // it, so the test does not leave a two-minute timer running. Answered
    // rather than bound: re-taking the port the command was told about is a
    // race with whatever else is on this machine, and losing it would hang the
    // suite rather than fail it.
    answerEveryProbe();
    await of('progress')[0].done;
    assert.deepEqual(
      of('http.get').map((event) => event.url),
      [`http://localhost:${port}`],
      'and it polls the port it started, not another',
    );
    assert.deepEqual(
      of('open').map((event) => event.uri.fsPath),
      [`http://localhost:${port}`],
    );
  });

  it('refuses a port where something else answers, and starts nothing', async () => {
    const { server, port } = await serverOnAFreePort('<h1>Some other app</h1>');
    try {
      settings['coursewright.previewPort'] = port;
      answers.error = 'Open Settings';
      await registered['coursewright.preview']();
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(
        of('open'),
        [],
        'another application is not the preview',
      );
      assert.deepEqual(of('terminal.create'), []);
      assert.equal(of('error').length, 1);
      assert.match(of('error')[0].text, new RegExp(`Port ${port}`));
      assert.deepEqual(of('error')[0].items, ['Open Settings']);
      assert.deepEqual(of('command').at(-1).args, [
        'workbench.action.openSettings',
        'coursewright.previewPort',
      ]);
    } finally {
      server.close();
    }
  });

  it("refuses another course's preview on the port", async () => {
    const config = path.join(workspace, 'course.config.yml');
    fs.writeFileSync(config, 'title: This Course\n');
    const { server, port } = await serverOnAFreePort(
      DOCUSAURUS_SHELL.replace('<title>Course</title>', '<title>Other</title>'),
    );
    try {
      settings['coursewright.previewPort'] = port;
      await registered['coursewright.preview']();
      assert.deepEqual(of('open'), []);
      assert.equal(of('error').length, 1);

      // The same server, titled after this course, is the preview.
      events = [];
      server.removeAllListeners('request');
      server.on('request', (req, res) =>
        res.end(
          DOCUSAURUS_SHELL.replace(
            '<title>Course</title>',
            '<title>This Course</title>',
          ),
        ),
      );
      await registered['coursewright.preview']();
      assert.deepEqual(
        of('open').map((event) => event.uri.fsPath),
        [`http://localhost:${port}`],
      );
    } finally {
      server.close();
      fs.rmSync(config, { force: true });
    }
  });

  it('starts one server however often Preview runs during startup', async () => {
    const { server, port } = await serverOnAFreePort();
    await new Promise((resolve) => server.close(resolve));
    settings['coursewright.previewPort'] = port;

    await registered['coursewright.preview']();
    await registered['coursewright.preview']();

    assert.equal(of('terminal.send').length, 1, 'one preview start, not two');
    assert.equal(of('info').length, 1);
    assert.match(of('info')[0].text, /still starting/);

    answerEveryProbe();
    await of('progress')[0].done;
    assert.equal(of('open').length, 1);
  });

  it('says so when the configured port is not one, and uses the default', async () => {
    settings['coursewright.previewPort'] = 70000;
    // Answer whatever it polls. The point here is the fallback and the
    // sentence about it, and a real 3000 is neither this test's to bind nor
    // its to leave polling for two minutes.
    answerEveryProbe();
    await registered['coursewright.preview']();

    assert.equal(of('warning').length, 1);
    assert.match(of('warning')[0].text, /previewPort/);
    assert.match(of('warning')[0].text, /70000/);
    assert.ok(
      !of('warning')[0].text.includes('null'),
      'the value has to be shown as itself: JSON renders NaN and Infinity as ' +
        'null, which reads as though nothing had been set',
    );
    assert.deepEqual(
      of('http.get').map((event) => event.url),
      ['http://localhost:3000'],
      'the refused value must not reach the address it polls',
    );
    assert.deepEqual(
      of('open').map((event) => event.uri.fsPath),
      ['http://localhost:3000'],
    );
  });

  it('shows a value JSON cannot render, rather than showing null', async () => {
    // A settings file cannot hold NaN, but `"previewPort": 3e999` parses to
    // Infinity, and JSON.stringify turns both into `null` — a sentence saying
    // the setting is `null` reads as though nothing had been set at all.
    settings['coursewright.previewPort'] = Infinity;
    answerEveryProbe();
    await registered['coursewright.preview']();

    assert.equal(of('warning').length, 1);
    assert.match(of('warning')[0].text, /is Infinity, which is not a port/);
  });

  // --- New item ---

  it('does not offer a subsection where one cannot go', async () => {
    // Invoked from a subheader row. The pick used to carry Subsection, and
    // picking it produced an error notification and nothing else.
    await registered['coursewright.newItem']({
      contextValue: 'subheader',
      moduleFolderName: '01-intro',
      folderPath: path.join(workspace, 'course', '01-intro', '02-exercises'),
    });

    assert.equal(of('quickpick').length, 1, 'the type pick is the first ask');
    assert.deepEqual(
      of('quickpick')[0].items.map((item) => item.type),
      ['page', 'assignment', 'discussion', 'url', 'file'],
    );
    assert.deepEqual(of('error'), [], 'nothing to refuse afterwards');
  });

  it('offers it at module root, where it can', async () => {
    await registered['coursewright.newItem']({
      contextValue: 'module',
      moduleFolderName: '01-intro',
    });

    assert.deepEqual(
      of('quickpick')[0].items.map((item) => item.type),
      ['page', 'assignment', 'discussion', 'url', 'subsection', 'file'],
    );
  });

  it('puts a validator on the points box, and passes what it took', async () => {
    // The host is what enforces validateInput, so this drives both halves: the
    // function the box was given, and the value that reaches the command line.
    answers.quickPick = (items) =>
      items.find((item) => item.type === 'assignment');
    answers.inputBox = (options) =>
      options.prompt.startsWith('Points') ? ' 40 ' : 'Week one';

    await registered['coursewright.newItem']({
      contextValue: 'module',
      moduleFolderName: '01-intro',
    });

    const points = of('inputbox').find((box) =>
      box.options.prompt.startsWith('Points'),
    );
    assert.ok(points, 'an assignment has to ask for its points');
    assert.equal(
      typeof points.options.validateInput,
      'function',
      'and the box has to be able to refuse an answer',
    );
    assert.equal(points.options.validateInput('.5') === null, false);
    assert.equal(points.options.validateInput('abc') === null, false);
    assert.equal(points.options.validateInput('40'), null);
    // A fraction is a number of points like any other, here as at the flag.
    assert.equal(points.options.validateInput('2.5'), null);

    assert.equal(spawns.length, 1);
    const args = spawns[0].args.slice(1);
    assert.deepEqual(
      args.slice(args.indexOf('--points')),
      ['--points', '40'],
      'the value goes out trimmed',
    );
  });

  it('reads a cleared points box as the default, not as nothing', async () => {
    answers.quickPick = (items) =>
      items.find((item) => item.type === 'assignment');
    answers.inputBox = (options) =>
      options.prompt.startsWith('Points') ? '' : 'Week two';

    await registered['coursewright.newItem']({
      contextValue: 'module',
      moduleFolderName: '01-intro',
    });

    const args = spawns[0].args.slice(1);
    assert.deepEqual(args.slice(args.indexOf('--points')), ['--points', '100']);
  });

  // --- The curated table of contents ---
  //
  // `coursewright.tocReady` is what puts "Export via TOC" in the view menu and the
  // palette, and a context key dies with the window while exports/toc.md does
  // not. These drive `activate` itself, because that is where the key is
  // restored, and the command, because the menu can be one event behind.

  /** Every setContext this run made for the TOC key, newest last. */
  const tocKeyWrites = () =>
    events
      .filter(
        (event) =>
          event.kind === 'command' &&
          event.args[0] === 'setContext' &&
          event.args[1] === 'coursewright.tocReady',
      )
      .map((event) => event.args[2]);

  it('restores the TOC-ready state from the file, on activation', () => {
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-toc-'));
    fs.mkdirSync(path.join(fresh, 'course'));
    const original = vscodeStub.workspace.workspaceFolders;
    try {
      vscodeStub.workspace.workspaceFolders = [{ uri: { fsPath: fresh } }];

      events = [];
      extension.activate({ subscriptions: [] });
      assert.deepEqual(
        tocKeyWrites(),
        [false],
        'with no exports/toc.md the key must not be armed',
      );

      fs.mkdirSync(path.join(fresh, 'exports'));
      fs.writeFileSync(path.join(fresh, 'exports', 'toc.md'), '- one\n');
      events = [];
      extension.activate({ subscriptions: [] });
      assert.deepEqual(
        tocKeyWrites(),
        [true],
        'a curated TOC on disk has to survive the reload that forgot the key',
      );
    } finally {
      // Put the module back on the workspace the rest of this file runs in.
      vscodeStub.workspace.workspaceFolders = original;
      extension.activate({ subscriptions: [] });
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  });

  // --- Whether the course uses Canvas ---
  //
  // `coursewright.canvasInUse` hides every Canvas command in a course that does not
  // use Canvas, by the CLI's own rule. Set on activation, because the key dies
  // with the window, and by a watcher on the two files the rule reads.

  it('sets coursewright.canvasInUse on activation and keeps it current', async () => {
    const fresh = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-canvas-'));
    fs.mkdirSync(path.join(fresh, 'course'));
    const original = vscodeStub.workspace.workspaceFolders;
    const originalWatcher = vscodeStub.workspace.createFileSystemWatcher;
    const keys = ['CANVAS_API_URL', 'CANVAS_API_TOKEN', 'CANVAS_COURSE_ID'];
    const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
    for (const key of keys) delete process.env[key];
    const watched = {};
    vscodeStub.workspace.createFileSystemWatcher = (pattern) => {
      const handlers = {};
      watched[pattern.pattern ?? pattern] = handlers;
      return {
        onDidCreate: (fn) => ((handlers.create = fn), disposable()),
        onDidDelete: (fn) => ((handlers.delete = fn), disposable()),
        onDidChange: (fn) => ((handlers.change = fn), disposable()),
        dispose() {},
      };
    };
    const canvasKeyWrites = () =>
      events
        .filter(
          (event) =>
            event.kind === 'command' &&
            event.args[0] === 'setContext' &&
            event.args[1] === 'coursewright.canvasInUse',
        )
        .map((event) => event.args[2]);
    try {
      vscodeStub.workspace.workspaceFolders = [{ uri: { fsPath: fresh } }];
      events = [];
      extension.activate({ subscriptions: [] });
      assert.deepEqual(canvasKeyWrites(), [false], 'a fresh course is quiet');

      const watcher = watched['{.env,.canvas-sync.json}'];
      assert.ok(watcher, 'the two files the rule reads are watched');
      for (const kind of ['create', 'change', 'delete']) {
        assert.equal(typeof watcher[kind], 'function', `${kind} is handled`);
      }

      fs.writeFileSync(path.join(fresh, '.canvas-sync.json'), '{}\n');
      events = [];
      await watcher.create();
      assert.deepEqual(canvasKeyWrites(), [true], 'a sync file shows them');

      fs.rmSync(path.join(fresh, '.canvas-sync.json'));
      fs.writeFileSync(path.join(fresh, '.env'), 'CANVAS_COURSE_ID=\n');
      events = [];
      await watcher.change();
      assert.deepEqual(canvasKeyWrites(), [false], 'a blank value is unset');

      fs.writeFileSync(path.join(fresh, '.env'), 'CANVAS_COURSE_ID=42\n');
      events = [];
      await watcher.change();
      assert.deepEqual(
        canvasKeyWrites(),
        [true],
        '.env set by init shows them',
      );
    } finally {
      for (const key of keys) {
        if (saved[key] === undefined) delete process.env[key];
        else process.env[key] = saved[key];
      }
      vscodeStub.workspace.createFileSystemWatcher = originalWatcher;
      vscodeStub.workspace.workspaceFolders = original;
      extension.activate({ subscriptions: [] });
      fs.rmSync(fresh, { recursive: true, force: true });
    }
  });

  it('refuses the TOC export when the file is gone, and un-arms the menu', async () => {
    // The shape a watcher misses: `exports/` removed wholesale is one folder
    // event, not a delete of the file inside it. Without this the command
    // asked for a format and then failed in the terminal.
    await registered['coursewright.exportCourseToc']();

    assert.equal(of('error').length, 1);
    assert.match(of('error')[0].text, /exports\/toc\.md/);
    assert.deepEqual(of('quickpick'), [], 'and it asks for nothing first');
    assert.deepEqual(tocKeyWrites(), [false]);
  });

  it('exports the curated list, and leaves the key as it found it', async () => {
    // Run all the way through, format and all. Stopping at the format pick
    // would leave everything past it unpinned — including the disarm this
    // command used to do, whose absence is the point of the test.
    answers.quickPick = (items) => items.find((item) => item.format === 'pdf');
    const exportsDir = path.join(workspace, 'exports');
    fs.mkdirSync(exportsDir, { recursive: true });
    fs.writeFileSync(path.join(exportsDir, 'toc.md'), '- one\n');
    try {
      await registered['coursewright.exportCourseToc']();
    } finally {
      fs.rmSync(exportsDir, { recursive: true, force: true });
    }

    assert.deepEqual(of('error'), [], 'the file is there: nothing to refuse');
    assert.equal(of('quickpick').length, 1, 'it asks for a format, once');
    const sent = of('terminal.send');
    assert.equal(sent.length, 1, 'and streams the export into a terminal');
    // Quoted, because it is a value: the `q` the builder is handed is the
    // quoting function of the terminal that receives the line, and the stub
    // shell here is bash.
    assert.equal(
      sent[0].text,
      "npx --no-install coursewright export --toc 'exports/toc.md' --format 'pdf'",
    );
    assert.deepEqual(
      tocKeyWrites(),
      [],
      'exporting the list does not remove it: the key has to stay armed, or ' +
        'the same list cannot be exported to the other format as well',
    );
  });

  describe('an existing curated TOC', () => {
    let exportsDir;
    let tocPath;

    beforeEach(() => {
      exportsDir = path.join(workspace, 'exports');
      tocPath = path.join(exportsDir, 'toc.md');
      fs.mkdirSync(exportsDir, { recursive: true });
      fs.writeFileSync(tocPath, '- my curated line\n');
    });

    afterEach(() => {
      vscodeStub.workspace.textDocuments = undefined;
      fs.rmSync(exportsDir, { recursive: true, force: true });
    });

    /** Answer the scope pick with the TOC option, then `then` for the next. */
    function chooseToc(then) {
      answers.quickPick = (items) =>
        items.find((item) => item.scope === 'toc') || then(items);
    }

    it('opens the existing selection by default, regenerating nothing', async () => {
      chooseToc((items) => items.find((item) => item.action === 'open'));
      await registered['coursewright.exportCourse']();
      assert.deepEqual(spawns, [], 'export-toc never ran');
      assert.equal(fs.readFileSync(tocPath, 'utf8'), '- my curated line\n');
      const second = of('quickpick')[1];
      assert.equal(second.items[0].action, 'open', 'open is the default');
    });

    it('regenerates only after a modal yes, with --force', async () => {
      chooseToc((items) => items.find((item) => item.action === 'regenerate'));
      await registered['coursewright.exportCourse']();
      assert.deepEqual(spawns, [], 'no answer to the modal, no regeneration');

      answers.warning = 'Regenerate';
      events = [];
      await registered['coursewright.exportCourse']();
      assert.equal(spawns.length, 1);
      assert.deepEqual(spawns[0].args.slice(1), ['export-toc', '--force']);
    });

    it('saves a dirty TOC editor before exporting it', async () => {
      const doc = {
        uri: { fsPath: tocPath },
        isDirty: true,
        save() {
          events.push({ kind: 'save' });
          this.isDirty = false;
          return Promise.resolve(true);
        },
      };
      vscodeStub.workspace.textDocuments = [doc];
      answers.quickPick = (items) =>
        items.find((item) => item.format === 'pdf');
      await registered['coursewright.exportCourseToc']();
      assert.equal(of('save').length, 1);
      assert.equal(of('terminal.send').length, 1);
    });

    it('exports nothing when that save fails', async () => {
      vscodeStub.workspace.textDocuments = [
        {
          uri: { fsPath: tocPath },
          isDirty: true,
          save: () => Promise.resolve(false),
        },
      ];
      answers.quickPick = (items) =>
        items.find((item) => item.format === 'pdf');
      await registered['coursewright.exportCourseToc']();
      assert.deepEqual(of('terminal.send'), []);
      assert.match(of('error')[0].text, /Could not save exports\/toc\.md/);
    });
  });

  it('settles a run whose reporting throws, and keeps the queue moving', async () => {
    // A disposed output channel, a stdout that is not the string it is read
    // as: anything in the completion callback can throw, and a throw that
    // skipped resolve() would hold the queue for the rest of the session.
    cp.execFile = (file, args, options, callback) => {
      spawns.push({ file, args, options });
      setTimeout(() => {
        callback(null, {
          trimEnd() {
            throw new Error('channel closed');
          },
        });
      }, 5);
      return { pid: 1 };
    };
    const wedger = runCli(['rename-item', '--path', 'x']);
    // Long enough for that callback to have run and thrown. Swapping the stub
    // any sooner would hand the good one to the run itself, which the queue
    // starts a microtask later.
    await sleep(60);

    cp.execFile = (file, args, options, callback) => {
      spawns.push({ file, args, options });
      setTimeout(() => callback(null, 'after\n', ''), 5);
      return { pid: 1 };
    };
    const after = runCli(['validate']);

    assert.equal(
      await Promise.race([wedger, sleep(1000).then(() => 'HUNG')]),
      false,
      'the run that could not be reported has to settle, as a failure',
    );
    assert.equal(
      await Promise.race([after, sleep(1000).then(() => 'HUNG')]),
      true,
      'the command behind it must still run',
    );
    assert.equal(of('error').length, 1);
    assert.match(of('error')[0].text, /channel closed/);
  });
});
