/**
 * The folder on Canvas that holds `course/_files/`, the files more than one
 * module uses. They have no module folder to be in, so they get one of their
 * own there (`canvasFolderFor` in `lib/sync/apply.js`).
 */
const SHARED_FOLDER = 'shared';

/**
 * Whether the files of a module folder would go into that same Canvas folder,
 * where Canvas keeps one file per name: an upload of `_files/logo.png` replaced
 * the `logo.png` of the module.
 *
 * A module's files go up under the folder's own name, number and all, so only a
 * folder without one meets it: `01-shared` is another folder, and so is every
 * one a command or a pull makes, because those all start with a number.
 * Capitals do not count, since a Mac and Windows take `Shared` and `shared` for
 * one folder and nothing measured says that Canvas does not. An accent makes
 * another name.
 */
function meetsSharedFolder(moduleFolder) {
  return moduleFolder.toLowerCase() === SHARED_FOLDER;
}

/** What is wrong with such a module, and what to do about it. */
function sharedFolderMessage(moduleFolder) {
  return (
    'a module folder cannot have this name: its files and those of ' +
    `course/_files/ go to the same folder on Canvas, "${SHARED_FOLDER}", and ` +
    'two files of one name there replace each other. Give the folder a ' +
    `number, "01-${moduleFolder.toLowerCase()}" for instance.`
  );
}

module.exports = { SHARED_FOLDER, meetsSharedFolder, sharedFolderMessage };
