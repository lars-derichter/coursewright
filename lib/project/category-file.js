const fs = require('fs');
const path = require('path');

const { publishedValue } = require('./publish-state');
const { nameIn } = require('../paths/unicode-form');
const { inFormOf, parseJson, withoutMark } = require('../text-form');

/**
 * A folder's `_category_.json`: the file Docusaurus reads for a sidebar
 * category, and where Coursewright keeps the publish state of what has no
 * frontmatter. Both keys are under `customProps`, because Docusaurus refuses a
 * key it does not know anywhere else in the file:
 *
 * - `published`, for the module or the text header the folder is.
 * - `unpublished_files`, the files dropped into the folder without a wrapper
 *   that are not published, as POSIX paths relative to the folder. Canvas
 *   publishes a file on upload, so a file not named is published. Git changes
 *   the form of an accented letter in the name of a file and not in here, so
 *   the two are compared by the spelling the folder has (`spellingIn`).
 *
 * A write changes one key and leaves the others as they are, with the
 * indentation, the line ending, the final newline and the byte order mark the
 * file had.
 */

const CATEGORY_FILE = '_category_.json';

/** The widest line Prettier leaves an array on. */
const LINE_WIDTH = 80;

const isObject = (value) =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Parse a folder's `_category_.json`.
 *
 * @param {string} folder - Absolute path of the folder.
 * @returns {{data: object, text: string}|null} Null when there is none.
 * @throws {Error} When it cannot be read or does not hold a JSON object.
 */
function readCategory(folder) {
  let text;
  try {
    text = fs.readFileSync(path.join(folder, CATEGORY_FILE), 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  const data = parseJson(text);
  if (!isObject(data)) throw new Error(`${CATEGORY_FILE} holds no JSON object`);
  return { data, text };
}

/** What a parsed `_category_.json` holds under `customProps`. */
function propsOf(category) {
  const props = category && category.data.customProps;
  return isObject(props) ? props : {};
}

/**
 * The spelling a folder has for a name, which can differ from the one asked for
 * in the form of an accented letter. A name it does not hold stays as it is.
 *
 * @param {string} folder - Absolute path.
 * @returns {(name: string) => string}
 */
function spellingIn(folder) {
  let held;
  return (name) => {
    if (/^[\0-\x7f]*$/.test(name)) return name;
    if (!held) {
      try {
        held = new Set(fs.readdirSync(folder));
      } catch {
        held = new Set();
      }
    }
    return nameIn(held, name) ?? name;
  };
}

/**
 * What a folder says about the publish state.
 *
 * @param {string} folder - Absolute path of the folder.
 * @returns {{published: boolean|null, unpublishedFiles: Set<string>}|null}
 *   `published` is null when the key is not there, and a file is under the
 *   name the folder has for it. Null instead of the object
 *   when the file cannot be read, which says nothing either way.
 */
function readPublishState(folder) {
  let props;
  try {
    props = propsOf(readCategory(folder));
  } catch {
    return null;
  }
  const files = props.unpublished_files;
  return {
    published: publishedValue(props),
    unpublishedFiles: new Set(
      (Array.isArray(files) ? files : [])
        .filter((name) => typeof name === 'string')
        .map(spellingIn(folder)),
    ),
  };
}

/**
 * JSON the way Prettier prints it: `JSON.stringify`, but for an array of plain
 * values, which goes on one line when it fits there.
 */
function toJson(value, indent, depth = 0, before = 0) {
  const pad = indent.repeat(depth + 1);
  const close = indent.repeat(depth);
  if (Array.isArray(value) && value.length > 0) {
    if (value.every((entry) => entry === null || typeof entry !== 'object')) {
      const line = `[${value.map((entry) => JSON.stringify(entry)).join(', ')}]`;
      // One more for the comma that may follow.
      if (close.length + before + line.length + 1 <= LINE_WIDTH) return line;
    }
    const lines = value.map(
      (entry) => pad + toJson(entry, indent, depth + 1, 0),
    );
    return `[\n${lines.join(',\n')}\n${close}]`;
  }
  if (isObject(value) && Object.keys(value).length > 0) {
    const lines = Object.entries(value).map(([key, entry]) => {
      const name = `${JSON.stringify(key)}: `;
      return pad + name + toJson(entry, indent, depth + 1, name.length);
    });
    return `{\n${lines.join(',\n')}\n${close}}`;
  }
  return JSON.stringify(value);
}

/**
 * Change a folder's `_category_.json`, and write it only when that changed it.
 *
 * @param {string} folder - Absolute path of the folder.
 * @param {(data: object) => object} change - From the parsed file, or `{}` when
 *   there is none, to what it should hold.
 * @returns {boolean} Whether the file was written.
 * @throws {Error} When the file there cannot be read, or is a symbolic link.
 */
function updateCategory(folder, change) {
  const file = path.join(folder, CATEGORY_FILE);
  // A write follows a link to wherever it leads, in the course or out of it,
  // and makes the file one that leads nowhere names.
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error(
      `${CATEGORY_FILE} is a symbolic link, and nothing is written through ` +
        'one. Put a file of its own in its place.',
    );
  }
  const category = readCategory(folder);
  const text = category ? category.text : '';
  const indent = /^\{\r?\n([ \t]+)"/.exec(withoutMark(text))?.[1] ?? '  ';
  const end = category && !/\n$/.test(text) ? '' : '\n';

  // No file is one that says nothing: a change that leaves nothing to say
  // makes none.
  const before = category ? category.data : {};
  const after = change(structuredClone(before));
  if (JSON.stringify(before) === JSON.stringify(after)) return false;
  fs.writeFileSync(file, inFormOf(text, toJson(after, indent) + end), 'utf8');
  return true;
}

/** `data` with one key of its `customProps` set, or removed when undefined. */
function withProp(data, key, value) {
  const props = { ...(isObject(data.customProps) ? data.customProps : {}) };
  if (value === undefined) delete props[key];
  else props[key] = value;
  const { customProps: _customProps, ...rest } = data;
  if (Object.keys(props).length === 0) return rest;
  // In its old place, when it had one.
  return 'customProps' in data
    ? { ...data, customProps: props }
    : { ...rest, customProps: props };
}

/**
 * Set the publish state of the module or the text header a folder is.
 *
 * @returns {boolean} Whether the file was written.
 * @throws {Error} When the `_category_.json` there cannot be read.
 */
function setFolderPublished(folder, published) {
  return updateCategory(folder, (data) =>
    withProp(data, 'published', published),
  );
}

/**
 * Change the list of unpublished files of a folder. An empty list goes.
 *
 * @param {string} folder - Absolute path of the folder.
 * @param {(names: string[]) => string[]} change
 * @returns {boolean} Whether the file was written.
 * @throws {Error} When the `_category_.json` there cannot be read.
 */
function updateUnpublishedFiles(folder, change) {
  return updateCategory(folder, (data) => {
    const files = propsOf({ data }).unpublished_files;
    const held = Array.isArray(files) ? files : [];
    const wanted = [...new Set(change(held))];
    if (JSON.stringify(wanted) === JSON.stringify(held)) return data;
    return withProp(
      data,
      'unpublished_files',
      wanted.length > 0 ? wanted : undefined,
    );
  });
}

/** Set the publish state of a file without a wrapper, by its name there. */
function setFilePublished(folder, name, published) {
  const spelling = spellingIn(folder);
  const isIt = (held) => typeof held === 'string' && spelling(held) === name;
  return updateUnpublishedFiles(folder, (names) => {
    if (published) return names.filter((held) => !isIt(held));
    return names.some(isIt) ? names : [...names, name].sort();
  });
}

module.exports = {
  CATEGORY_FILE,
  readCategory,
  readPublishState,
  setFilePublished,
  setFolderPublished,
  updateCategory,
  updateUnpublishedFiles,
};
