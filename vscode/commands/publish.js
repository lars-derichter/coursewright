const vscode = require('vscode');
const path = require('path');
const { validateWorkspace } = require('../workspace');
const { runCli } = require('../runner');
const {
  canvasInUse,
  cliEntryPoint,
  hasPublishCommands,
} = require('../helpers');

/**
 * Publishing and unpublishing what tree rows stand for, and the whole course
 * from the palette. The CLI writes the key into the files; nothing reaches
 * Canvas before the next sync or push.
 */
function registerPublishCommands({ register, workspaceRoot }) {
  /** Whether the project's engine knows the commands; says so when it does not. */
  const engineKnowsThem = () => {
    // Without any engine the runner has the better message.
    if (!cliEntryPoint(workspaceRoot) || hasPublishCommands(workspaceRoot)) {
      return true;
    }
    vscode.window.showErrorMessage(
      "Coursewright: This project's Coursewright cannot publish or unpublish yet. Update it with `npm install coursewright@latest`, then try again.",
    );
    return false;
  };

  /**
   * Save the open editors of files the CLI is about to write. It changes the
   * file on disk, and an editor with changes of its own would then refuse its
   * next save over a conflict the author did not make.
   */
  const saveEditors = async (writes) => {
    for (const doc of vscode.workspace.textDocuments) {
      if (!doc.isDirty || doc.uri.scheme !== 'file') continue;
      const file = doc.uri.fsPath;
      if (!writes(file)) continue;
      const saved = await doc.save();
      if (saved && !doc.isDirty) continue;
      vscode.window.showErrorMessage(
        `Coursewright: Could not save ${path.basename(file)}, so nothing was published or unpublished. Save it, then try again.`,
      );
      return false;
    }
    return true;
  };

  /**
   * The paths of the rows a menu entry acts on, or null when it cannot. With
   * several rows selected VS Code hands over the one clicked and the whole
   * selection.
   */
  const pathsOf = async (row, selected, { everything = false } = {}) => {
    if (!validateWorkspace()) return null;
    let rows = (selected && selected.length > 0 ? selected : [row]).filter(
      (r) => r && (r.filePath || r.folderPath),
    );
    if (rows.length === 0) return null;
    if (!canvasInUse(workspaceRoot)) {
      // All but a subsection: a page, a file or a module marked as unpublished
      // stays off the website there, and a subsection is a heading on Canvas
      // and nothing else. The entries are not in its menu, so one can only
      // arrive here in a selection, and whoever selected it is told that it
      // was left out: its items stay where they are.
      const taken = rows.filter((r) => r.contextValue !== 'subheader');
      const left = rows.length - taken.length;
      if (taken.length === 0) {
        vscode.window.showInformationMessage(
          'Coursewright: In a course that does not use Canvas unpublishing a subsection hides nothing. Unpublish its items, or the module.',
        );
        return null;
      }
      if (left > 0) {
        vscode.window.showInformationMessage(
          `Coursewright: Left ${left} subsection${left === 1 ? '' : 's'} out. In a course that does not use Canvas a subsection hides nothing: publish or unpublish its items, or the module.`,
        );
      }
      rows = taken;
    }
    if (!engineKnowsThem()) return null;

    const paths = [...new Set(rows.map((r) => r.filePath || r.folderPath))];
    // The files that hold the keys: the item's own, or a `_category_.json`.
    const holders = rows.map((r) =>
      r.filePath && r.filePath.endsWith('.md')
        ? r.filePath
        : path.join(
            r.folderPath || path.dirname(r.filePath),
            '_category_.json',
          ),
    );
    const saved = await saveEditors(
      (file) =>
        holders.includes(file) ||
        (everything && paths.some((p) => file.startsWith(p + path.sep))),
    );
    return saved ? paths : null;
  };

  register('coursewright.publishItem', async (row, selected) => {
    const paths = await pathsOf(row, selected);
    if (paths) await runCli(['publish', '--', ...paths]);
  });

  register('coursewright.unpublishItem', async (row, selected) => {
    const paths = await pathsOf(row, selected);
    if (paths) await runCli(['unpublish', '--', ...paths]);
  });

  register('coursewright.publishFolder', async (row, selected) => {
    const paths = await pathsOf(row, selected, { everything: true });
    if (paths) await runCli(['publish', '--all', '--', ...paths]);
  });

  register('coursewright.unpublishFolder', async (row, selected) => {
    const paths = await pathsOf(row, selected, { everything: true });
    if (paths) await runCli(['unpublish', '--all', '--', ...paths]);
  });

  register('coursewright.publishCourse', async () => {
    if (!validateWorkspace() || !engineKnowsThem()) return;
    const choice = await vscode.window.showWarningMessage(
      'Mark every module and every item in the course as published?',
      {
        modal: true,
        detail:
          'Also the ones you unpublished yourself. Nothing changes on Canvas until you sync or push; after that students see all of it.',
      },
      'Publish Everything',
    );
    if (choice !== 'Publish Everything') return;
    const courseDir = path.join(workspaceRoot, 'course') + path.sep;
    if (await saveEditors((file) => file.startsWith(courseDir))) {
      await runCli(['publish', '--all']);
    }
  });
}

module.exports = { registerPublishCommands };
