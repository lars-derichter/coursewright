const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const {
  canvasInUse,
  canvasModuleUrl,
  getCanvasId,
  getModuleCanvasId,
  isWebUrl,
  normaliseCanvasBaseUrl,
  readEnvConfig,
  readFrontmatter,
  readSyncState,
  stateEnvMismatch,
} = require('../helpers');

/**
 * The guide that explains a .env and a sync state naming two courses: in the
 * docs the installed package carries, or in the project's own `docs/` in a
 * course made from the 1.x template. The first is the one a message names
 * when neither is there.
 */
const NEW_YEAR_GUIDES = [
  path.join('node_modules', 'coursewright', 'docs', 'new-academic-year.md'),
  path.join('docs', 'new-academic-year.md'),
];

/**
 * The value `coursewright.canvasInUse` was last set to, once VS Code has taken it;
 * null before the first set. Read by the extension-host smoke test, which has
 * no other way to see a context key.
 */
let shownCanvasInUse = null;

/** What `coursewright.canvasInUse` holds now: see `registerCanvasCommands`. */
function currentCanvasInUse() {
  return shownCanvasInUse;
}

/**
 * Opening what a tree row stands for, in a browser: its Canvas object, or for
 * an external URL item the URL itself. And the context key that keeps every
 * Canvas command out of sight in a course that does not use Canvas.
 */
function registerCanvasCommands({
  context,
  register,
  workspaceRoot,
  courseTreeProvider,
}) {
  // --- Whether the course uses Canvas ---
  //
  // `coursewright.canvasInUse` hides Sync, Push, Pull and Status in the view's title
  // menu and on module rows, the inline Push and Open in Canvas, and the sync
  // commands, their dry runs and the two resets in the palette; while it is
  // false the title menu offers "Coursewright: Init (Canvas Setup)" instead. The
  // rule is `canvasInUse` in helpers.js, the CLI's own (lib/project/canvas-in-use.js),
  // which hides the same commands from `npx coursewright --help`.
  //
  // Set at activation, because context keys do not survive a reload, and again
  // whenever `.env` or `.canvas-sync.json` appears, changes or goes: `init`
  // writes both, so its last step is what brings the commands into view.
  const refreshCanvasInUse = async () => {
    const inUse = canvasInUse(workspaceRoot);
    await vscode.commands.executeCommand(
      'setContext',
      'coursewright.canvasInUse',
      inUse,
    );
    shownCanvasInUse = inUse;
  };
  refreshCanvasInUse();
  if (workspaceRoot) {
    // What the tree marks as unpublished depends on the same two files.
    const canvasChanged = async () => {
      await refreshCanvasInUse();
      courseTreeProvider.refresh();
    };
    const canvasWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(workspaceRoot, '{.env,.canvas-sync.json}'),
    );
    canvasWatcher.onDidCreate(canvasChanged);
    canvasWatcher.onDidChange(canvasChanged);
    canvasWatcher.onDidDelete(canvasChanged);
    context.subscriptions.push(canvasWatcher);
  }

  // --- Open in Canvas ---
  register('coursewright.openInCanvas', async (treeItem) => {
    if (!workspaceRoot) return;
    const env = readEnvConfig(workspaceRoot);
    const apiUrl = env.CANVAS_API_URL;
    const courseId = env.CANVAS_COURSE_ID;

    if (!apiUrl || !courseId) {
      vscode.window.showWarningMessage(
        'Coursewright: No Canvas API configuration found. Run "Coursewright: Init (Canvas Setup)" first.',
      );
      return;
    }

    // A web address only, as for a link item below: `.env` comes with the
    // folder, and the system's handler opens a file: or vscode: address, a
    // program in the folder included, as readily as a site.
    if (!isWebUrl(normaliseCanvasBaseUrl(apiUrl))) {
      vscode.window.showWarningMessage(
        `Coursewright: CANVAS_API_URL in .env is "${apiUrl}", which is not a web address, so nothing was opened. Only an http:// or https:// address is opened.`,
      );
      return;
    }

    // The ids come from the sync state and the host and course from .env. If
    // the two name different courses, every URL built here points an id at a
    // course it does not belong to, which is the check the CLI makes before
    // it uses the state at all (assertStateMatchesEnv).
    const mismatch = stateEnvMismatch(readSyncState(workspaceRoot), env);
    if (mismatch) {
      await courseMismatch(workspaceRoot, mismatch);
      return;
    }

    const baseUrl = normaliseCanvasBaseUrl(apiUrl);

    if (treeItem?.contextValue === 'module') {
      // A module is keyed in the sync state by its folder name, not by a path,
      // so its id comes from the module entry rather than from getCanvasId. A
      // module never pushed has none, and lands on the plain modules page,
      // which says so rather than leaving the author to wonder where it is.
      const moduleId = getModuleCanvasId(
        workspaceRoot,
        treeItem.moduleFolderName,
      );
      if (!moduleId) {
        vscode.window.showInformationMessage(
          "Coursewright: This module has not been pushed to Canvas yet, so the course's modules page opens instead.",
        );
      }
      vscode.env.openExternal(
        vscode.Uri.parse(canvasModuleUrl(baseUrl, courseId, moduleId)),
      );
      return;
    }

    if (!treeItem?.filePath) return;

    const canvasId = getCanvasId(workspaceRoot, treeItem.filePath);
    if (!canvasId) {
      vscode.window.showInformationMessage(
        treeItem.contextValue === 'external_url'
          ? 'Coursewright: This link has not been pushed to Canvas yet. "Open External Link" in its right-click menu opens the URL itself.'
          : 'Coursewright: This item has not been pushed to Canvas yet.',
      );
      return;
    }

    const canvasType = treeItem.contextValue;
    let url;
    if (canvasType === 'assignment') {
      url = `${baseUrl}/courses/${courseId}/assignments/${canvasId}`;
    } else if (canvasType === 'discussion') {
      url = `${baseUrl}/courses/${courseId}/discussion_topics/${canvasId}`;
    } else if (canvasType === 'quiz') {
      url = `${baseUrl}/courses/${courseId}/quizzes/${canvasId}`;
    } else if (canvasType === 'file') {
      url = `${baseUrl}/courses/${courseId}/files/${canvasId}`;
    } else if (
      canvasType === 'external_url' ||
      canvasType === 'external_tool'
    ) {
      // A link and an LTI launch are nothing but a module item, so the item is
      // the thing to open. canvas_id holds that item's id for both types. The
      // URL a link points at is "Open External Link", below.
      url = `${baseUrl}/courses/${courseId}/modules/items/${canvasId}`;
    } else {
      // Pages — canvas_id is the page slug or numeric id; Canvas accepts both
      url = `${baseUrl}/courses/${courseId}/pages/${canvasId}`;
    }

    vscode.env.openExternal(vscode.Uri.parse(url));
  });

  // --- Open External Link ---
  // The URL an external URL item points at, straight from its frontmatter. No
  // Canvas configuration is involved, so it works before Init and before the
  // first push. Open in Canvas used to do this for a link row, but only past
  // its check for .env, so a course with no Canvas set up could not open its
  // own links.
  register('coursewright.openExternalLink', (treeItem) => {
    if (!treeItem?.filePath) return;
    const { externalUrl } = readFrontmatter(treeItem.filePath);
    if (!externalUrl) {
      vscode.window.showWarningMessage(
        'Coursewright: This item has no external_url in its frontmatter.',
      );
      return;
    }
    // A web address only: the system handler would open a file: or vscode:
    // address as readily, and `validate` refuses one.
    if (!isWebUrl(externalUrl)) {
      vscode.window.showWarningMessage(
        `Coursewright: The external_url of this item, "${externalUrl}", is not a web address, so it was not opened. Only an http:// or https:// address is opened.`,
      );
      return;
    }
    vscode.env.openExternal(vscode.Uri.parse(externalUrl, true));
  });
}

/**
 * Explain that `.env` and `.canvas-sync.json` name different courses, with a
 * button to the guide when the project carries it.
 */
async function courseMismatch(workspaceRoot, differences) {
  const found = NEW_YEAR_GUIDES.find((relative) =>
    fs.existsSync(path.join(workspaceRoot, relative)),
  );
  const named = (found || NEW_YEAR_GUIDES[0]).split(path.sep).join('/');
  const guide = found && path.join(workspaceRoot, found);
  const hasGuide = Boolean(found);
  const choice = await vscode.window.showErrorMessage(
    `Coursewright: .env and .canvas-sync.json name different Canvas courses: the sync state describes ${differences.join(', and ')}. The ids in it would open the wrong course. Point .env back at the course this project pushes to, or reset the sync state if you meant to switch; ${named} explains both.`,
    ...(hasGuide ? ['Open Guide'] : []),
  );
  if (choice === 'Open Guide') {
    const doc = await vscode.workspace.openTextDocument(guide);
    await vscode.window.showTextDocument(doc);
  }
}

module.exports = { currentCanvasInUse, registerCanvasCommands };
