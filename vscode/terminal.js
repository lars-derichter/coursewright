const vscode = require('vscode');
const {
  cliEntryPoint,
  commandLineFor,
  missingCliMessage,
  unstartableFolderMessage,
  pickTerminal,
  shellFlavour,
  shellQuote,
  terminalNumber,
} = require('./helpers');
const { untrustedMessage } = require('./workspace');

/**
 * The shared terminals the streaming commands type into, and the quoting that
 * makes a command line safe to type into one of them.
 *
 * Every value a command line carries is quoted, by the `q` `runInTerminal`
 * hands the builder, and `quoterFor` is the only place `shellQuote` is called
 * from — so no handler anywhere can quote for a shell of its own choosing.
 */

const TERMINAL_BASE_NAME = 'Coursewright';

// The terminals this extension streams commands into, most recently used
// last. `busy` means a sendText now would land inside whatever runs there:
// while `npx coursewright sync` waits at a conflict prompt, a second command line
// would be read as that prompt's answer. Shell integration events flip the
// flag precisely; a terminal without them counts as busy from the moment we
// send into it (`awaitingStart`), and rejoins the pool only when shell
// integration starts reporting in it mid-run, or by closing. When the sent
// command finishes before integration ever reports, the terminal stays busy
// until closed; the pickTerminal cap bounds how many such terminals can
// accumulate.
let terminalPool = [];

/** The workspace a new terminal opens in. Set once, at activation. */
let workspaceRoot;

function terminalPoolEntry(terminal) {
  return terminalPool.find((entry) => entry.terminal === terminal);
}

/** The quoting rules for the shell a terminal opened right now would run. */
function currentFlavour() {
  return shellFlavour(vscode.env.shell, process.platform);
}

/**
 * The `q` a command line is built with: quoting for the shell running in the
 * terminal that is about to receive the line.
 *
 * The single call site of `shellQuote` in this file, so that no handler can
 * quote for a shell of its own choosing. The flavour is always one that was
 * recorded when the terminal was opened: a value that has to be quoted is
 * typed into no other (`runInTerminal`, and `previewTerminalEntry` for the
 * preview).
 */
function quoterFor(flavour) {
  return (value) => shellQuote(value, flavour);
}

/**
 * Whether the workspace has a CLI for a typed command line to run, saying why
 * not when it has none or when VS Code does not trust the workspace it is in.
 *
 * Checked before anything is typed, for the case the guard exists for: a
 * project that depends on the engine and has not run `npm install`. There
 * `npx coursewright` finds no local binary and offers to download a release
 * from the npm registry. The lines themselves say `npx --no-install coursewright`,
 * which refuses instead, but an author should hear what to do rather than
 * read npx's refusal, and nothing should be typed that cannot run. The same
 * goes for a folder npm cannot start the CLI in on Windows
 * (`unstartableFolderMessage`).
 *
 * In a window without a folder there is no workspace to trust, and what helps
 * is the second message, which says which folder to open.
 */
function cliAvailable() {
  const refusal =
    (workspaceRoot ? untrustedMessage() : null) ??
    (cliEntryPoint(workspaceRoot) ? null : missingCliMessage(workspaceRoot)) ??
    unstartableFolderMessage(workspaceRoot);
  if (refusal === null) return true;
  vscode.window.showErrorMessage(`Coursewright: ${refusal}`);
  return false;
}

/**
 * Send a command line to a pooled terminal.
 *
 * `build` is handed the quoting function for the shell running in the terminal
 * that will actually receive the line, and returns the line:
 *
 *     runInTerminal((q) => `npx coursewright push --module ${q(moduleName)}`);
 *
 * Building after the pick rather than before is the whole point. Every value
 * interpolated into a command line has to be quoted — a search term is whatever
 * the author typed, and a folder name is whatever the author (or a Canvas pull)
 * created, and `01-intro; rm -rf ~` is a legal directory name on macOS and
 * Linux — but quoted *for which shell* is only settled once the terminal is
 * known. The pool outlives a change of default profile, so a terminal started
 * under Command Prompt is still running cmd after the author switches the
 * profile to PowerShell, and PowerShell's single quotes mean nothing to cmd:
 * `'a & calc'` typed there splits on the `&`. Quoting for the current profile
 * and then typing into a pooled terminal reopens exactly the hole this quoting
 * exists to close. Hence the stamp, recorded when the terminal is created and
 * used when it is reused.
 *
 * A terminal adopted from before a window reload has no knowable shell, so its
 * stamp is null, and the current profile would be a guess: the author could
 * have changed it across the reload, and a line quoted for PowerShell can run a
 * part of a value as a command in cmd. So a line that asks for `q` passes such
 * a terminal over (`recordedOnly` in `pickTerminal`) and takes one this window
 * opened, or a new one. A line without a value means the same in every shell
 * and still reuses it, with the profile for no more than the choice between
 * `npx` and `npx.cmd`.
 *
 * Whether a line asks is found by building it once for nothing, before the
 * pick: a builder only puts its line together, so building it twice gives the
 * same line and does nothing else. The second build is the one that is typed,
 * and it is quoted for the terminal the pick gave.
 *
 * A value the target shell cannot represent at all (see `shellQuote`) makes
 * `build` throw, and then nothing is created, shown or typed — the author gets
 * the reason instead of a mangled command line. So does a builder that throws
 * for a reason of its own, on either build.
 */
function runInTerminal(build) {
  if (!cliAvailable()) return;
  let commandStr;
  let choice;
  let reused;
  let flavour;
  try {
    let carriesValue = false;
    build(() => {
      carriesValue = true;
      return '';
    });
    choice = pickTerminal(terminalPool, TERMINAL_BASE_NAME, {
      recordedOnly: carriesValue,
    });
    reused = choice.action === 'reuse' ? terminalPool[choice.index] : null;
    flavour = reused?.flavour ?? currentFlavour();
    commandStr = commandLineFor(build(quoterFor(flavour)), flavour);
  } catch (error) {
    vscode.window.showErrorMessage(
      `Coursewright: ${error.message}. Nothing was run.`,
    );
    return;
  }

  let entry;
  if (reused) {
    entry = reused;
    terminalPool.splice(choice.index, 1);
    terminalPool.push(entry); // most recently used last
  } else {
    entry = {
      terminal: vscode.window.createTerminal({
        name: choice.name,
        cwd: workspaceRoot,
      }),
      name: choice.name,
      busy: false,
      awaitingStart: false,
      flavour,
    };
    terminalPool.push(entry);
  }
  entry.busy = true;
  entry.awaitingStart = true;
  entry.terminal.show();
  entry.terminal.sendText(commandStr);
}

/**
 * Wire the pool up to the window: adopt what survived a reload, and follow the
 * shell-integration events that say whether a terminal is free.
 */
function initTerminals({ context, workspaceRoot: root }) {
  workspaceRoot = root;

  // --- Terminal pool bookkeeping ---

  // Adopt pool-named terminals that survived a window reload, so a fresh
  // window does not stack a second "Coursewright" beside the old
  // one. Their state is unknowable, and unknowable means busy: each rejoins
  // the pool when shell integration activates in it, when it reports a
  // command ending, or by closing. Which shell they run is unknowable too, so
  // the flavour stamp stays null, and only a line without a value is typed into
  // one of them: see `runInTerminal`.
  for (const terminal of vscode.window.terminals) {
    if (terminalNumber(terminal.name, TERMINAL_BASE_NAME) !== null) {
      terminalPool.push({
        terminal,
        name: terminal.name,
        busy: true,
        awaitingStart: false,
        flavour: null,
      });
    }
  }

  context.subscriptions.push(
    vscode.window.onDidCloseTerminal((terminal) => {
      terminalPool = terminalPool.filter((e) => e.terminal !== terminal);
    }),
  );

  // Shell integration is the precise busy signal. Its events need VS Code >=
  // 1.93 (package.json requires that much), but the typeof checks keep an
  // older host on the sendText-marks-busy fallback instead of crashing here.
  if (
    typeof vscode.window.onDidStartTerminalShellExecution === 'function' &&
    typeof vscode.window.onDidEndTerminalShellExecution === 'function'
  ) {
    context.subscriptions.push(
      vscode.window.onDidStartTerminalShellExecution((event) => {
        const entry = terminalPoolEntry(event.terminal);
        if (entry) {
          entry.busy = true;
          entry.awaitingStart = false;
        }
      }),
      vscode.window.onDidEndTerminalShellExecution((event) => {
        const entry = terminalPoolEntry(event.terminal);
        if (entry) {
          entry.busy = false;
          entry.awaitingStart = false;
        }
      }),
    );
  }
  if (typeof vscode.window.onDidChangeTerminalShellIntegration === 'function') {
    context.subscriptions.push(
      vscode.window.onDidChangeTerminalShellIntegration((event) => {
        const entry = terminalPoolEntry(event.terminal);
        // Integration activates at a shell prompt, so nothing is running
        // there — unless it is a command we just sent that integration has
        // not reported started yet.
        if (entry && !entry.awaitingStart) entry.busy = false;
      }),
    );
  }
}

module.exports = {
  initTerminals,
  cliAvailable,
  runInTerminal,
  currentFlavour,
  quoterFor,
};
