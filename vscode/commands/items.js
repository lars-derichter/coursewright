const vscode = require('vscode');
const path = require('path');
const fs = require('fs');
const { validateWorkspace } = require('../workspace');
const { runCli, runCliResult } = require('../runner');
const {
  activeCourseLocation,
  confirmMerge,
  listEntries,
  pickItemPath,
  pickModuleFolder,
  resolveItemPath,
} = require('../pickers');
const {
  canvasInUse,
  courseLocation,
  deleteItemPrompt,
  isCourseItemLocation,
  isWebUrl,
  itemDisplayName,
  newItemTypes,
  renameRequested,
  resultTarget,
  seedsDestination,
  validatePoints,
} = require('../helpers');

/**
 * Everything done to one item: making, renaming, reordering, moving it to
 * another module, deleting it, merging two of them and splitting one in half.
 */
function registerItemCommands({
  register,
  workspaceRoot,
  courseTreeProvider,
  revealInTree = async () => {},
}) {
  /**
   * Where a structural run left the item it acted on: a new markdown item is
   * opened for writing, anything else (a renamed or moved item, a subsection,
   * an imported file) is selected in the tree. A run that failed, or reported
   * nothing, shows nothing more.
   */
  const showOutcome = async (outcome, { open = false } = {}) => {
    if (!outcome.ok) return;
    const target = resultTarget(workspaceRoot, outcome.result);
    if (!target) return;
    if (open && target.endsWith('.md')) {
      const doc = await vscode.workspace.openTextDocument(target);
      await vscode.window.showTextDocument(doc);
      return;
    }
    await revealInTree(target);
  };

  // --- Item commands (context-aware) ---

  register('coursewright.newItem', async (treeItem) => {
    if (!validateWorkspace()) return;

    let moduleFolder = treeItem?.moduleFolderName;
    let subsection =
      treeItem?.contextValue === 'subheader'
        ? path.basename(treeItem.folderPath)
        : null;
    if (!moduleFolder) {
      moduleFolder = await pickModuleFolder('Select module for the new item');
      if (!moduleFolder) return;
    }

    // Where the item lands decides which types are on offer: a subsection
    // cannot hold another one. See `newItemTypes`.
    const type = await vscode.window.showQuickPick(
      newItemTypes({ inSubsection: subsection != null }),
      { placeHolder: 'Type of the new item' },
    );
    if (!type) return;

    const args = ['new-item', '--module', moduleFolder, '--type', type.type];
    if (subsection) args.push('--subsection', subsection);

    if (type.type === 'file') {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false,
        openLabel: 'Add file',
      });
      if (!picked || picked.length === 0) return;
      args.push('--file', picked[0].fsPath);
    } else {
      const name = await vscode.window.showInputBox({
        prompt: `Name for the new ${type.label.toLowerCase()}`,
        validateInput: (v) => (v.trim() ? null : 'Name is required'),
      });
      if (!name) return;
      args.push('--name', name.trim());

      if (type.type === 'url') {
        const url = await vscode.window.showInputBox({
          prompt: 'URL',
          validateInput: (v) =>
            isWebUrl(v)
              ? null
              : 'Enter a web address, starting with http:// or https:// and without spaces (write a space as %20)',
        });
        if (!url) return;
        args.push('--url', url);
      } else if (type.type === 'assignment') {
        const points = await vscode.window.showInputBox({
          prompt: 'Points possible',
          value: '100',
          validateInput: validatePoints,
        });
        if (points === undefined) return;
        // Cleared box means the pre-filled default, the way the CLI's own
        // prompt reads an empty answer.
        args.push('--points', points.trim() || '100');
      }
    }

    await showOutcome(await runCliResult(args), { open: true });
  });

  register('coursewright.renameItem', async (treeItem) => {
    if (!validateWorkspace()) return;
    const itemPath = await resolveItemPath(treeItem, 'Select item to rename');
    if (!itemPath) return;
    // The row's own label from the tree; from the palette, the same name
    // read from disk, never the file name (see itemDisplayName).
    const currentLabel =
      typeof treeItem?.label === 'string'
        ? treeItem.label
        : itemDisplayName(itemPath);
    const name = await vscode.window.showInputBox({
      prompt: `New name for "${currentLabel}"`,
      value: currentLabel,
      validateInput: (v) => (v.trim() ? null : 'Name is required'),
    });
    if (!renameRequested(name, currentLabel)) return;
    await showOutcome(
      await runCliResult([
        'rename-item',
        '--path',
        itemPath,
        '--name',
        name.trim(),
      ]),
    );
  });

  register('coursewright.moveItem', async (treeItem) => {
    if (!validateWorkspace()) return;
    const itemPath = await resolveItemPath(treeItem, 'Select item to move');
    if (!itemPath) return;
    const count = listEntries(path.dirname(itemPath)).length;
    const positions = Array.from({ length: count }, (_, i) => String(i + 1));
    const position = await vscode.window.showQuickPick(positions, {
      placeHolder: `New position for ${path.basename(itemPath)} (1-${count})`,
    });
    if (!position) return;
    await showOutcome(
      await runCliResult([
        'move-item',
        '--path',
        itemPath,
        '--position',
        position,
      ]),
    );
  });

  register('coursewright.moveItemToModule', async (treeItem) => {
    if (!validateWorkspace()) return;
    const itemPath = await resolveItemPath(treeItem, 'Select item to move');
    if (!itemPath) return;
    // Seed the destination with the active file's module only for an item
    // from elsewhere. For an item already in that module, Enter would run
    // movetomodule-item onto its own module, which appends and gap-closes:
    // a silent move to the end, not a no-op.
    const preselect = seedsDestination(
      courseLocation(workspaceRoot, itemPath),
      activeCourseLocation(),
    );
    const destModule = await pickModuleFolder('Move to which module?', {
      preselect,
    });
    if (!destModule) return;

    const args = [
      'movetomodule-item',
      '--path',
      itemPath,
      '--to-module',
      destModule,
    ];

    // A subsection can't be nested inside another subsection — move it to the
    // module root and skip the sub-section prompt.
    const isSubsection =
      fs.existsSync(itemPath) && fs.statSync(itemPath).isDirectory();

    // Offer subsections of the destination module, when there are any
    const destDir = path.join(workspaceRoot, 'course', destModule);
    const subsections = isSubsection
      ? []
      : listEntries(destDir).filter((e) => e.isDirectory);
    if (subsections.length > 0) {
      const sub = await vscode.window.showQuickPick(
        [{ label: '(module root)', name: null }].concat(
          subsections.map((s) => ({ label: s.name, name: s.name })),
        ),
        { placeHolder: 'Where in the module?' },
      );
      if (!sub) return;
      if (sub.name) args.push('--to-subsection', sub.name);
    }

    await showOutcome(await runCliResult(args));
  });

  register('coursewright.deleteItem', async (treeItem) => {
    if (!validateWorkspace()) return;
    const itemPath = await resolveItemPath(treeItem, 'Select item to delete');
    if (!itemPath) return;
    const { message, detail } = deleteItemPrompt(workspaceRoot, itemPath, {
      canvas: canvasInUse(workspaceRoot),
    });
    const choice = await vscode.window.showWarningMessage(
      message,
      { modal: true, detail },
      'Delete',
    );
    if (choice !== 'Delete') return;
    await runCli(['delete-item', '--path', itemPath, '--yes']);
  });

  // --- Merge (two-step context menu) ---
  let mergeSource = null;

  // The stored source and the context key that shows "Merge with Source" and
  // "Coursewright: Clear Merge Source" move together, so a menu never offers a merge from a
  // source that is gone.
  const setMergeSource = (treeItem) => {
    mergeSource = treeItem;
    vscode.commands.executeCommand(
      'setContext',
      'coursewright.mergeSourceSet',
      treeItem != null,
    );
  };

  // A source moved, renamed or deleted since it was set is no source: its
  // path names nothing. Checked on every tree refresh, which follows each of
  // those, and again when it is used, in case no refresh has run yet.
  const dropMissingMergeSource = () => {
    if (!mergeSource || fs.existsSync(mergeSource.filePath)) return false;
    const name = path.basename(mergeSource.filePath);
    setMergeSource(null);
    vscode.window.showInformationMessage(
      `Coursewright: Merge source cleared: ${name} was moved, renamed or deleted. Set a source again to merge.`,
    );
    return true;
  };
  courseTreeProvider?.onDidChangeTreeData(dropMissingMergeSource);

  register('coursewright.mergeSetSource', (treeItem) => {
    if (!treeItem?.filePath) return;
    setMergeSource(treeItem);
    vscode.window.showInformationMessage(
      `Coursewright: Merge source set to "${itemDisplayName(treeItem.filePath)}". Now right-click the target item, or run "Coursewright: Clear Merge Source" to cancel.`,
    );
  });

  register('coursewright.mergeClearSource', () => {
    if (!mergeSource) {
      vscode.window.showInformationMessage(
        'Coursewright: No merge source is set.',
      );
      return;
    }
    setMergeSource(null);
  });

  register('coursewright.mergeWithSource', async (treeItem) => {
    if (!mergeSource?.filePath || !treeItem?.filePath) return;
    if (!validateWorkspace()) return;
    if (dropMissingMergeSource()) return;

    const sourcePath = mergeSource.filePath;
    const targetPath = treeItem.filePath;

    // The menu offers this entry on every page and assignment while a source
    // is set, the source's own row included: a `when` clause knows a row by
    // its kind, not by its path. The CLI refuses to merge an item into itself,
    // so say it here, before the confirmation, and leave the source set.
    if (sourcePath === targetPath) {
      vscode.window.showErrorMessage(
        `Coursewright: "${itemDisplayName(sourcePath)}" is the merge source itself. Right-click another item to merge it into, or run "Coursewright: Clear Merge Source" to cancel.`,
      );
      return;
    }

    // Before the source is dropped: a cancelled merge leaves it armed, so the
    // author can go straight to another target instead of setting it again.
    if (!(await confirmMerge(sourcePath, targetPath))) return;

    setMergeSource(null);

    await runCli([
      'merge-items',
      '--source',
      sourcePath,
      '--target',
      targetPath,
      '--yes',
    ]);
  });

  register('coursewright.mergeItems', async () => {
    if (!validateWorkspace()) return;
    // Both picks offer markdown files only: the CLI merges nothing else.
    const sourcePath = await pickItemPath(
      'Source item (appended under its title, then deleted)',
      { forMerge: true },
    );
    if (!sourcePath) return;
    // No seed for the target: the active file is the natural source, which the
    // pick leaves out because the CLI refuses to merge an item into itself.
    const targetPath = await pickItemPath(
      'Target item (keeps frontmatter, receives content)',
      { preselect: false, forMerge: true, mergeSource: sourcePath },
    );
    if (!targetPath) return;
    if (!(await confirmMerge(sourcePath, targetPath))) return;
    await runCli([
      'merge-items',
      '--source',
      sourcePath,
      '--target',
      targetPath,
      '--yes',
    ]);
  });

  // --- Split at cursor ---
  register('coursewright.splitItem', async () => {
    if (!validateWorkspace()) return;
    const editor = vscode.window.activeTextEditor;
    if (!editor || !editor.document.fileName.endsWith('.md')) {
      vscode.window.showErrorMessage(
        'Coursewright: Open a markdown file and place the cursor on the split line.',
      );
      return;
    }
    const filePath = editor.document.uri.fsPath;
    if (
      editor.document.uri.scheme !== 'file' ||
      !isCourseItemLocation(courseLocation(workspaceRoot, filePath))
    ) {
      vscode.window.showErrorMessage(
        'Coursewright: Split works on a course item: a page, assignment or discussion in a module under course/.',
      );
      return;
    }
    // The CLI splits the file on disk at the cursor's line number. An unsaved
    // editor would be split at a line that means something else on disk, and
    // the halves would then be overwritten by the editor's next save, so a
    // save that fails or leaves the document dirty stops here.
    if (editor.document.isDirty) {
      const saved = await editor.document.save();
      if (!saved || editor.document.isDirty) {
        vscode.window.showErrorMessage(
          `Coursewright: Could not save ${path.basename(filePath)}, so it was not split. Save it, then run "Coursewright: Split Item at Cursor" again.`,
        );
        return;
      }
    }
    const line = editor.selection.active.line + 1; // VS Code is 0-based
    await runCli(['split-item', '--file', filePath, '--line', String(line)]);
  });
}

module.exports = { registerItemCommands };
