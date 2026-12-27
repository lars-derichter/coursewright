/**
 * The folder on Canvas that holds `course/_files/`, the files more than one
 * module uses. They have no module folder to be in, so they get one of their
 * own there (`canvasFolderFor` in `lib/sync/apply.js`).
 */
const SHARED_FOLDER = 'shared';

/** The folder there that the alert icons go to (`lib/canvas/icons.js`). */
const ICON_FOLDER = 'course-icons';

/** The folders a push fills itself, each with what it puts there. */
const OWN_FOLDERS = new Map([
  [SHARED_FOLDER, 'those of course/_files/'],
  [ICON_FOLDER, 'the icons of the callouts'],
]);

/**
 * Whether the files of a module folder would go into one of those, where Canvas
 * keeps one file per name: an upload of `_files/logo.png` replaced the
 * `logo.png` of the module, and the `info.svg` of a module the icon in every
 * note.
 *
 * A module's files go up under the folder's own name, number and all, so only a
 * folder without one meets it: `01-shared` is another folder, and so is every
 * one a command or a pull makes, because those all start with a number.
 * Capitals do not count, since a Mac and Windows take `Shared` and `shared` for
 * one folder and nothing measured says that Canvas does not. An accent makes
 * another name.
 */
function meetsOwnFolder(moduleFolder) {
  return OWN_FOLDERS.has(moduleFolder.toLowerCase());
}

/** What is wrong with such a module, and what to do about it. */
function ownFolderMessage(moduleFolder) {
  const name = moduleFolder.toLowerCase();
  return (
    'a module folder cannot have this name: its files and ' +
    `${OWN_FOLDERS.get(name)} go to the same folder on Canvas, "${name}", and ` +
    'two files of one name there replace each other. Give the folder a ' +
    `number, "01-${name}" for instance.`
  );
}

module.exports = {
  ICON_FOLDER,
  SHARED_FOLDER,
  meetsOwnFolder,
  ownFolderMessage,
};
