const fs = require('fs');
const path = require('path');

/**
 * How the disk spells a path, for whoever has to know whether it is the
 * spelling an author used. macOS and Windows open `Photo.JPG` for `photo.jpg`;
 * the Linux machine that builds the website does not, and a Canvas file name
 * counts its capitals. So the answer comes from the names a folder lists, and
 * is the same on every system.
 *
 * @returns {(root: string, relative: string) => string|null} A reader that
 *   lists each folder once: make one for each run. `relative` has forward
 *   slashes. It answers the path as the disk has it, and null when no name
 *   matches, whatever its capitals, or when the path leaves `root`. An accented
 *   letter in its other Unicode form is the same letter, and keeps the form it
 *   was asked in.
 */
function diskNames() {
  const listed = new Map();
  const namesIn = (dir) => {
    if (!listed.has(dir)) {
      let names = [];
      try {
        names = fs.readdirSync(dir);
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
      const same = (name) => name.normalize() === segment.normalize();
      const alike = (name) =>
        name.normalize().toLowerCase() === segment.normalize().toLowerCase();
      const name = names.find(same) ?? names.find(alike);
      if (name === undefined) return null;
      spelled.push(same(name) ? segment : name);
      dir = path.join(dir, name);
    }
    return spelled.join('/');
  };
}

/**
 * The sentence about an address in other capitals than its file.
 *
 * @param {string} written
 * @param {string} onDisk
 */
function capitalsMessage(written, onDisk) {
  return (
    `"${written}" has other capitals than the file, which is ${onDisk}. It ` +
    'opens on your own computer, but not where the website is built, and ' +
    'Canvas counts capitals as well. Write it as the file is named.'
  );
}

module.exports = { capitalsMessage, diskNames };
