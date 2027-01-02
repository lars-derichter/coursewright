const fs = require('fs');
const path = require('path');

// Through the module, so a test can answer for git.
const gitNames = require('./git-names');
const { committedMessage, formMessage, sameName } = require('./unicode-form');

/**
 * How the disk spells a path, for whoever has to know whether it is the
 * spelling an author used. macOS and Windows open `Photo.JPG` for `photo.jpg`;
 * the Linux machine that builds the website does not, and a Canvas file name
 * counts its capitals. The same goes, on macOS alone, for the two Unicode forms
 * of an accented letter. So the answer comes from the names a folder lists, and
 * is the same on every system.
 *
 * @param {(dir: string) => string[]} [list] - The names in a folder.
 * @returns {(root: string, relative: string) => string|null} A reader that
 *   lists each folder once: make one for each run. `relative` has forward
 *   slashes. It answers the path as the disk has it, and null when no name
 *   matches, whatever its capitals and its Unicode form, or when the path
 *   leaves `root`.
 */
function diskNames(list = (dir) => fs.readdirSync(dir)) {
  const listed = new Map();
  const namesIn = (dir) => {
    if (!listed.has(dir)) {
      let names = [];
      try {
        names = list(dir);
      } catch {
        // No such folder, or a file: nothing in it either way.
      }
      listed.set(dir, names);
    }
    return listed.get(dir);
  };

  return (root, relative) => {
    const segments = path.posix.normalize(relative).split('/');
    if (segments[0] === '..' || path.posix.isAbsolute(relative)) return null;
    const spelled = [];
    let dir = path.resolve(root);
    for (const segment of segments) {
      if (segment === '' || segment === '.') continue;
      const names = namesIn(dir);
      const name =
        names.find((listedName) => listedName === segment) ??
        names.find((listedName) => sameName(listedName, segment)) ??
        names.find((listedName) => sameName(lower(listedName), lower(segment)));
      if (name === undefined) return null;
      spelled.push(name);
      dir = path.join(dir, name);
    }
    return spelled.join('/');
  };
}

const lower = (name) => name.normalize().toLowerCase();

/**
 * The path to open for a file under `root`: as its folders spell it, when the
 * Unicode form of a letter is all that keeps the disk from finding it. macOS
 * finds a file in either form, and Linux does not.
 *
 * @param {string} root
 * @param {string} target
 * @param {ReturnType<typeof diskNames>} [names]
 * @returns {string} `target` itself when it is there, and when nothing is.
 */
function openable(root, target, names = diskNames()) {
  if (fs.existsSync(target)) return target;
  const wanted = path.relative(root, target).split(path.sep).join('/');
  const onDisk = names(root, wanted);
  if (onDisk === null || !sameName(onDisk, wanted)) return target;
  return path.join(root, onDisk);
}

/**
 * What is wrong with the way a path is written whose file is there, or null.
 *
 * An address has to be the name of its file in two places: here, and on the
 * machine that builds the website, which has the names as git keeps them. On a
 * Mac those can be two names, because git commits an accented letter as one
 * character whatever the folder lists (`git-names.js`). So an address with the
 * letter in one character is right for a file named with a loose accent, where
 * the disk opens the file by it, and an address with a loose accent is wrong
 * there even for a file that has the same name letter for letter.
 *
 * @param {string} written
 * @param {string|null} onDisk - What `diskNames` answers for it.
 * @param {object} [options]
 * @param {boolean} [options.opens] - Whether the disk finds the file as
 *   `written`. False for a page, which the build looks up by its name.
 * @param {string} [options.address] - What the author wrote, if `written` is
 *   not that.
 * @param {string} [options.typed] - The file as the author has to write it
 *   there, if `onDisk` is not that.
 * @param {string} [options.root] - A folder of the project, which git is asked
 *   about. Without one the names are taken to be committed as listed.
 * @returns {string|null}
 */
function spellingMessage(
  written,
  onDisk,
  { opens = false, address = written, typed = onDisk, root } = {},
) {
  if (!onDisk) return null;
  if (!sameName(onDisk, written)) {
    return capitalsMessage(address, onDisk, typed);
  }
  // Git is asked only about a name it could commit in another form.
  const committed =
    onDisk !== onDisk.normalize() && root && gitNames.commitsComposed(root)
      ? onDisk.normalize()
      : onDisk;
  if (written === onDisk) {
    return committed === onDisk ? null : committedMessage(written, opens);
  }
  if (opens && written === committed) return null;
  return formMessage(written, onDisk);
}

/**
 * The sentence about an address in other capitals than its file or folder.
 *
 * @param {string} written
 * @param {string} onDisk
 * @param {string} typed - In the place of `written`.
 */
function capitalsMessage(written, onDisk, typed) {
  return (
    `"${written}" has other capitals than the name on disk, ${onDisk}. It ` +
    'opens on your own computer, but not where the website is built, and ' +
    `Canvas counts capitals as well. Write it as ${typed}`
  );
}

module.exports = { diskNames, openable, spellingMessage };
