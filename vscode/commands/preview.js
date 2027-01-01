const vscode = require('vscode');
const http = require('http');
const { validateWorkspace } = require('../workspace');
const { cliAvailable, currentFlavour, quoterFor } = require('../terminal');
const {
  bareDigits,
  classifyPreviewResponse,
  commandLineFor,
  previewPort,
  previewTerminalEntry,
  readSiteTitle,
} = require('../helpers');
const { setting } = require('../settings');

/**
 * The Docusaurus dev server: start it in a terminal of its own, poll until it
 * answers, then open it.
 */

/** The name the preview terminal is opened and found under. */
const PREVIEW_TERMINAL_NAME = 'Coursewright: Preview';

/**
 * The preview terminal and the shell it is running: `{ terminal, flavour }`.
 *
 * The preview keeps a terminal of its own, outside the pool: it is named, it
 * holds one long-running command, and nothing else may be typed into it. It
 * carries the same kind of stamp the pool entries do, bound to the terminal
 * object rather than to the name, and the value in its line is quoted for that
 * shell. A terminal under the name that this window did not open has no stamp
 * (`previewTerminalEntry`); it is used all the same, because that one value is
 * the port, which is digits and reads the same in every shell.
 */
let previewEntry = null;

/**
 * The startup in progress, per workspace root: `{ closed }`, set while this
 * extension is polling a server it just started. A second Preview during that
 * time used to type a second start into the terminal already running one; now it
 * says the preview is on its way and leaves the first startup to finish.
 * Held in memory: a window reload forgets it, and the probe then finds the
 * running server anyway.
 */
const startups = new Map();

function registerPreviewCommands({ register, workspaceRoot }) {
  // --- Preview (Docusaurus dev server) ---
  register('coursewright.preview', async () => {
    if (!validateWorkspace()) return;
    if (!cliAvailable()) return;

    // Read here rather than at activation: a setting changed to get out of a
    // port clash has to work on the next preview, not after a reload.
    const { port, rejected } = previewPort(setting('previewPort'));
    if (rejected !== null) {
      // A number is shown as itself: JSON renders NaN and Infinity as `null`,
      // which reads as though nothing had been set at all.
      const shown =
        typeof rejected === 'number'
          ? String(rejected)
          : JSON.stringify(rejected);
      vscode.window.showWarningMessage(
        `Coursewright: coursewright.previewPort is ${shown}, which is not a port number. Using ${port}.`,
      );
    }

    const url = `http://localhost:${port}`;
    const expectedTitle = readSiteTitle(workspaceRoot);

    if (startups.has(workspaceRoot)) {
      vscode.window.showInformationMessage(
        'Coursewright: The preview is still starting; it opens as soon as the server answers.',
      );
      return;
    }

    // Claimed before the first probe, which awaits: a second click during it
    // has to find the startup already under way.
    const startup = { closed: false };
    startups.set(workspaceRoot, startup);

    const found = await probe(url, expectedTitle);
    if (found !== 'down') {
      startups.delete(workspaceRoot);
      if (found === 'ours') vscode.env.openExternal(vscode.Uri.parse(url));
      else portConflict(port);
      return;
    }

    // The one value the line carries. `previewPort` has held it to a whole
    // number, and digits need no quoting in any shell, so the line may go into
    // a Preview terminal that was open before the window reloaded, whose shell
    // nobody here knows: no second one opens under the name. Anything but
    // digits would have to be quoted, and gets a terminal of this window's.
    const digits = bareDigits(port);
    previewEntry = previewTerminalEntry(
      vscode.window.terminals,
      PREVIEW_TERMINAL_NAME,
      previewEntry,
      { unquoted: digits !== null },
    );
    if (!previewEntry) {
      previewEntry = {
        terminal: vscode.window.createTerminal({
          name: PREVIEW_TERMINAL_NAME,
          cwd: workspaceRoot,
        }),
        flavour: currentFlavour(),
      };
    }
    const previewTerminal = previewEntry.terminal;
    previewTerminal.show();
    // The preview terminal is not in the pool, so it carries a stamp of its
    // own. In a terminal this window opened the port is quoted like any other
    // value a command line carries. In one it did not open the port goes in as
    // its digits, and the current profile decides no more than between `npx`
    // and `npx.cmd`, as for a line without a value in the pool.
    //
    // The CLI's own `preview`, not `npm start`: every engine this extension
    // supports has it, and it does not depend on what the project's
    // package.json scripts are called.
    const q =
      previewEntry.flavour === null
        ? () => digits
        : quoterFor(previewEntry.flavour);
    previewTerminal.sendText(
      commandLineFor(
        `npx --no-install coursewright preview --port ${q(port)}`,
        previewEntry.flavour ?? currentFlavour(),
      ),
    );

    // Polling stops when the terminal running the server is closed: nothing
    // is going to answer, and two minutes of a progress spinner would say
    // otherwise.
    const closeListener = vscode.window.onDidCloseTerminal((closed) => {
      if (closed === previewTerminal) startup.closed = true;
    });

    // Poll until the dev server answers (cold starts take a while), then open
    vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Window,
        title: 'Coursewright: starting preview…',
      },
      async () => {
        try {
          for (let i = 0; i < 60; i++) {
            await new Promise((r) => setTimeout(r, 2000));
            if (startup.closed) {
              vscode.window.showWarningMessage(
                'Coursewright: The Preview terminal was closed before the server answered.',
              );
              return;
            }
            const state = await probe(url, expectedTitle);
            if (state === 'ours') {
              vscode.env.openExternal(vscode.Uri.parse(url));
              return;
            }
            if (state === 'foreign') {
              portConflict(port);
              return;
            }
          }
          vscode.window.showWarningMessage(
            'Coursewright: Preview server did not start within 2 minutes. Check the Preview terminal.',
          );
        } finally {
          startups.delete(workspaceRoot);
          closeListener.dispose();
        }
      },
    );
  });
}

/**
 * Something other than this course's site answers on the port: another
 * application, another course's preview, or an error page. Opening it would
 * show the wrong thing as the preview, so say so, and offer the setting that
 * moves the preview elsewhere.
 */
async function portConflict(port) {
  const choice = await vscode.window.showErrorMessage(
    `Coursewright: Port ${port} answers, but not with this course's preview. Another application or another course is using it. Set coursewright.previewPort to a free port and run Coursewright: Preview again.`,
    'Open Settings',
  );
  if (choice === 'Open Settings') {
    vscode.commands.executeCommand(
      'workbench.action.openSettings',
      'coursewright.previewPort',
    );
  }
}

/** How much of a response body the probe reads: the head is near the top. */
const PROBE_BODY_LIMIT = 64 * 1024;

/**
 * What answers on the preview URL: 'down' when nothing does (or not within
 * the timeout, which is also what a dev server still compiling looks like),
 * otherwise classifyPreviewResponse's verdict on the status and the start of
 * the body.
 */
function probe(url, expectedTitle) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length >= PROBE_BODY_LIMIT) res.destroy();
      });
      const done = () =>
        resolve(classifyPreviewResponse(res.statusCode, body, expectedTitle));
      res.on('end', done);
      res.on('close', done);
      res.on('error', done);
    });
    req.on('error', () => resolve('down'));
    req.setTimeout(3000, () => {
      req.destroy();
      resolve('down');
    });
  });
}

module.exports = { registerPreviewCommands };
