const vscode = require('vscode');
const path = require('path');
const { CourseTreeProvider } = require('./CourseTreeProvider');
const {
  getWorkspaceRoot,
  refusingUntrusted,
  warnIfEngineOutOfRange,
} = require('./workspace');
const { initTerminals } = require('./terminal');
const {
  initRunner,
  runCli,
  runCliResult,
  runRefusal,
  showLog,
} = require('./runner');
const { initPickers } = require('./pickers');
const { registerStreamingCommands } = require('./commands/streaming');
const { registerModuleCommands } = require('./commands/modules');
const { registerItemCommands } = require('./commands/items');
const { registerExportCommands } = require('./commands/export');
const { registerCanvasCommands } = require('./commands/canvas');
const { registerPreviewCommands } = require('./commands/preview');
const { registerPublishCommands } = require('./commands/publish');

// --- Activation ---
//
// Wiring, and nothing else. Every handler lives in `commands/`, and the three
// things they all reach for — the shared terminals, the silent CLI runner and
// the palette pickers — each own a file of their own. What is left here is the
// order those are put together in, and the two views the extension contributes.

function activate(context) {
  // Upgrade code, removable from 2.2.0 on: the old setting names.
  require('./settings').registerSettingFallback(require('./legacy-settings'));
  // The same: a course that has not taken its publish state from Canvas.
  require('./helpers').registerPublishFallback(
    require('./legacy-publish-fallback'),
  );
  // And an install from before the extension had its present id.
  require('./legacy-installs')(context);
  const workspaceRoot = getWorkspaceRoot();
  const outputChannel = vscode.window.createOutputChannel('Coursewright');
  context.subscriptions.push(outputChannel);
  warnIfEngineOutOfRange(workspaceRoot, outputChannel);

  // --- Tree view ---
  const courseTreeProvider = new CourseTreeProvider(workspaceRoot, {
    runCli,
    runCliResult,
    runRefusal,
    showLog,
  });
  const treeView = vscode.window.createTreeView('coursewright.tree', {
    treeDataProvider: courseTreeProvider,
    dragAndDropController: courseTreeProvider,
    showCollapseAll: true,
    canSelectMany: true,
  });
  context.subscriptions.push(treeView);

  initPickers({ workspaceRoot });
  initTerminals({ context, workspaceRoot });
  initRunner({ workspaceRoot, outputChannel, courseTreeProvider });

  const register = (id, handler) => {
    context.subscriptions.push(
      vscode.commands.registerCommand(id, refusingUntrusted(id, handler)),
    );
  };

  register('coursewright.refreshTree', () => courseTreeProvider.refresh());

  // File watcher for auto-refresh
  if (workspaceRoot) {
    const coursePattern = new vscode.RelativePattern(
      path.join(workspaceRoot, 'course'),
      '**/*',
    );
    const watcher = vscode.workspace.createFileSystemWatcher(coursePattern);
    let refreshTimer;
    const debouncedRefresh = () => {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => courseTreeProvider.refresh(), 500);
    };
    watcher.onDidCreate(debouncedRefresh);
    watcher.onDidDelete(debouncedRefresh);
    watcher.onDidChange(debouncedRefresh);
    context.subscriptions.push(watcher);
  }

  // Select the row a command just created, renamed or moved, so the author
  // sees where it went. A path the tree does not show, or a view VS Code
  // cannot reveal into, is left alone: the command itself has succeeded.
  const revealInTree = async (absPath) => {
    const element = courseTreeProvider.findItem(absPath);
    if (!element) return;
    try {
      await treeView.reveal(element, { select: true, focus: false });
    } catch {
      /* the row went again before VS Code drew it; nothing to show */
    }
  };

  const wiring = {
    context,
    register,
    workspaceRoot,
    courseTreeProvider,
    revealInTree,
  };
  registerStreamingCommands(wiring);
  registerModuleCommands(wiring);
  registerItemCommands(wiring);
  registerPublishCommands(wiring);
  registerExportCommands(wiring);
  registerCanvasCommands(wiring);
  registerPreviewCommands(wiring);
}

function deactivate() {}

module.exports = { activate, deactivate };
