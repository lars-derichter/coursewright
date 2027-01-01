const vscode = require('vscode');
const { version } = require('./package.json');

/**
 * Upgrade code: delete this file and its line in `extension.js` from version
 * 2.2.0 on. Nothing else may require it
 * (`test/vscode/legacy-installs.test.js` holds that).
 *
 * VS Code replaces an extension only by one with the same id. Up to
 * Coursewright 1.9.3 this one had another, so an install from then stays beside
 * it: a second Course Manager in the activity bar, and a second set of commands
 * that act on the same course.
 */
const OLDER_IDS = [
  'local.coursewright', // 1.0.0 to 1.9.3
  // From before the first release.
  'local.canvas-course-builder',
  'local.canvas-local',
  'local.course-manager',
];

/** In `globalState`: the version that offered it last, and a no for good. */
const OFFERED = 'legacyInstalls.offeredBy';
const NEVER = 'legacyInstalls.never';

/** The name in an id, which is what the Extensions view searches by. */
const ownName = (id) => id.slice(id.indexOf('.') + 1);

const UNINSTALL = 'Uninstall';
const NOT_NOW = 'Not Now';
const NEVER_AGAIN = 'Do Not Ask Again';
const RELOAD = 'Reload Window';

/**
 * Offer, once per version of this extension, to uninstall an older one that
 * runs beside it. Nothing is uninstalled without the click.
 *
 * @param {import('vscode').ExtensionContext} context
 */
module.exports = async function offerToRemoveOlderInstalls(context) {
  const older = OLDER_IDS.map((id) => vscode.extensions.getExtension(id))
    .filter(Boolean)
    .map(({ id, packageJSON }) => ({
      id,
      name: `${id} ${packageJSON.version}`,
    }));
  if (older.length === 0) return;
  const state = context.globalState;
  if (state.get(NEVER) || state.get(OFFERED) === version) return;
  // Before the answer: a message nobody clicks has been shown all the same.
  await state.update(OFFERED, version);

  const answer = await vscode.window.showInformationMessage(
    `Coursewright: an older version of this extension is still installed ` +
      `beside this one (${older.map(({ name }) => name).join(', ')}), with a ` +
      `Course Manager and commands of its own. Uninstall it?`,
    UNINSTALL,
    NOT_NOW,
    NEVER_AGAIN,
  );
  if (answer === NEVER_AGAIN) await state.update(NEVER, true);
  if (answer !== UNINSTALL) return;

  for (const { id } of older) {
    try {
      await vscode.commands.executeCommand(
        'workbench.extensions.uninstallExtension',
        id,
      );
    } catch (error) {
      vscode.window.showErrorMessage(
        `Coursewright: ${id} could not be uninstalled (${error.message}). ` +
          `Uninstall it by hand: search for "@installed ${ownName(id)}" in ` +
          `the Extensions view and take the one whose publisher is "local", ` +
          `or run "code --uninstall-extension ${id}" in a terminal.`,
      );
      return;
    }
  }
  const next = await vscode.window.showInformationMessage(
    'Coursewright: the older version is uninstalled. It goes from this window when you reload it.',
    RELOAD,
  );
  if (next === RELOAD) {
    await vscode.commands.executeCommand('workbench.action.reloadWindow');
  }
};
