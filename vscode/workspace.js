const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { courseWorkspaceRoot, engineVersionWarning } = require('./helpers');
const manifest = require('./package.json');

/**
 * Is there a folder open at all, and does it look like a course project?
 *
 * Both questions are asked here rather than in each of the thirty command
 * handlers, and the answers travel differently: no folder is a refusal, no
 * course/ is a warning the command runs past.
 */

/** The course project among the open folders; see `courseWorkspaceRoot`. */
function getWorkspaceRoot() {
  return courseWorkspaceRoot(
    (vscode.workspace.workspaceFolders || []).map((f) => f.uri.fsPath),
  );
}

/**
 * The workspace root, or null when no folder is open at all — the one case in
 * which a command cannot run and the caller has to give up.
 *
 * A workspace without a course/ directory is not that case. It draws a warning
 * naming the command that sets a course up, and the root is returned anyway, so
 * Setup and the other commands that write course/ still run.
 */
function validateWorkspace() {
  const root = getWorkspaceRoot();
  if (!root) {
    vscode.window.showErrorMessage('Coursewright: No workspace folder open.');
    return null;
  }

  const courseDir = path.join(root, 'course');
  if (!fs.existsSync(courseDir)) {
    vscode.window.showWarningMessage(
      'Coursewright: No course/ directory found. Run "Coursewright: Setup (First-Run Wizard)" to create one.',
    );
  }

  return root;
}

/**
 * Why nothing may be started in this workspace, or null when it may.
 *
 * The CLI every command runs is the workspace's own code, under `node_modules/`
 * or in `cli/`, so in a workspace the author has not trusted the extension
 * reads files for the tree and starts no process. `refusingUntrusted` below asks
 * here before a command does anything, and so do the two places that start a
 * process, behind it and for a drop in the tree: `execCli` in `runner.js`,
 * before it asks a `node` for its version, and `cliAvailable` in `terminal.js`,
 * for the pool and for Preview. They ask on every run, so nothing has to follow
 * once the author gives the trust.
 *
 * @returns {string|null}
 */
function untrustedMessage() {
  if (vscode.workspace.isTrusted) return null;
  return (
    'VS Code does not trust this workspace, and a command would run the ' +
    'Coursewright installed in it. Run "Workspaces: Manage Workspace Trust" ' +
    'from the Command Palette to trust it, then try again.'
  );
}

/**
 * The commands that start no process, and so work in any workspace. A command
 * that is not in here is refused in one that is not trusted, which is what a
 * new one gets until somebody has looked at it
 * (`test/vscode/extension.live.test.js` runs every command and holds the list
 * to what they do).
 */
const STARTS_NOTHING = new Set([
  'coursewright.mergeClearSource',
  'coursewright.mergeSetSource',
  'coursewright.openExternalLink',
  'coursewright.openInCanvas',
  'coursewright.refreshTree',
]);

/**
 * The handler to register for a command: its own, or one that says first that
 * the workspace is not trusted and then does nothing. An author who is going to
 * be refused should hear it before the questions, not after the last answer.
 *
 * Without a folder there is no Coursewright to refuse, and the handler has the
 * better message.
 *
 * @param {string} id
 * @param {(...args: any[]) => any} handler
 * @returns {(...args: any[]) => any}
 */
function refusingUntrusted(id, handler) {
  if (STARTS_NOTHING.has(id)) return handler;
  return (...args) => {
    const refusal = getWorkspaceRoot() ? untrustedMessage() : null;
    if (refusal === null) return handler(...args);
    vscode.window.showErrorMessage(`Coursewright: ${refusal}`);
  };
}

/** Set once the version check has run, so it warns once per session. */
let engineChecked = false;

/**
 * Warn when the project's engine is outside the range this extension declares
 * (`coursewright.engine` in its manifest), naming which side to update. Once
 * per session, at activation; silent when the version cannot be read.
 *
 * A failure here is logged and goes no further: a manifest range the parser
 * refuses is a packaging mistake `npm test` already catches, and it must not
 * stop the extension from activating.
 *
 * @param {string|undefined} workspaceRoot
 * @param {{appendLine: (line: string) => void}} [log]
 */
function warnIfEngineOutOfRange(workspaceRoot, log) {
  if (engineChecked || !workspaceRoot) return;
  engineChecked = true;
  let warning;
  try {
    warning = engineVersionWarning(
      workspaceRoot,
      manifest.coursewright && manifest.coursewright.engine,
      manifest.version,
    );
  } catch (error) {
    if (log) log.appendLine(`Engine version check skipped: ${error.message}`);
    return;
  }
  if (warning) {
    if (log) log.appendLine(warning);
    vscode.window.showWarningMessage(`Coursewright: ${warning}`);
  }
}

module.exports = {
  getWorkspaceRoot,
  refusingUntrusted,
  untrustedMessage,
  validateWorkspace,
  warnIfEngineOutOfRange,
};
