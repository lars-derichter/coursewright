// Shared helpers for the Course Manager extension. This module must never
// require('vscode'), so plain `node --test` can load it.

const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');

/**
 * The label a tree row carries for an entry name: numeric prefix off,
 * separators to spaces, sentence case.
 *
 * A copy of `displayTitle` in lib/convert/course-scanner.js, which derives the
 * Canvas item title from the same name. The two agreeing is what makes the
 * tree show the title Canvas will get, so helpers.test.js pins them together.
 */
function displayTitle(name) {
  const stripped = name.normalize().replace(/^\d+-/, '');
  const spaced = stripped.replace(/[-_]+/g, ' ').trim();
  // Sentence case, matching the library: only the first character is raised,
  // so the tree shows the same label Canvas gets.
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/**
 * Parse a JSON file's text, with or without a byte order mark in front. A copy
 * of `parseJson` in lib/text-form.js.
 */
function parseJson(text) {
  return JSON.parse(text.replace(/^\uFEFF/, ''));
}

/**
 * The parsed JSON file, or `fallback` when it is missing or unreadable.
 *
 * It has a tree row to draw and nowhere to report a file that does not parse;
 * the CLI warns about one when it is asked to change it.
 */
function safeReadJSON(filePath, fallback = {}) {
  try {
    return parseJson(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

/**
 * The name a folder's Docusaurus `_category_.json` gives it, or null when it
 * gives it none. Callers fall back on `displayTitle` of the folder name.
 *
 * One reader, because there were two: the tree took `safeReadJSON(…)?.label`,
 * the module picker parsed the same file itself and demanded a non-empty
 * string. They disagreed on a label that is not a string — `{"label": 42}` was
 * a tree row reading `42` and a picker row reading "Intro", and an object label
 * drew a row with no text in it at all. The strict reading is the one kept: a
 * label is a name, and a `_category_.json` that does not hold one has not named
 * the folder, whoever is asking.
 */
function readCategoryLabel(folderPath) {
  const label = safeReadJSON(
    path.join(folderPath, '_category_.json'),
    null,
  )?.label;
  return typeof label === 'string' && label.length > 0 ? label : null;
}

/**
 * The YAML of a markdown file's frontmatter: what stands between the fences,
 * or all of the rest when the closing one is missing, as gray-matter has it.
 *
 * @param {string} filePath
 * @returns {string|null|undefined} Null for a file without frontmatter;
 *   undefined for one that cannot be read, or whose block the CLI refuses.
 */
function frontmatterBlock(filePath) {
  let content;
  try {
    content = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return undefined;
  }
  if (!/^---(?!-)/.test(content)) return null;
  // A block with a language tag (`---js`) is not YAML, and the CLI refuses
  // it rather than parse it (`frontmatterLanguage` in
  // lib/convert/frontmatter.js). Its lines are code, not keys, so none of
  // them is read here either.
  const firstLine = content.slice(3, content.search(/\r?\n|$/));
  if (firstLine.trim() !== '') return undefined;
  const endIndex = content.indexOf('\n---', 3);
  return content.slice(3, endIndex === -1 ? undefined : endIndex);
}

/** What a backslash and one character stand for between double quotes. */
const YAML_ESCAPES = {
  0: '\0',
  a: '\x07',
  b: '\b',
  t: '\t',
  '\t': '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\x1B',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  N: '\x85',
  _: '\xA0',
  L: '\u2028',
  P: '\u2029',
};

/** The shapes `topLevelScalars` tells apart, each tried at one position. */
const YAML = {
  // Blank lines and lines with a comment alone.
  gap: /(?:[ \t]*(?:#.*)?\n)*/y,
  indent: / */y,
  space: /[ \t]*/y,
  key: /(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\n]|'')*)'|((?:[^ \t\n,[\]{}#&*!|>'"%@`?:-]|[?:-](?=[^ \t\n]))(?:[^\n:#]|:(?=[^ \t\n])|(?<=[^ \t\n])#)*?))[ \t]*:(?=[ \t\n])[ \t]*/y,
  dash: /-(?=[ \t\n])/y,
  // The start of a list, or of a key written with a `?`.
  entry: /[-?](?=[ \t\n])/y,
  // The start of a line that is YAML in a form not read here, or no YAML.
  other: /\?(?=[ \t\n])|[{&*!%]/y,
  lineEnd: /[ \t]*(?:#.*)?\n/y,
  double: /"((?:[^"\\]|\\[^])*)"/y,
  single: /'((?:[^']|'')*)'/y,
  header: /([|>])(?:([+-])([1-9])?|([1-9])([+-])?)?(?:[ \t]+(?:#.*)?)?\n/y,
  plain: /(?:[^\n:#]|:(?=[^ \t\n])|(?<=[^ \t\n])#)*/y,
  // A day, or a moment on one: the two shapes YAML 1.1 makes a date of, and
  // `2026-9-8` is neither.
  date: /^\d{4}-(?:\d\d-\d\d|\d\d?-\d\d?(?:[Tt]|[ \t]+)\d\d?:\d\d:\d\d(?:\.\d*)?(?:[ \t]*(?:Z|[-+]\d\d?(?::\d\d)?))?)$/,
  end: /\.\.\.(?=[ \t\n])/y,
  // What the CLI's parser refuses in a text: a control character.
  // eslint-disable-next-line no-control-regex
  unprintable: /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x84\x86-\x9F\uFFFE\uFFFF]/,
  // A line inside a value that is not read, as far as the quote or the `|` or
  // `>` its own value starts with: the indentation, dashes and a key.
  nested:
    /( *)(?:-[ \t]+)*(?:(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\n]|'')*'|[^\s"'#-][^\n]*?)[ \t]*:[ \t]+)?(?:(["'])|([|>]))?/y,
  // What a flow collection is made of: a quoted text, a plain one, a comment,
  // a bracket, or the space and the commas between them.
  flow: /"(?:[^"\\]|\\[^])*"|'(?:[^']|'')*'|[^ \t\n,[\]{}"'#][^\n,[\]{}]*|#.*|([[{])|([\]}])|[^]/y,
};

/**
 * A text without the spaces and tabs behind it. Those two are all YAML takes
 * for white space: a no-break space is a character of the text.
 */
const trimmed = (text) => text.replace(/[ \t]+$/, '');

/**
 * Nothing in the block has a value: the CLI refuses it, or it is written in a
 * form that is not read here.
 */
class RefusedYaml extends Error {}

/** A line break and what follows it in a text that runs on: a space, or one break fewer. */
function foldBreaks(whitespace) {
  const breaks = whitespace.split('\n').length - 1;
  return breaks === 1 ? ' ' : '\n'.repeat(breaks - 1);
}

/** The text between two double quotes, its escapes decoded and its lines folded. */
function unescapeDouble(raw) {
  return raw.replace(
    /\\(?:\n[ \t\n]*|x([\da-fA-F]{2})|u([\da-fA-F]{4})|U((?:0010|000[\da-fA-F])[\da-fA-F]{4})|([^]))|\n[ \t\n]*/g,
    (all, x, u, U, char) => {
      const hex = x ?? u ?? U;
      if (hex) return String.fromCodePoint(parseInt(hex, 16));
      if (char === undefined) return all[0] === '\\' ? '' : foldBreaks(all);
      if (!Object.hasOwn(YAML_ESCAPES, char)) throw new RefusedYaml();
      return YAML_ESCAPES[char];
    },
  );
}

/** The text between two single quotes: `''` is one, and its lines are folded. */
function unescapeSingle(raw) {
  return raw.replace(/''|\n[ \t\n]*/g, (all) =>
    all === "''" ? "'" : foldBreaks(all),
  );
}

/**
 * What a text without quotes is: null, a boolean, a number, or the text. By
 * the rules of YAML 1.1, which the CLI reads frontmatter with: `010` is 8 and
 * `12:30` is 750. Undefined for a date, which has no text to show.
 */
function plainValue(text) {
  if (/^(?:~|null|Null|NULL|)$/.test(text)) return null;
  if (/^(?:true|True|TRUE)$/.test(text)) return true;
  if (/^(?:false|False|FALSE)$/.test(text)) return false;
  if (YAML.date.test(text)) return undefined;
  const number = text.replace(/_/g, '').replace(/^[-+]/, '').toLowerCase();
  const signed = (value) => (text[0] === '-' ? -value : value);
  if (/^[-+]?0[0-7_]*[0-7]$/.test(text)) return signed(parseInt(number, 8));
  const isNumber =
    /^[-+]?(?:0b[01_]*[01]|0x[\da-fA-F_]*[\da-fA-F])$/.test(text) ||
    (/^(?:[-+]?(?:0|[1-9][\d_]*)(?:\.[\d_]*)?|\.[\d_]+)(?:[eE][-+]?\d+)?$/.test(
      text,
    ) &&
      !text.endsWith('_'));
  if (isNumber) return signed(Number(number));
  if (
    /^[-+]?(?:[1-9][\d_]*(?::[0-5]?\d)+|\d[\d_]*(?::[0-5]?\d)+\.[\d_]*)$/.test(
      text,
    ) &&
    !text.endsWith('_')
  ) {
    return signed(number.split(':').reduce((sum, n) => sum * 60 + +n, 0));
  }
  if (/^[-+]?\.(?:inf|Inf|INF)$/.test(text)) return signed(Infinity);
  if (/^\.(?:nan|NaN|NAN)$/.test(text)) return NaN;
  return text;
}

/**
 * The top-level keys of a frontmatter block that hold one value: a text in any
 * of YAML's five styles (plain, `'single'`, `"double"`, folded `>`, literal
 * `|`), a number, a boolean or null. The one reader of frontmatter here, and
 * what `parseFrontmatter` in lib/convert/frontmatter.js answers for those
 * keys, which frontmatter.test.js holds it to: the extension is installed
 * without dependencies, and loads no YAML parser from the folder it opens.
 *
 * A key with any other value is left out, and so reads as one that is not
 * there: a list, a mapping, a date. A block the CLI refuses answers undefined.
 * Of two keys with one name neither wins: that is such a block, and so is a
 * plain text with a `: ` in it. A mistake inside a value that is left out goes
 * unseen.
 *
 * A block in a form that is not read here answers undefined as well, though
 * the CLI may read it: one flow mapping (`{ title: Intro }`), a key written
 * with a `?`, merged in with `<<` or with a tab in front of it, and a value
 * with an anchor, an alias or a tag. At the start of a line such a character
 * is as often the text of a page whose block was never closed
 * (`![A picture](…)`, `* a list`, `**Mind this.**`), which the CLI refuses,
 * and nothing here can tell the two apart. The same goes for a block in which
 * a text between quotes, inside a value that is left out, runs on behind the
 * lines of that value: a line of it at the margin would pass for a key.
 *
 * White space is the space and the tab, as in YAML: a no-break space is a
 * character of the text it stands in, and behind a colon it makes no key.
 *
 * @param {string} block - As `frontmatterBlock` returns it.
 * @returns {Map<string, string|number|boolean|null>|undefined}
 */
function topLevelScalars(block) {
  if (YAML.unprintable.test(block)) return undefined;
  const text = block.replace(/\r\n?/g, '\n').replace(/[^\n]$/, '$&\n');
  let pos = 0;
  /** What `shape` matches here, or null. Moves past it. */
  const take = (shape) => {
    shape.lastIndex = pos;
    const match = shape.exec(text);
    if (match) pos = shape.lastIndex;
    return match;
  };
  /** The same, for a shape without which the block is no YAML. */
  const need = (shape) => {
    const match = take(shape);
    if (!match) throw new RefusedYaml();
    return match;
  };
  const isAt = (shape) => {
    shape.lastIndex = pos;
    return shape.test(text);
  };
  const indentHere = () => {
    YAML.indent.lastIndex = pos;
    return YAML.indent.exec(text)[0].length;
  };

  /**
   * Whether a text between quotes that starts in the lines from `from` to `to`
   * ends behind them. It runs on at any indentation, so a line of it at the
   * margin was taken for the key after the value.
   */
  const quoteRunsPast = (from, to) => {
    let at = from;
    // The indentation of a `|` or a `>`, whose lines are text and no YAML.
    let under = -1;
    while (at < to) {
      const end = text.indexOf('\n', at);
      YAML.nested.lastIndex = at;
      const [lead, indent, quote, header] = YAML.nested.exec(text);
      const quoteAt = at + lead.length - 1;
      const isBlank = at + lead.length === end;
      const isText = under >= 0 && (isBlank || indent.length > under);
      if (!isText) under = header ? indent.length : -1;
      at = end + 1;
      if (isText || !quote) continue;
      const shape = quote === '"' ? YAML.double : YAML.single;
      shape.lastIndex = quoteAt;
      if (!shape.test(text)) continue;
      if (shape.lastIndex > to) return true;
      at = text.indexOf('\n', shape.lastIndex) + 1;
    }
    return false;
  };

  /** Past the lines of a value that is not read: those further in than `base`. */
  const skipLines = (base) => {
    const from = pos;
    for (;;) {
      take(YAML.gap);
      const start = pos;
      const indent = take(YAML.indent)[0].length;
      const inside = indent > base || (indent === base && isAt(YAML.dash));
      if (pos === text.length || !inside) {
        pos = start;
        if (quoteRunsPast(from, start)) throw new RefusedYaml();
        return;
      }
      pos = text.indexOf('\n', pos) + 1;
    }
  };

  /** Past a `[…]` or a `{…}`, which may run over lines at any indentation. */
  const skipFlow = () => {
    let depth = 0;
    do {
      const [, opens, closes] = need(YAML.flow);
      depth += opens ? 1 : closes ? -1 : 0;
    } while (depth > 0);
    need(YAML.lineEnd);
  };

  /** A `>` or a `|` and the lines under it. */
  const blockText = (base) => {
    const [, style, chompA, widthA, widthB, chompB] = need(YAML.header);
    const chomp = chompA ?? chompB;
    const width = Number(widthA ?? widthB ?? 0);
    let margin = base + (width || 1);
    let known = width > 0;
    let value = '';
    let blanks = 0;
    let started = false;
    let wasIndented = false;
    while (pos < text.length) {
      const indent = indentHere();
      if (!known && indent > margin) margin = indent;
      const from = pos + Math.min(indent, margin);
      const end = text.indexOf('\n', pos);
      if (from === end) {
        blanks += 1;
      } else if (indent < margin) {
        break;
      } else {
        const line = text.slice(from, end);
        const isIndented = style === '>' && /^[ \t]/.test(line);
        const folds = style === '>' && !isIndented && !wasIndented;
        if (!folds) value += '\n'.repeat(blanks + (started ? 1 : 0));
        else if (blanks > 0) value += '\n'.repeat(blanks);
        else if (started) value += ' ';
        value += line;
        wasIndented = isIndented;
        known = true;
        started = true;
        blanks = 0;
      }
      pos = end + 1;
    }
    if (chomp === '+') return value + '\n'.repeat(blanks + (started ? 1 : 0));
    return chomp === '-' || !started ? value : `${value}\n`;
  };

  /** A text without quotes, and the lines further in that it runs on over. */
  const plainText = (base) => {
    let value = trimmed(take(YAML.plain)[0]);
    while (isAt(/\n/y)) {
      const start = pos;
      const gap = take(/(?:[ \t]*\n)+/y)[0];
      if (indentHere() <= base || isAt(/[ \t]*(?:#|$)/y)) {
        pos = start;
        break;
      }
      take(YAML.space);
      value += foldBreaks(gap) + trimmed(take(YAML.plain)[0]);
    }
    need(YAML.lineEnd);
    return plainValue(value);
  };

  /** The value that starts here; undefined for one that is not read. */
  const valueHere = (base) => {
    const first = text[pos];
    if (first === '"' || first === "'") {
      const [, raw] = need(first === '"' ? YAML.double : YAML.single);
      need(YAML.lineEnd);
      return first === '"' ? unescapeDouble(raw) : unescapeSingle(raw);
    }
    if (first === '|' || first === '>') return blockText(base);
    if (first === '[' || first === '{') return skipFlow();
    // An anchor, an alias and a tag are not read here, and a list on the line
    // of its key is a mistake, as the other characters are.
    if (/[&*!,\]}%@`]/.test(first) || isAt(YAML.entry)) throw new RefusedYaml();
    return plainText(base);
  };

  /** The value of the key before this, on its line or on the ones under it. */
  const valueOf = (base) => {
    if (!take(YAML.lineEnd)) return valueHere(base);
    const start = pos;
    take(YAML.gap);
    const indent = take(YAML.indent)[0].length;
    take(YAML.space);
    const isDeeper = pos < text.length && indent > base;
    if (isDeeper && !isAt(YAML.key) && !isAt(YAML.entry)) {
      return valueHere(base);
    }
    const isList = indent === base && isAt(YAML.dash);
    const isEmpty = !isDeeper && !isList;
    pos = start;
    return isEmpty ? null : skipLines(base);
  };

  const values = new Map();
  const names = new Set();
  let base = null;
  try {
    for (;;) {
      take(YAML.gap);
      if (pos === text.length) return values;
      const indent = take(YAML.indent)[0].length;
      if (take(YAML.space)[0]) return undefined;
      base ??= indent;
      if (indent === 0 && take(YAML.end)) {
        // The end of the document, which only comments may follow. The CLI
        // writes one below a last value that ends in blank lines.
        need(YAML.lineEnd);
        take(YAML.gap);
        return pos === text.length ? values : undefined;
      }
      if (isAt(YAML.other)) return undefined;
      if (indent !== base) return undefined;
      const [, double, single, plain] = need(YAML.key);
      const name =
        plain ??
        (single === undefined
          ? unescapeDouble(double)
          : unescapeSingle(single));
      if (names.has(name) || plain === '<<') return undefined;
      names.add(name);
      const value = valueOf(base);
      if (value !== undefined) values.set(name, value);
    }
  } catch (error) {
    // A RangeError is the regular expression engine out of stack, megabytes
    // into a quote that is never closed.
    if (error instanceof RefusedYaml || error instanceof RangeError) {
      return undefined;
    }
    throw error;
  }
}

/**
 * Read frontmatter fields from a markdown file without a YAML dependency.
 * Returns { canvasType, title, externalUrl }. The Canvas id is deliberately
 * not among them: identity lives in `.canvas-sync.json`, keyed by path, and a
 * `canvas_id` left behind in an older file is the stale copy that made the two
 * disagree. `getCanvasId` reads the state instead.
 *
 * As `buildFileItem` in lib/convert/course-scanner.js has it, a value that is
 * empty, zero or false is no title and no type, and any other counts: a
 * `title: 2026` is the title 2026.
 */
function readFrontmatter(filePath) {
  const block = frontmatterBlock(filePath);
  const values = block ? topLevelScalars(block) : null;
  const text = (key) => {
    const value = values?.get(key);
    return value ? String(value) : null;
  };
  return {
    canvasType: text('canvas_type') ?? 'page',
    title: text('title'),
    externalUrl: text('external_url'),
  };
}

/**
 * A name a folder is asked for, as the folder spells it: the two forms of an
 * accented letter are one name. A copy of `spellingIn` in
 * lib/project/category-file.js.
 */
function spellingIn(folder, name) {
  if (/^[\0-\x7f]*$/.test(name)) return name;
  let names = [];
  try {
    names = fs.readdirSync(folder);
  } catch {
    // Nothing there has a spelling to take.
  }
  if (names.includes(name)) return name;
  const form = name.normalize();
  return names.find((other) => other.normalize() === form) ?? name;
}

/**
 * What a folder's `_category_.json` says about the publish state, or null when
 * it cannot be read. A copy of `readPublishState` in
 * lib/project/category-file.js.
 */
function readFolderPublishState(folder) {
  const file = path.join(folder, '_category_.json');
  const category = safeReadJSON(file, fs.existsSync(file) ? null : {});
  if (!category || typeof category !== 'object' || Array.isArray(category)) {
    return null;
  }
  const props = category.customProps || {};
  const files = props.unpublished_files;
  return {
    published: typeof props.published === 'boolean' ? props.published : null,
    unpublishedFiles: (Array.isArray(files) ? files : [])
      .filter((name) => typeof name === 'string')
      .map((name) => spellingIn(folder, name)),
  };
}

/**
 * What the files say about whether something is published: true or false, null
 * for a key that is not there, undefined when the file that would hold it
 * cannot be read. A copy of `publishedKey` in lib/project/publishables.js,
 * which publish-state.test.js holds it to, short of a mistake
 * `topLevelScalars` does not see: there the CLI says undefined, and this may
 * still find the key.
 *
 * @param {string} absPath
 * @param {'folder'|'markdown'|'file'} kind - A module or a subsection, an item
 *   in a markdown file, or a file without one.
 * @returns {boolean|null|undefined}
 */
function publishedKey(absPath, kind) {
  if (kind === 'folder') return readFolderPublishState(absPath)?.published;
  if (kind === 'file') {
    const folder = readFolderPublishState(path.dirname(absPath));
    return folder
      ? !folder.unpublishedFiles.includes(path.basename(absPath))
      : undefined;
  }
  const block = frontmatterBlock(absPath);
  if (!block) return block === undefined ? undefined : null;
  const values = topLevelScalars(block);
  if (!values) return undefined;
  const value = values.get('published');
  return typeof value === 'boolean' ? value : null;
}

/**
 * The title an item's tree row shows, from its entry name and, for a markdown
 * file, its frontmatter title: that title when there is one, else
 * `displayTitle` of the name without its extension.
 *
 * @param {string} fileName - The entry name, prefix and extension included.
 * @param {string|null} [frontmatterTitle]
 * @returns {string}
 */
function fileItemTitle(fileName, frontmatterTitle) {
  if (frontmatterTitle) return frontmatterTitle;
  const ext = path.extname(fileName);
  return displayTitle(ext ? fileName.slice(0, -ext.length) : fileName);
}

/**
 * The name an item or subsection goes by in the tree, read from disk: the
 * frontmatter title of a markdown item, the `_category_.json` label of a
 * subsection folder, else `displayTitle` of the entry name.
 *
 * What a rename starts from. The palette used to offer the file name, prefix
 * and extension included (`03-loops.md`), where the tree offered the title;
 * Enter on that default renamed the item to `NN-03-loops-md.md` with the title
 * "03-loops.md".
 *
 * @param {string} itemPath - Absolute path of the file or folder.
 * @returns {string}
 */
function itemDisplayName(itemPath) {
  const name = path.basename(itemPath);
  let isDirectory = false;
  try {
    isDirectory = fs.statSync(itemPath).isDirectory();
  } catch {
    // Gone between the pick and the prompt: the name is all there is.
  }
  if (isDirectory) return readCategoryLabel(itemPath) || displayTitle(name);
  const title = name.endsWith('.md') ? readFrontmatter(itemPath).title : null;
  return fileItemTitle(name, title);
}

/**
 * One row of the palette's item pick: the name the tree shows as the label,
 * the file or folder name as the description, so the two pickers read the same
 * as the tree and either can be typed to filter (the pick sets
 * `matchOnDescription`). It used to show the file name alone, which for an item
 * renamed since it was created was the name it no longer goes by.
 *
 * @param {string} dir - Folder the entry sits in.
 * @param {{name: string, isDirectory: boolean}} entry
 * @returns {{label: string, description: string, entry: object}}
 */
function itemPickEntry(dir, entry) {
  return {
    label: itemDisplayName(path.join(dir, entry.name)),
    description: entry.isDirectory ? `${entry.name} · subsection` : entry.name,
    entry,
  };
}

/** How many names a batch report lists before it counts the rest. */
const BATCH_NAMES_SHOWN = 3;

/**
 * What a multi-row drop says when it stops part-way: how many rows moved,
 * which one it stopped at and why, and which were never tried. The rows run
 * one CLI command each, so a failure leaves the earlier ones moved; the drop
 * used to refresh the tree and leave the author to work out which.
 *
 * @param {{moved: number, total: number, stoppedAt: string, reason: string, notMoved: string[]}} batch
 *   `stoppedAt` and `notMoved` are titles; `notMoved` excludes `stoppedAt`.
 * @returns {string}
 */
function batchStopMessage({ moved, total, stoppedAt, reason, notMoved }) {
  const why = String(reason || 'the command failed').replace(/[.\s]+$/, '');
  let message = `Moved ${moved} of ${total}; stopped at "${stoppedAt}": ${why}.`;
  if (notMoved.length > 0) {
    const shown = notMoved.slice(0, BATCH_NAMES_SHOWN).map((t) => `"${t}"`);
    const rest = notMoved.length - shown.length;
    if (rest > 0) shown.push(`${rest} more`);
    message += ` Not moved: ${shown.join(', ')}.`;
  }
  return message;
}

/**
 * Whether a rename prompt's answer asks for anything: not when it is empty,
 * and not when it is the name the prompt started from, compared trimmed.
 * Renaming an item to its own title still runs the CLI, which rewrites the
 * file and can renumber the slug; Enter on an unchanged default should not.
 *
 * @param {string|undefined} answer
 * @param {string} current
 * @returns {boolean}
 */
function renameRequested(answer, current) {
  if (answer === undefined || answer === null) return false;
  const trimmed = answer.trim();
  return trimmed !== '' && trimmed !== String(current).trim();
}

/**
 * What every confirmation in front of a local delete or merge adds, because
 * none of them touches Canvas: the CLI command behind each changes `course/`,
 * the next push carries the rest across, and a push deletes nothing on Canvas
 * without a prune flag. The modal used to say only "will be deleted", which
 * read as deleted everywhere. A course that does not use Canvas
 * (`canvasInUse`) has nothing there to warn about, so the three prompts below
 * leave the sentence out when told so.
 */
const LOCAL_CHANGE_NOTE =
  'This changes the files in course/ only. Canvas changes on your next push, and a push without a prune flag deletes nothing there: the Canvas copy of what this removes stays until a prune removes it.';

/** A confirmation's detail, with LOCAL_CHANGE_NOTE after it when `canvas`. */
function withCanvasNote(detail, canvas) {
  return canvas ? `${detail} ${LOCAL_CHANGE_NOTE}` : detail;
}

/**
 * The path a confirmation names: project-relative with forward slashes, the
 * way the CLI prints paths, or the absolute path for one outside the project.
 *
 * @param {string} workspaceRoot
 * @param {string} absPath
 */
function projectPath(workspaceRoot, absPath) {
  const rel = workspaceRoot ? path.relative(workspaceRoot, absPath) : '';
  if (!rel || leavesCourse(rel)) return absPath;
  return rel.split(path.sep).join('/');
}

/**
 * Where an item sits, by the names the tree shows: its module's label, and its
 * subsection's after a ` › ` when it is one level down. For a subsection
 * folder, that is the module alone. Null outside a numbered module.
 *
 * @param {string} workspaceRoot
 * @param {string} itemPath - Absolute path of the item file or folder.
 * @returns {string|null}
 */
function itemPlace(workspaceRoot, itemPath) {
  const location = courseLocation(workspaceRoot, itemPath);
  if (!location) return null;
  const moduleDir = path.join(workspaceRoot, 'course', location.moduleFolder);
  const parts = [
    readCategoryLabel(moduleDir) || displayTitle(location.moduleFolder),
  ];
  if (location.segments.length > 1) {
    parts.push(itemDisplayName(path.join(moduleDir, location.segments[0])));
  }
  return parts.join(' › ');
}

/** `"Title" (course/…/03-loops.md, in Module › Subsection)`. */
function describeItem(workspaceRoot, itemPath) {
  const place = itemPlace(workspaceRoot, itemPath);
  const where = projectPath(workspaceRoot, itemPath);
  return `"${itemDisplayName(itemPath)}" (${where}${place ? `, in ${place}` : ''})`;
}

/**
 * The modal that stands in front of "Coursewright: Delete Item": the title in the
 * question, and in the detail which file or folder goes, from where, and what
 * that does to Canvas.
 *
 * @param {string} workspaceRoot
 * @param {string} itemPath - Absolute path of the item file or subsection folder.
 * @param {{canvas?: boolean}} [options] - `canvas: false` leaves out
 *   LOCAL_CHANGE_NOTE, for a course that does not use Canvas.
 * @returns {{message: string, detail: string}}
 */
function deleteItemPrompt(workspaceRoot, itemPath, { canvas = true } = {}) {
  let isDirectory = false;
  try {
    isDirectory = fs.statSync(itemPath).isDirectory();
  } catch {
    // Gone since the pick: the CLI reports that, and says it better.
  }
  const title = itemDisplayName(itemPath);
  const place = itemPlace(workspaceRoot, itemPath);
  const where = projectPath(workspaceRoot, itemPath);
  const what = isDirectory
    ? `the subsection folder ${where}/ and every item in it`
    : where;
  return {
    message: isDirectory
      ? `Delete the subsection "${title}" and all its items?`
      : `Delete "${title}"?`,
    detail: withCanvasNote(
      `Removes ${what}${place ? ` from ${place}` : ''}; the items after it renumber.`,
      canvas,
    ),
  };
}

/**
 * The modal in front of "Coursewright: Delete Module": the module's label, its
 * folder, and what that does to Canvas.
 *
 * @param {string} workspaceRoot
 * @param {string} folder - Module folder name, e.g. '03-loops'.
 * @param {{canvas?: boolean}} [options] - `canvas: false` leaves out
 *   LOCAL_CHANGE_NOTE, for a course that does not use Canvas.
 * @returns {{message: string, detail: string}}
 */
function deleteModulePrompt(workspaceRoot, folder, { canvas = true } = {}) {
  const moduleDir = path.join(workspaceRoot, 'course', folder);
  const label = readCategoryLabel(moduleDir) || displayTitle(folder);
  return {
    message: `Delete the module "${label}" and all its contents?`,
    detail: withCanvasNote(
      `Removes the folder course/${folder}/ and every item in it; the modules after it renumber.`,
      canvas,
    ),
  };
}

/**
 * The modal in front of a merge: which item keeps the content and which file
 * is removed, each by title and place, and what that does to Canvas.
 *
 * @param {string} workspaceRoot
 * @param {string} sourcePath - Absolute path of the item appended, then deleted.
 * @param {string} targetPath - Absolute path of the item that receives it.
 * @param {{canvas?: boolean}} [options] - `canvas: false` leaves out
 *   LOCAL_CHANGE_NOTE, for a course that does not use Canvas.
 * @returns {{message: string, detail: string}}
 */
function mergePrompt(
  workspaceRoot,
  sourcePath,
  targetPath,
  { canvas = true } = {},
) {
  const source = itemDisplayName(sourcePath);
  const target = itemDisplayName(targetPath);
  return {
    message: `Merge "${source}" into "${target}"?`,
    detail: withCanvasNote(
      `Keeps ${describeItem(workspaceRoot, targetPath)}, with the content of "${source}" appended under a heading carrying its title. ` +
        `Removes ${describeItem(workspaceRoot, sourcePath)}.`,
      canvas,
    ),
  };
}

/**
 * Numeric filename prefix of an entry, or 0 when there is none.
 */
function extractPosition(name) {
  const match = name.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

/**
 * Whether an entry of the tree is a module, a subsection or an item: the rule
 * of `whyNoItem` in lib/convert/course-scanner.js, copied. An internal name, a
 * link, an `.mdx` page and a folder in a subsection are none.
 *
 * @param {fs.Dirent} entry
 * @param {number} depth - 0 for what lies directly in `course/`, 1 in a module,
 *   2 in a subsection.
 */
function isCourseEntry(entry, depth) {
  if (/^[_.]/.test(entry.name) || entry.isSymbolicLink()) return false;
  if (entry.isDirectory()) return depth < 2;
  return depth > 0 && entry.isFile() && !entry.name.endsWith('.mdx');
}

/** The `depth` of what a folder holds, for `isCourseEntry`. */
function courseDepth(workspaceRoot, dir) {
  const below = courseRelative(workspaceRoot, dir);
  return below ? below.split(path.sep).length : 0;
}

/**
 * An entry name minus its numeric prefix — the one part of the name every CLI
 * renumbering pass preserves (`renumberSequential`, `renumberUp` and `reorder`
 * all rename via `name.replace(/^\d+/, newPrefix)`). Batch drops re-find
 * renumbered entries by this suffix; see `validateBatchDrop`.
 */
function nameSuffix(name) {
  return name.replace(/^\d+/, '');
}

/**
 * The numbered entries in `names` whose suffix matches `suffix`, in prefix
 * order. One match means the entry is re-findable after a renumber; two mean
 * the batch could no longer tell them apart.
 */
function matchBySuffix(names, suffix) {
  return cliSiblings(names).filter((name) => nameSuffix(name) === suffix);
}

/**
 * The entries the CLI's move commands operate on: names with a numeric
 * prefix, sorted by that prefix. Mirrors `getItems` (cli/item-utils.js) and
 * `getExistingModules` (cli/module-utils.js), so an index into this list is
 * an index into the CLI's list. Unnumbered entries, which the tree may still
 * display, are not CLI items and are dropped here. What is no item at all is
 * dropped before, by `isCourseEntry`.
 */
function cliSiblings(names) {
  return names
    .filter((name) => /^\d/.test(name))
    .map((name) => ({ name, prefix: extractPosition(name) }))
    .sort((a, b) => a.prefix - b.prefix)
    .map((entry) => entry.name);
}

/**
 * The `--position` for `move-module`/`move-item` that makes the dragged entry
 * take the drop target's visual slot. Those flags are 1-based ordinals into
 * the sorted sibling list, not filename prefixes: `reorder` (cli/renumber.js)
 * removes the dragged entry, splices it back at position - 1 of the remaining
 * list and renumbers everything 1..N, so the entry's final ordinal is exactly
 * the position passed. The target's pre-move ordinal therefore lands the
 * dragged entry in the target's slot for up- and down-moves alike — the
 * removal shift on a down-move is absorbed by the CLI's post-removal splice.
 *
 * Returns null when the target is not a CLI sibling (no numeric prefix).
 */
function reorderPosition(names, targetName) {
  const index = cliSiblings(names).indexOf(targetName);
  return index === -1 ? null : index + 1;
}

/**
 * The `--position` for `movetomodule-item` that makes the moved entry take
 * the drop target's slot in the destination. Unlike the reorder commands this
 * flag is a literal prefix, not an ordinal: `moveEntry`
 * (cli/movetomodule-item.js) shifts destination entries with prefix >=
 * position up by one and hands the moved entry that prefix, without ever
 * renumbering the destination sequentially. The target's own prefix is
 * therefore the right value even with gapped numbering.
 *
 * Returns null when the target has no numeric prefix. A return of 0 (a
 * 00-prefixed target) is a slot the CLI cannot fill: it refuses positions
 * below 1, and `renumberUp` only shifts prefixes >= the position, so the 00
 * entry can never be moved out of the way. Callers must refuse the drop
 * rather than pass 0 on.
 */
function crossContainerPosition(targetName) {
  const match = targetName.match(/^(\d+)/);
  return match ? parseInt(match[1], 10) : null;
}

/**
 * The `movetomodule-item --position` prefix that appends to a container whose
 * entries are `names`: one past the highest existing prefix, matching the
 * CLI's own default. 1 for an empty container.
 */
function appendPosition(names) {
  const siblings = cliSiblings(names);
  return siblings.length === 0
    ? 1
    : extractPosition(siblings[siblings.length - 1]) + 1;
}

/**
 * The `--position` prefix for each entry of a batch landing at
 * `basePosition`, in dragged order: base, base+1, base+2, … Because
 * `renumberUp` shifts every destination prefix >= the position up by one,
 * each insertion pushes the previously landed tail one prefix higher, so
 * issuing the moves sequentially at these positions lands the batch in
 * exactly this order with the first entry on the target slot.
 *
 * Returns null when the batch would run past 99, the highest prefix the CLI
 * accepts — the caller must refuse the whole drop up front.
 */
function batchPositions(basePosition, count) {
  if (basePosition + count - 1 > 99) return null;
  return Array.from({ length: count }, (_, i) => basePosition + i);
}

/**
 * Dragged rows sorted into the order the tree displays them, which is the
 * order a batch drop must preserve at the landing point. VS Code hands the
 * drag selection over in click order, not visual order. Rows are the
 * serialised drag payload: { moduleFolderName, subfolderName, entryName }.
 */
function sortByVisualOrder(rows) {
  const key = (row) => [
    extractPosition(row.moduleFolderName || ''),
    row.subfolderName
      ? extractPosition(row.subfolderName)
      : extractPosition(row.entryName),
    // A subsection header sorts before its own children.
    row.subfolderName ? extractPosition(row.entryName) : -1,
  ];
  return rows.slice().sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
  });
}

/**
 * Refuse a multi-item drop the CLI cannot carry out as one unambiguous batch,
 * before the first call is made — a refused batch moves nothing. Returns the
 * refusal message, or null when the batch is safe.
 *
 * `rows` is the dragged payload (no module rows — the caller filters those),
 * `dest` is `{ dir, subfolderName }` with subfolderName null for a module
 * root, and `readDir` lists a directory as [{ name, isDirectory }].
 *
 * The suffix checks are load-bearing: after every CLI call the source
 * directory is renumbered to close the gap the move left, so the batch
 * re-finds each remaining entry (and each subsection directory on its path)
 * by its prefix-stripped suffix, the one name part no renumber rewrites. Two
 * siblings sharing a suffix would become indistinguishable the moment their
 * prefixes change, so such a batch is refused here rather than mis-resolved
 * later. Mid-batch nothing else can create a collision: source containers
 * only lose their dragged entries, and the one place the batch inserts is the
 * destination, guarded by the same-container and landing-clash checks below.
 */
function validateBatchDrop(rows, dest, readDir) {
  const destIsSubsection = dest.subfolderName != null;
  const destModuleRoot = destIsSubsection ? path.dirname(dest.dir) : dest.dir;
  const containerOf = (row) =>
    path.dirname(
      row.contextValue === 'subheader' ? row.folderPath : row.filePath,
    );

  // Every subsection on a row's path must be a numbered CLI sibling, or the
  // suffix lookup above cannot re-find it after the first move — which would
  // strand a partial batch that the single-item path handles fine.
  if (destIsSubsection && !/^\d/.test(dest.subfolderName)) {
    return `"${dest.subfolderName}" has no numeric prefix, so the batch cannot re-find it between moves.`;
  }

  for (const row of rows) {
    if (!/^\d/.test(row.entryName)) {
      return `"${row.entryName}" has no numeric prefix, so the CLI cannot move it.`;
    }
    if (row.subfolderName && !/^\d/.test(row.subfolderName)) {
      return `"${row.subfolderName}" has no numeric prefix, so the batch cannot re-find it between moves.`;
    }
    if (row.contextValue === 'subheader' && destIsSubsection) {
      return `"${row.entryName}" is a subsection, which can only land beside "${dest.subfolderName}" while dragged files land inside it, so one batch cannot do both. Drop the subsections onto a module or a top-level item.`;
    }
  }

  const draggedSubDirs = new Map(
    rows
      .filter((r) => r.contextValue === 'subheader')
      .map((r) => [r.folderPath, r.entryName]),
  );
  for (const row of rows) {
    if (row.contextValue === 'subheader') continue;
    const parent = path.dirname(row.filePath);
    if (draggedSubDirs.has(parent)) {
      return `"${row.entryName}" sits inside "${draggedSubDirs.get(parent)}", which is in the same drop; moving the subsection already moves it.`;
    }
  }

  const containers = rows.map(containerOf);
  if (containers.every((dir) => dir === dest.dir)) {
    return 'A multi-item reorder cannot say which dragged item takes the target slot. Reorder one item at a time.';
  }
  const inside = containers.findIndex((dir) => dir === dest.dir);
  if (inside !== -1) {
    return `"${rows[inside].entryName}" is already in the destination, which would mix a reorder into the move. Leave it out of the drop.`;
  }

  const listings = new Map();
  const list = (dir) => {
    if (!listings.has(dir)) listings.set(dir, readDir(dir));
    return listings.get(dir);
  };
  const dirNamesIn = (dir) =>
    list(dir)
      .filter((entry) => entry.isDirectory)
      .map((entry) => entry.name);

  for (let i = 0; i < rows.length; i++) {
    const matches = matchBySuffix(
      list(containers[i]).map((entry) => entry.name),
      nameSuffix(rows[i].entryName),
    );
    if (matches.length > 1) {
      return `"${matches[0]}" and "${matches[1]}" differ only in their numeric prefix, and renumbering rewrites prefixes mid-batch, so the batch cannot keep them apart. Move them one at a time.`;
    }
  }

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!row.subfolderName) continue;
    const moduleRoot = path.dirname(containers[i]);
    const matches = matchBySuffix(
      dirNamesIn(moduleRoot),
      nameSuffix(row.subfolderName),
    );
    if (matches.length > 1) {
      return `Subsections "${matches[0]}" and "${matches[1]}" differ only in their numeric prefix, so the batch could not tell them apart mid-run. Move their items one at a time.`;
    }
    if (moduleRoot === destModuleRoot && !destIsSubsection) {
      const clash = rows.find(
        (r) =>
          r.contextValue === 'subheader' &&
          nameSuffix(r.entryName) === nameSuffix(row.subfolderName),
      );
      if (clash) {
        return `Landing "${clash.entryName}" next to subsection "${row.subfolderName}" would make the two indistinguishable mid-batch. Drop it separately.`;
      }
    }
  }

  if (destIsSubsection) {
    const matches = matchBySuffix(
      dirNamesIn(destModuleRoot),
      nameSuffix(dest.subfolderName),
    );
    if (matches.length > 1) {
      return `Subsections "${matches[0]}" and "${matches[1]}" differ only in their numeric prefix, so the batch could not re-find the destination mid-run. Move the items one at a time.`;
    }
  }

  return null;
}

/**
 * Does this `path.relative` answer mean "not from inside `course/`"?
 *
 * Three of its answers do: the empty string is `course/` itself, `..` and
 * anything under it climbs back out, and an absolute result is a path it could
 * not express as a walk at all.
 *
 * `getCanvasId` used to ask this as `relative.startsWith('..')`, which is wrong
 * in both directions. It rejects `course/..hidden/01-x.md`, a legal directory
 * on macOS and Linux that is genuinely inside course/; and it accepts
 * `D:\elsewhere\x.md` against a workspace on `C:`, because that answer starts
 * with a drive letter rather than with dots, so a file on another drive was
 * keyed and looked up as though it were a course file. Two functions four
 * screens apart answering the same question two ways is how that survived.
 *
 * The flavour is a parameter for the same reason `shellQuote` takes one: the
 * last of the three is the win32 answer to a second drive letter, and on POSIX
 * `path.relative` cannot produce it, so with `path` hardcoded the leg that
 * exists for Windows could only ever be exercised on Windows. Callers pass
 * nothing and get the platform.
 */
function leavesCourse(rel, flavour = path) {
  return (
    rel === '' ||
    rel === '..' ||
    rel.startsWith(`..${flavour.sep}`) ||
    flavour.isAbsolute(rel)
  );
}

/**
 * Where `filePath` sits below `course/`, or null when it does not sit below it
 * at all. The containment test, in the one place both course lookups reach for
 * it.
 */
function courseRelative(workspaceRoot, filePath) {
  const rel = path.relative(path.join(workspaceRoot, 'course'), filePath);
  return leavesCourse(rel) ? null : rel;
}

/**
 * Where a file sits inside course/: `{ moduleFolder, segments }`, with
 * segments the path parts below the module folder, or null for a file the
 * module and item pickers have nothing to say about. Null covers a file
 * outside the workspace or outside course/, a file directly in the course/
 * root, and anything whose top-level folder is not a numbered module —
 * underscore folders included. A file deeper inside a numbered module always
 * resolves to that module, `_files/` assets and all: segments[0] may then name
 * an entry no picker lists, which promotes nothing, and the module itself is
 * still the answer.
 *
 * Comparison is `path.relative`, so a lookalike sibling (`course-notes/`, or
 * `01-mod` against `01-mod-extra`) never matches and trailing separators do
 * not matter. No case-folding is added here; comparisons inherit the
 * platform's path semantics (case-sensitive on POSIX, while
 * `path.win32.relative` compares case-insensitively).
 */
function courseLocation(workspaceRoot, filePath) {
  if (!workspaceRoot || !filePath) return null;
  const rel = courseRelative(workspaceRoot, filePath);
  if (rel === null) return null;
  const [moduleFolder, ...segments] = rel.split(path.sep);
  if (!/^\d/.test(moduleFolder) || segments.length === 0) return null;
  return { moduleFolder, segments };
}

/**
 * Whether a `courseLocation` is a course item the CLI's scanner reads: a file
 * at module root or one subsection down, with no `_` or `.` entry on the way
 * (`_files/` assets, drafts). The split command needs one, because
 * `split-item` renumbers the item's siblings and records the halves in the
 * sync state, which means nothing for a file the scanner never sees.
 *
 * @param {{moduleFolder: string, segments: string[]}|null} location
 * @returns {boolean}
 */
function isCourseItemLocation(location) {
  if (!location) return false;
  const { segments } = location;
  return (
    segments.length >= 1 &&
    segments.length <= 2 &&
    segments.every((segment) => !/^[_.]/.test(segment))
  );
}

/**
 * The quick-pick list with the first entry `isActive` matches moved to the
 * front, its description carrying `note` so the author can see why it leads.
 * Detection may only reorder, never skip a pick or drop a choice: every entry
 * stays in the list, and with no match the list comes back untouched. The
 * input array and the matched entry are not mutated.
 */
function promoteActive(items, isActive, note) {
  const index = items.findIndex(isActive);
  if (index === -1) return items;
  const active = items[index];
  const marked = {
    ...active,
    description: active.description ? `${active.description} · ${note}` : note,
  };
  return [marked, ...items.slice(0, index), ...items.slice(index + 1)];
}

/**
 * Whether a cross-module move's destination pick may seed the active file's
 * module. Seeding says "move the picked item into the module I am editing",
 * which only makes sense for an item known to lie outside that module: seeded
 * with the item's own module, Enter would run `movetomodule-item` onto the
 * module the item is already in, and that is no no-op — the CLI appends and
 * gap-closes, silently moving the file to the end of its module. A missing
 * location on either side never seeds: no active file gives nothing to offer,
 * and an item that cannot be placed cannot be shown to lie outside.
 *
 * Both arguments are `courseLocation` results (or null).
 */
function seedsDestination(itemLocation, activeLocation) {
  return (
    itemLocation != null &&
    activeLocation != null &&
    itemLocation.moduleFolder !== activeLocation.moduleFolder
  );
}

/**
 * The parsed `.canvas-sync.json`, or null when there is none to read.
 *
 * Read on every call rather than cached: a push or a pull rewrites that file
 * while the window stays open, and an id cached from before it would send the
 * author to the wrong object — or to none at all, for an item that has only
 * just been created. Unreadable and corrupt read as absent here; the two
 * lookups below have nothing to vouch for either way.
 *
 * @param {string} workspaceRoot
 */
function readSyncState(workspaceRoot) {
  if (!workspaceRoot) return null;
  try {
    return parseJson(
      fs.readFileSync(path.join(workspaceRoot, '.canvas-sync.json'), 'utf8'),
    );
  } catch {
    return null;
  }
}

/**
 * The row a record of `.canvas-sync.json` holds under a path. An accented
 * letter has two Unicode forms, and the file writes it in one character where
 * a folder may list the other, so a path that is in the record in neither
 * spelling is looked up by what both come to. The CLI's rule is
 * lib/project/sync-paths.js.
 *
 * @param {object} record - `modules`, a module's `items`, or `files`.
 * @param {string} key
 * @returns {object|undefined}
 */
function rowUnder(record, key) {
  if (!isRecord(record)) return undefined;
  if (Object.hasOwn(record, key)) return record[key];
  if (/^[\0-\x7f]*$/.test(key)) return undefined;
  const form = key.normalize();
  const name = Object.keys(record).find((other) => other.normalize() === form);
  return name === undefined ? undefined : record[name];
}

/**
 * The Canvas id recorded for a course file, or null.
 *
 * @param {string} workspaceRoot
 * @param {string} filePath - Absolute path to the course file.
 */
function getCanvasId(workspaceRoot, filePath) {
  if (!workspaceRoot) return null;
  const relative = courseRelative(workspaceRoot, filePath);
  if (relative === null) return null;
  const key = relative.split(path.sep).join('/');
  const state = readSyncState(workspaceRoot);
  for (const module of Object.values((state && state.modules) || {})) {
    const row = rowUnder(module && module.items, key);
    if (row && row.canvas_id != null) return String(row.canvas_id);
  }
  return null;
}

/** The schema of `.canvas-sync.json` this reads. The CLI's `SCHEMA_VERSION`. */
const SYNC_SCHEMA = 4;

/** A value that can hold rows or fields: a plain object, not an array. */
function isRecord(value) {
  return value != null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * The modules and the items of `.canvas-sync.json`, each by its key, or null
 * when the file says nothing the website could use. A copy of the part of
 * `readSyncFile` in lib/project/sync-file.js the publish state needs, held to
 * it by publish-state.test.js. That reader brings an older schema up to date,
 * and there is none it can bring up yet.
 *
 * @param {string} workspaceRoot
 * @returns {{modules: Map<string, object>, items: Map<string, object>}|null}
 */
function readSyncRows(workspaceRoot) {
  const data = readSyncState(workspaceRoot);
  if (!isRecord(data) || data.schema_version !== SYNC_SCHEMA) return null;
  const records = (value) =>
    Object.entries(isRecord(value) ? value : {}).filter(([, row]) =>
      isRecord(row),
    );
  const modules = new Map(records(data.modules));
  const items = new Map(
    [...modules.values()].flatMap((module) => records(module.items)),
  );
  return { modules, items };
}

/**
 * Rules that say a `published` key that is not there means nothing yet, given
 * what `readSyncRows` returns, a module's folder and an item's path or null.
 * `WAITS` in lib/project/visibility.js; registered at activation
 * (`extension.js`), because this file requires nothing outside Node.
 */
const waits = [];

/** Add such a rule. Returns a function that takes it out again. */
function registerPublishFallback(rule) {
  waits.push(rule);
  return () => waits.splice(waits.indexOf(rule), 1);
}

/**
 * Whether the engine this project runs has `publish` and `unpublish`, and with
 * them a publish state for everything in the course. The module beside the
 * CLI's entry is asked rather than the version, because 2.0.0-beta.1 was
 * released without it.
 */
function hasPublishCommands(workspaceRoot) {
  const entry = cliEntryPoint(workspaceRoot);
  return entry !== null && isFile(path.join(path.dirname(entry), 'publish.js'));
}

/**
 * Why a row is marked as unpublished, for its tooltip, or null for a row
 * without the mark.
 *
 * The mark is on what the website and the exports leave out, by the rule of
 * `createVisibility` in lib/project/visibility.js, which publish-state.test.js
 * holds this to. What the files mark counts in every course: a page that says
 * `published: false`, a module whose `_category_.json` says it and a file its
 * folder lists. Once the course has a `.canvas-sync.json` a key that is not
 * there means unpublished too, unless a rule in `waits` says it means nothing
 * yet. Two things differ from the website. The mark is a row's own, so an item
 * says nothing of the module it is in. And a subsection, which the website
 * never leaves out, is marked in a course that uses Canvas, where its heading
 * is hidden. An engine from before `publish` leaves out the page that says so
 * and nothing else.
 *
 * @param {string} workspaceRoot
 * @returns {(absPath: string, kind: string) => string|null} Made once per
 *   listing: it reads the sync state when it is made and not again.
 */
function unpublishedNotes(workspaceRoot) {
  const engine = hasPublishCommands(workspaceRoot);
  const canvas = engine && canvasInUse(workspaceRoot);
  const synced =
    canvas && fs.existsSync(path.join(workspaceRoot, '.canvas-sync.json'));
  const state = synced ? readSyncRows(workspaceRoot) : null;
  return (absPath, kind) => {
    if (kind !== 'markdown' && !engine) return null;
    const key = (courseRelative(workspaceRoot, absPath) || '')
      .split(path.sep)
      .join('/');
    const folder = key.split('/')[0];
    const isModule = key === folder;
    let published = publishedKey(absPath, kind);
    // A module whose `_category_.json` nobody can read has not said anything.
    if (isModule && published === undefined) published = null;
    if (published === null && synced) {
      const item = isModule ? null : key;
      if (!waits.some((rule) => rule(state, folder, item))) published = false;
    }
    if (published !== false) return null;

    if (isModule) {
      return canvas
        ? 'Unpublished: hidden from students with everything in it, on Canvas, on the website and in the exports'
        : 'Unpublished: left out of the website and the exports, with everything in it';
    }
    if (kind === 'folder') {
      // A subsection is a heading on Canvas and nothing anywhere else.
      return canvas
        ? 'Unpublished: Canvas hides this heading, and still shows the items under it'
        : null;
    }
    return canvas
      ? 'Unpublished: hidden from students on Canvas, on the website and in the exports'
      : 'Unpublished: left out of the website and the exports';
  };
}

/**
 * The Canvas module id a sync state records for a local module folder, as a
 * string, or null when it holds none.
 *
 * A module's id lives on the module entry itself (`canvas_module_id`), not in
 * any item row, so the path lookup `getCanvasId` does cannot reach it. A folder
 * the state does not list, or lists without an id, has never been pushed.
 *
 * @param {object|null} state - Parsed `.canvas-sync.json`.
 * @param {string} folderName - Local module folder, e.g. '01-introduction'.
 */
function moduleCanvasId(state, folderName) {
  const entry = rowUnder(state && state.modules, folderName);
  const id = entry && entry.canvas_module_id;
  return id == null ? null : String(id);
}

/**
 * The Canvas id recorded for a module folder, or null when that module has
 * never been pushed. Keyed by the folder name, the way `.canvas-sync.json` keys
 * modules: a module has no path row of its own for `getCanvasId` to find.
 *
 * @param {string} workspaceRoot
 * @param {string} moduleFolderName - e.g. '01-introduction'.
 */
function getModuleCanvasId(workspaceRoot, moduleFolderName) {
  if (!workspaceRoot || !moduleFolderName) return null;
  return moduleCanvasId(readSyncState(workspaceRoot), moduleFolderName);
}

/**
 * A Canvas URL reduced to the form the sync state records: no trailing
 * slashes, no `/api/v1`. A copy of `normaliseBaseUrl` in
 * lib/project/sync-file.js, which the extension cannot load (it ships no
 * dependencies and requires no file outside its own folder); helpers.test.js
 * runs both over one corpus.
 *
 * @param {string|undefined} url
 * @returns {string}
 */
function normaliseCanvasBaseUrl(url) {
  if (!url) return '';
  return String(url)
    .replace(/\/+$/, '')
    .replace(/\/api\/v1$/, '')
    .replace(/\/+$/, '');
}

/**
 * How `.canvas-sync.json` and `.env` disagree about which Canvas course they
 * mean, as a list of differences, or null when they agree (or one side says
 * nothing).
 *
 * The comparison `assertStateMatchesEnv` in lib/sync/state.js makes before
 * every CLI command that uses the state, copied for the same reason as
 * `normaliseCanvasBaseUrl` and pinned to it by the same parity test: a course
 * id of 0 or none claims no course, an absent URL claims no host, and only two
 * claims that differ count. "Open in Canvas" pairs the ids in the state with
 * the host and course in `.env`, so after a switch to a new academic year
 * without a reset it opened last year's ids in this year's course.
 *
 * @param {object|null} state - Parsed `.canvas-sync.json`.
 * @param {object} env - `.env` values, as readEnvConfig returns them.
 * @returns {string[]|null}
 */
function stateEnvMismatch(state, env) {
  if (!state) return null;
  const envCourse = env.CANVAS_COURSE_ID ? String(env.CANVAS_COURSE_ID) : '';
  const envUrl = normaliseCanvasBaseUrl(env.CANVAS_API_URL);
  const fileCourse =
    state.course_id != null && Number(state.course_id) !== 0
      ? String(state.course_id)
      : '';
  const fileUrl = normaliseCanvasBaseUrl(state.canvas_base_url);
  const differences = [];
  if (envCourse && fileCourse && envCourse !== fileCourse) {
    differences.push(`course ${fileCourse} (.env names course ${envCourse})`);
  }
  if (envUrl && fileUrl && envUrl !== fileUrl) {
    differences.push(`${fileUrl} (.env names ${envUrl})`);
  }
  return differences.length > 0 ? differences : null;
}

/**
 * Where "Open in Canvas" sends a module row.
 *
 * Canvas gives a module no page of its own: they all live on the course's
 * modules page, each one anchored by its id — the address `canvasItemUrl`
 * (cli/canvas/report.js) prints for an orphaned Canvas module too. So a module that
 * has been pushed deep-links to its own place in that list, and one that has
 * not, with no id to anchor on, opens the list itself: still where the author
 * was going.
 *
 * @param {string} baseUrl - Canvas base URL, without the /api/v1 suffix.
 * @param {string|number} courseId
 * @param {string|null} canvasModuleId
 */
function canvasModuleUrl(baseUrl, courseId, canvasModuleId) {
  const modulesPage = `${baseUrl}/courses/${courseId}/modules`;
  return canvasModuleId
    ? `${modulesPage}#module_${canvasModuleId}`
    : modulesPage;
}

/**
 * A value with one matched pair of surrounding quotes taken off.
 *
 * Matched at both ends and the same character on both: a lone quote at one
 * end, or a double at one end and a single at the other, is part of the value
 * and stays. So is every quote inside it, `KEY="say "hi""` keeping its inner
 * pair. A bare `"` is one character, not an empty quoted value.
 */
function unquote(value) {
  const quote = value[0];
  if (quote !== '"' && quote !== "'") return value;
  return value.length >= 2 && value.endsWith(quote)
    ? value.slice(1, -1)
    : value;
}

/**
 * One line of a `.env`, as the shapes a hand-edited one takes: an optional
 * `export`, leading whitespace, a quoted or bare value, and a trailing `#`
 * comment that the quotes protect. Modelled on dotenv's own `LINE` pattern
 * (node_modules/dotenv/lib/main.js), narrowed to the shapes this project's
 * `.env` is written in — see `readEnvConfig` for what is left out and why.
 *
 * The `^` is load-bearing: it is the whole of what tells a commented-out
 * `# CANVAS_COURSE_ID=99999` from a live one. `[^#\r]` rather than `[^#]` for
 * the bare value keeps a lone-CR file matching nothing, as it always has,
 * instead of reading the file as one long line.
 */
const ENV_LINE =
  /^\s*(?:export\s+)?(\w+)\s*=\s*('(?:\\'|[^'])*'|"(?:\\"|[^"])*"|[^#\r]*)\s*(?:#.*)?$/;

/**
 * Every `KEY=value` pair in the workspace's `.env`, as a plain object, or an
 * empty one when there is no file to read.
 *
 * The parse is by shape, not by name, so the whole file comes back —
 * CANVAS_API_TOKEN included. `extension.js` reads two of them, CANVAS_API_URL
 * and CANVAS_COURSE_ID, to build the "Open in Canvas" address.
 *
 * Hand-rolled rather than `require('dotenv')` deliberately: the extension is
 * installed into ~/.vscode/extensions with no `node_modules` of its own, and
 * reaching into the opened workspace's copy would let any folder someone opens
 * run code in the extension host. So this file stays dependency-free and
 * tracks dotenv by test instead — helpers.test.js runs a corpus of hand-edited
 * shapes through both and pins where the two part company. Where it stops
 * short, for want of any evidence a `.env` here takes those shapes: keys with
 * dots or hyphens, `KEY: value`, backtick quotes, `\n` escapes inside double
 * quotes, values spanning lines, a key and its `=` split across lines (dotenv
 * matches one global `/m` pattern whose `\s*=` crosses the newline, where this
 * reads a line at a time), and lone-CR (classic Mac) line endings.
 *
 * Quoting a value is ordinary `.env` practice, and `dotenv` — which every CLI
 * command loads this same file with (`cli/index.js`) — takes the quotes off.
 * Reading them as part of the value made the two disagree about one file:
 * `CANVAS_API_URL="https://school.instructure.com/api/v1"` sent every CLI
 * command to the right host and every "Open in Canvas" click to a URL
 * beginning with a quote character. The quotes come off here too.
 */
function readEnvConfig(root) {
  const envPath = path.join(root, '.env');
  try {
    const content = fs.readFileSync(envPath, 'utf8');
    const vars = {};
    // Split on either ending, and on a file that mixes them. ENV_LINE's
    // trailing `\s*` would absorb a stray carriage return on a plain line, so
    // the split looks redundant until a line carries an inline comment: `#.*`
    // stops dead at the `\r`, the `$` has nothing left to reach, and the line
    // is dropped whole. Splitting here is what keeps every line of a CRLF
    // `.env` readable, commented or not.
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(ENV_LINE);
      if (match) vars[match[1]] = unquote(match[2].trim());
    }
    return vars;
  } catch {
    return {};
  }
}

/** The variables `npx coursewright init` writes into `.env`, as lib/project/canvas-in-use.js lists them. */
const CANVAS_ENV_KEYS = [
  'CANVAS_API_URL',
  'CANVAS_API_TOKEN',
  'CANVAS_COURSE_ID',
];

/**
 * Whether a value is a web address: an absolute http or https URL with a host,
 * and no whitespace or control character anywhere in it. Open External Link
 * hands its URL to the system handler, which would as readily open a `file:`,
 * `vscode:` or `javascript:` address.
 *
 * A copy of `isWebUrl` in lib/convert/web-url.js, which the extension cannot
 * load, and held to it by a test in helpers.test.js.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isWebUrl(value) {
  if (typeof value !== 'string' || value === '') return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f\\]/.test(value)) return false;
  if (!/^https?:\/\/[^/]/i.test(value)) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.hostname !== ''
  );
}

/**
 * Whether the course in `root` uses Canvas: `.canvas-sync.json` is there, or
 * one of the three Canvas variables is set to something other than blank.
 *
 * A copy of `canvasInUse` in lib/project/canvas-in-use.js, which the extension cannot
 * load, and held to it by a test in helpers.test.js. The CLI reads the
 * variables from its environment after dotenv has loaded `.env` into it,
 * which keeps a value the shell already set; so here a key the extension
 * host's environment holds wins over the file, and the file answers for the
 * rest. The `coursewright.canvasInUse` context key is this answer, and the delete
 * and merge confirmations ask it before mentioning Canvas.
 *
 * @param {string} root - The workspace root.
 * @param {object} [env] - The environment, `process.env` by default.
 * @returns {boolean}
 */
function canvasInUse(root, env = process.env) {
  if (!root) return false;
  if (fs.existsSync(path.join(root, '.canvas-sync.json'))) return true;
  const fromFile = readEnvConfig(root);
  return CANVAS_ENV_KEYS.some((key) => {
    const value = key in env ? env[key] : fromFile[key];
    return String(value ?? '').trim() !== '';
  });
}

/**
 * The pool number a terminal name carries: the bare base name is 1, and
 * "<base> 2" and up are their number. Any other name — another suffix like
 * ": Preview", a literal "<base> 1" (never issued: 1 is the bare name), a
 * user's own terminal — is null: not a pool terminal.
 */
function terminalNumber(name, baseName) {
  if (name === baseName) return 1;
  if (!name.startsWith(`${baseName} `)) return null;
  const suffix = name.slice(baseName.length + 1);
  if (!/^\d+$/.test(suffix)) return null;
  const number = parseInt(suffix, 10);
  return number >= 2 ? number : null;
}

/**
 * Which terminal a streaming command may use, given the pool as
 * [{ name, busy, flavour }] with the most recently used entry last. A busy
 * terminal is never picked while an alternative exists: sending into one would
 * type the command line into whatever interactive prompt is open there (a sync
 * conflict question, the setup wizard, init's questions) as its answer.
 * Returns { action: 'reuse', index } or { action: 'create', name }.
 *
 * Policy: the lowest-numbered idle terminal wins; with no idle terminal a
 * new one is created under the lowest free number, so a number a closed
 * terminal freed is filled before the count grows. At `cap` owned terminals
 * the most recently used one is reused even though it reads busy — a shell
 * without integration never reports idle, so past the cap every command
 * would otherwise open one more terminal forever. Typing into a busy
 * terminal is the bug this function exists to avoid, but unbounded terminal
 * spawn is the greater harm, and shell integration is on by default in
 * every VS Code new enough to run this extension, so the trade-off is
 * rarely reached.
 *
 * `recordedOnly` is for a line that has to be quoted for the shell it is typed
 * into. An entry without a `flavour`, open since before the window reloaded, is
 * then as good as not there: it is not picked and does not count towards the
 * cap, and only its number stays taken. Counting it would have a window with
 * five such terminals type into its one busy terminal instead of opening a
 * second. So one window opens at most `cap` for such lines, beside what was
 * left from before.
 */
function pickTerminal(
  terminals,
  baseName,
  { cap = 5, recordedOnly = false } = {},
) {
  const passedOver = (entry) => recordedOnly && entry.flavour == null;
  let idle = -1;
  let count = 0;
  let latest = -1;
  for (let i = 0; i < terminals.length; i++) {
    if (passedOver(terminals[i])) continue;
    count += 1;
    latest = i;
    if (terminals[i].busy) continue;
    if (
      idle === -1 ||
      terminalNumber(terminals[i].name, baseName) <
        terminalNumber(terminals[idle].name, baseName)
    ) {
      idle = i;
    }
  }
  if (idle !== -1) return { action: 'reuse', index: idle };

  if (count >= cap) return { action: 'reuse', index: latest };

  const used = new Set(
    terminals.map((entry) => terminalNumber(entry.name, baseName)),
  );
  let number = 1;
  while (used.has(number)) number += 1;
  return {
    action: 'create',
    name: number === 1 ? baseName : `${baseName} ${number}`,
  };
}

// The shell names whose quoting rules this module knows, by flavour. A shell
// is only quoted for by name: guessing from the family a name looks like is
// what let csh and fish through the first version of this code, both of which
// break POSIX single-quoting in ways that corrupt a value silently.
const SHELL_NAMES = {
  cmd: ['cmd'],
  powershell: ['powershell', 'pwsh'],
  csh: ['csh', 'tcsh'],
  fish: ['fish'],
  posix: [
    'sh',
    'bash',
    'zsh',
    'dash',
    'ash',
    'ksh',
    'ksh93',
    'mksh',
    'pdksh',
    'busybox',
    'wsl',
  ],
};

/**
 * The bare executable name inside what VS Code reports as the shell, lowercased
 * and without its `.exe`. The reported value is usually a plain path, but it
 * can arrive quoted, with a trailing space, or with arguments appended
 * (`pwsh.exe -NoLogo`), and a name that fails to parse falls through to the
 * platform guess — on Windows, the unsafe direction. So: trim, unwrap a quoted
 * path, and end an unquoted Windows path at its `.exe` rather than at the first
 * space, because `C:\Program Files\...` has spaces inside the path itself.
 *
 * Shapes this deliberately does not chase, because every one of them is
 * pathological and none is a shell VS Code would report: a POSIX path that both
 * contains a space and carries arguments (`/opt/my shell/fish -l`), a directory
 * called something.exe (`C:\my.exe dir\cmd.exe`), and a doubled suffix
 * (`bash.exe.exe`). Each resolves to a name no list matches, which lands on the
 * platform guess.
 */
function shellExecutable(shellPath) {
  let text = String(shellPath || '').trim();
  if (!text) return '';
  if (text[0] === '"' || text[0] === "'") {
    const close = text.indexOf(text[0], 1);
    text = close === -1 ? text.slice(1) : text.slice(1, close);
  } else {
    const exe = text.match(/^(.*?\.exe)(?=\s|$)/i);
    text = exe ? exe[1] : text.split(/\s/)[0];
    // A stray trailing quote would otherwise defeat the .exe suffix strip and
    // send a cmd.exe to the platform guess, which is the unsafe direction.
    text = text.replace(/["']+$/, '');
  }
  return text
    .split(/[\\/]/)
    .pop()
    .toLowerCase()
    .replace(/\.exe$/, '');
}

/**
 * Which quoting rules a command line typed into the terminal needs.
 *
 * `shellPath` is what VS Code reports as the shell it will start
 * (`vscode.env.shell`), and a name this module knows always decides on its own:
 * a terminal opened without an explicit `shellPath` runs that shell, and on
 * Windows the answer is genuinely one of several (PowerShell, cmd, or a POSIX
 * shell on a win32 platform — Git Bash, WSL), so the platform must never
 * overrule a known name. Windows paths are compared case-insensitively, with
 * either separator.
 *
 * `platform` decides for a name no list matches, and for no name at all (in
 * practice never: `vscode.env.shell` is a non-optional string in the API).
 * win32 then means PowerShell, VS Code's default terminal profile there;
 * anywhere else, POSIX. This is a guess in both directions, and it is the
 * likeliest shell rather than the safest one — there is no safe fallback, since
 * every flavour's quoting is an injection somewhere else (cmd's caret form
 * leaves `$(…)` live inside the double quotes a POSIX shell would see).
 *
 * @param {string|undefined} shellPath
 * @param {string} platform - A `process.platform` value.
 * @returns {'posix'|'powershell'|'pwsh'|'cmd'|'csh'|'fish'}
 */
function shellFlavour(shellPath, platform) {
  const name = shellExecutable(shellPath);
  for (const [flavour, names] of Object.entries(SHELL_NAMES)) {
    if (!names.includes(name)) continue;
    // The same language with another `npx` behind it: see `shellQuote`.
    return flavour === 'powershell' && platform !== 'win32' ? 'pwsh' : flavour;
  }
  return platform === 'win32' ? 'powershell' : 'posix';
}

/**
 * A value no quoting rule for this shell can carry. Thrown rather than
 * returned, because the caller must not send anything at all: the whole point
 * is that there is no string that would mean this value there.
 */
class UnquotableValue extends Error {
  constructor(value, flavour, character) {
    const shown = value.length > 60 ? `${value.slice(0, 60)}…` : value;
    const problem =
      character === '\0'
        ? 'a null byte, which cannot be part of any command-line argument'
        : character === '%'
          ? // One literal: a test reads a `+` beside the word as a line built by hand.
            'the form %NAME:a=b%, which Windows fills in from the variable of that name when npm starts the command'
          : `a line break, which ${flavour} would run as a second command`;
    super(`${JSON.stringify(shown)} contains ${problem}`);
    this.name = 'UnquotableValue';
    this.value = value;
    this.flavour = flavour;
  }
}

// What each flavour cannot represent at all. A NUL is impossible everywhere: it
// terminates a C string, so no argument can contain one. A line break is
// carried only where that is verified, and refused everywhere else, because
// where it is not carried it is an injection and not a lost value: csh reports
// "Unmatched '" and then runs the second line as a fresh command (verified in
// csh and tcsh, `-c` and interactive), and cmd would do the same. PowerShell is
// unverifiable here and shares cmd's failure mode, so it is refused too; on
// Windows the case cannot arise anyway, because Win32 forbids control
// characters in filenames.
//
// The weak entry in this table is fish. POSIX carrying a newline was measured
// end to end — typed into a real interactive bash and zsh on a pty, argv read
// back from the child — but fish was only ever reachable non-interactively
// here (the one binary available segfaults under a pty), so "fish's reader
// continues an open quote across a newline" is reasoned from its documented
// grammar, not observed. If that reasoning is wrong, fish is an injection like
// csh rather than corruption like a folded CR. Anyone who gets an interactive
// fish should check that case first.
const UNREPRESENTABLE = {
  posix: /\0/,
  fish: /\0/,
  csh: /[\0\r\n]/,
  cmd: /[\0\r\n]/,
  powershell: /[\0\r\n]/,
  pwsh: /[\0\r\n]/,
};

/**
 * What no line can carry to the CLI on Windows, whichever shell it is typed
 * into: `%NAME:a=b%`, cmd's form for a variable with one text replaced by
 * another.
 *
 * The value reaches npm as it is. `npx` then starts the project's
 * `coursewright.cmd` through a cmd of its own, with an escape of its own that
 * puts a caret before a `%` and none before a `:`, and cmd reads
 * `%NAME:a=b^%` as that form. Measured on Windows 11 with npm 11.19.1, from
 * Windows PowerShell 5.1 and from cmd: `%OS:W=w%` arrived as `windows_NT`,
 * `%CD:a=a%` as the project's folder, `%OS:=%` broke the line. What goes in
 * is the variable as it is, so a `&` in it is one cmd acts on. A name that is
 * no variable stays, and so does every form without the `=` (`%OS:~0,2%`,
 * `%OS:x%`, `50%: then 60%`), but which names are variables is the machine's
 * to say, so the form is refused whatever the name. No file or folder has
 * such a name on Windows, where a `:` is not allowed in one: it is a search
 * term somebody typed.
 */
const NPM_ON_WINDOWS_FILLS_IN = /%[^%:]+:[^%]*=[^%]*%/;

/**
 * `value` as one argument of a command line for a `shellFlavour` shell.
 *
 * Throws `UnquotableValue` for a value the flavour cannot represent (see
 * `UNREPRESENTABLE`) or that npm changes after it (see
 * `NPM_ON_WINDOWS_FILLS_IN`), and a plain Error for a flavour it does not
 * know. All are refusals, not fallbacks: quoting for the wrong shell is the
 * injection this module exists to prevent, so there is nothing safe to return.
 *
 * What each flavour guarantees, and what it cannot:
 *
 * **posix** (sh, bash, zsh, dash, ksh, WSL, Git Bash) — single quotes, with the
 * `'\''` idiom for an embedded quote. Everything else is literal inside them:
 * `$`, a backtick, `!` (history expansion does not run inside quotes in these
 * shells), `\`, glob characters, whitespace and the control operators `;`,
 * `&&`, `|`. A newline survives too: the open quote continues onto the next
 * line, and the value arrives with the newline in it — measured by typing one
 * into a real interactive bash and zsh on a pty, which is what `sendText`
 * does, and checking the argv the child received. That is the shell grammar;
 * the delivery channel is narrower, because a pty is not a pipe — a TAB
 * triggers completion, ESC/DEL/VT/FF/NUL are swallowed and a CR arrives as LF,
 * none of which quoting can restore. Verified by round-tripping the hostile
 * corpus through real sh, bash, zsh, dash and ksh.
 *
 * **csh** (csh, tcsh) — the POSIX idiom plus `!` written as `\!` *inside* the
 * quotes, because csh runs history expansion before it parses quotes, so single
 * quotes do not protect a `!` there. `\!` is the form csh accepts inside single
 * quotes, and it drops that backslash, so the value arrives intact. Verified
 * against real csh and tcsh: over this module's 28-value hostile corpus the
 * plain POSIX rule fails 4 under `tcsh -c` — loudly on `wow!!`, `!important`
 * and `a!b` ("Event not found", the line never runs) and silently on `a\!b`,
 * which arrives as `a!b`. Typed into an interactive tcsh it fails more, and
 * worse: `!$` is silently replaced by the previous command's last argument
 * (measured — the value came back as `seeded-argument`). The csh rule passes
 * all 28 in both. Same pty caveat as POSIX, and measured there too: a TAB in
 * the value is eaten by completion before the shell ever parses the line. A
 * newline is refused, not quoted; see `UNREPRESENTABLE`.
 *
 * **fish** — single quotes, but fish's single quotes are not POSIX single
 * quotes: `\\` and `\'` are escapes inside them and nothing else is. So a
 * backslash has to be doubled and a quote written `\'`. fish has no history
 * expansion, so `!` needs nothing. Verified against real fish 4.8.1: all 28
 * hostile values round-trip, and the POSIX rule breaks 2 of them there — a
 * hard parse error on `C:\dir\`, whose trailing backslash escapes fish's
 * closing quote, and silent corruption of `a\\b` into `a\b`. A newline is
 * carried correctly (verified under `-c`; fish would not start interactively
 * in this sandbox, so that path is untested).
 *
 * **pwsh** (PowerShell on macOS and Linux) — single quotes, doubling an
 * embedded quote. PowerShell does no interpolation inside them, and its four
 * curly single quotes (U+2018 to U+201B) open and close a string as the
 * straight one does, so those are doubled as well: `Lina’s page` in plain
 * single quotes would end at the apostrophe and leave the rest live. `npx` is
 * npm's own script there, run by node, so there is no second parse.
 *
 * **powershell** (Windows PowerShell 5.1 and PowerShell 7 on Windows) — the
 * line names `npx.cmd` (see `commandLineFor`), so a value is read four times:
 *   1. By PowerShell, as the literal above.
 *   2. By PowerShell again, when it builds the one string Windows hands a
 *      program. For a `.cmd` both versions do that in the way the documentation
 *      calls Legacy; 7.3 and later do because `$PSNativeCommandArgumentPassing`
 *      is `Windows` there, which makes the exception for a `.cmd`. An empty
 *      argument is dropped. One with whitespace outside double quotes gets a
 *      `"` around it, and 7 doubles a backslash at its end where 5.1 does not.
 *      Nothing else is touched, a `"` inside it included.
 *   3. By `cmd`, which Windows starts for a batch file with that string as its
 *      command line, and
 *   4. by `cmd` again, for the `%*` with which `npx.cmd` starts node, whose C
 *      runtime then splits it.
 * The last three are the cmd rule below, so that is the general form: the value
 * quoted for cmd, as a PowerShell literal. Its first `"` comes before any
 * whitespace and its quotes are even in number, so step 2 adds nothing. A value
 * that needs none of that keeps the plain literal, because the author reads
 * these lines: step 2 puts the quotes around `'two words'` itself, and inside
 * them cmd leaves everything but a `%` and a `"` alone. Without whitespace
 * there are no quotes, so there a metacharacter asks for the general form too.
 *
 * What this cannot cover is an author who set that preference to `Standard` in
 * 7.3 or later. Under it PowerShell escapes for a program and not for cmd, and
 * the general form arrives changed, a `&` in it live; PowerShell's own
 * documentation warns about batch files for that reason. The plain literal is
 * right under it too. Read from PowerShell's documentation and its source
 * (`NativeCommandParameterBinder.cs`) and modelled in the tests, but not
 * executed: there is no Windows in this repo's toolchain.
 *
 * **cmd** — two layers, because cmd hands the raw line to the program and the
 * program parses it again:
 *   1. The program's layer, the MSVC CRT rules — `node.exe` has a `wmain`, so
 *      its argv comes from the CRT's own parser, not from
 *      `CommandLineToArgvW`. The two agree everywhere except on the rule this
 *      depends on: for `""` inside a quoted region the CRT emits one quote and
 *      stays in the region, while `CommandLineToArgvW` needs three consecutive
 *      quotes for that. A program that took its argv from
 *      `CommandLineToArgvW` would therefore split several of these values.
 *      Wrap in `"`, write an embedded `"` as `""`, and double a backslash run
 *      that sits immediately before a quote. `""` rather than the more familiar
 *      `\"` because `npx.cmd` forwards `%*` on to `node` and cmd re-parses that
 *      line: cmd does not know about backslash escapes, so `\"` would close the
 *      quoted section early and leave a following `&` live, while a doubled
 *      quote keeps cmd's quote parity balanced and still reads as one literal
 *      quote to the CRT. A `"` in the value therefore survives both hops.
 *   2. cmd's own layer: prefix every one of `( ) % ! ^ " < > & | :` with `^`,
 *      the quotes from step 1 included, so cmd never enters a quoted section at
 *      all. This is the only way to cover `%`: cmd expands `%VAR%` inside
 *      double quotes, but percent expansion runs before caret removal, so
 *      `^%VAR^%` looks up a variable named `VAR^`, misses, and survives as the
 *      literal text. The `:` is there for `%VAR:a=b%`, where the name ends at
 *      the colon and a caret before the last `%` comes too late.
 * A newline is refused rather than quoted, for the reason given on
 * `UNREPRESENTABLE`. What remains uncovered is `!` under `cmd /v:on`, where
 * delayed expansion re-reads it inside quotes; that stays unreachable in
 * practice, since Win32 forbids control characters in filenames and nothing
 * here enables delayed expansion. The cmd rules are modelled against the
 * documented parsers, not executed: there is no Windows in this toolchain.
 *
 * @param {string} value
 * @param {'posix'|'powershell'|'pwsh'|'cmd'|'csh'|'fish'} flavour
 * @param {string} [platform] - Where the shell runs. `cmd` and `powershell`
 *   are flavours of Windows alone, whatever this says.
 * @throws {UnquotableValue} when the flavour cannot represent the value.
 */
function shellQuote(value, flavour, platform = process.platform) {
  const text = String(value);
  const unrepresentable = UNREPRESENTABLE[flavour];
  if (!unrepresentable) {
    throw new Error(
      `shellQuote: unknown shell flavour ${JSON.stringify(flavour)}`,
    );
  }
  const found = text.match(unrepresentable);
  if (found) throw new UnquotableValue(text, flavour, found[0]);
  const onWindows =
    platform === 'win32' || flavour === 'cmd' || flavour === 'powershell';
  if (onWindows && flavour !== 'pwsh' && NPM_ON_WINDOWS_FILLS_IN.test(text)) {
    throw new UnquotableValue(text, flavour, '%');
  }

  if (flavour === 'pwsh') return powershellLiteral(text);
  if (flavour === 'powershell') {
    const plain =
      /^[^"%]*[^"%\\]$/.test(text) &&
      (text.includes(' ') || !/[()!^<>&|]/.test(text));
    return powershellLiteral(plain ? text : cmdQuoted(text));
  }
  if (flavour === 'fish') return `'${text.replace(/[\\']/g, '\\$&')}'`;
  if (flavour === 'csh') {
    return `'${text.replace(/'/g, "'\\''").replace(/!/g, '\\!')}'`;
  }
  if (flavour === 'cmd') return cmdQuoted(text);
  return `'${text.replace(/'/g, "'\\''")}'`;
}

/** `text` as one argument of a line cmd reads: see **cmd** above `shellQuote`. */
function cmdQuoted(text) {
  const quoted = `"${text.replace(/(\\*)"/g, '$1$1""').replace(/(\\+)$/, '$1$1')}"`;
  return quoted.replace(/[()%!^"<>&|:]/g, '^$&');
}

/** `text` as a PowerShell string literal: see **pwsh** above `shellQuote`. */
function powershellLiteral(text) {
  return `'${text.replace(/['\u2018-\u201B]/g, '$&$&')}'`;
}

/**
 * `line`, which starts with `npx`, as the shell it is typed into has to read it.
 *
 * PowerShell takes `npx` for npm's `npx.ps1`, and the execution policy a fresh
 * Windows has for Windows PowerShell refuses to run a script: the author gets
 * "running scripts is disabled on this system" and no command. `npx.cmd`, which
 * npm installs beside it, runs under every policy, and is what `npx` means to
 * cmd as it is. A POSIX shell on Windows has npm's `npx` shell script, and
 * everywhere else there is one `npx`.
 *
 * @param {string} line
 * @param {string} flavour - As `shellFlavour` gives it.
 * @returns {string}
 */
function commandLineFor(line, flavour) {
  return flavour === 'powershell' || flavour === 'cmd'
    ? line.replace(/^npx /, 'npx.cmd ')
    : line;
}

/** The engine's npm package name, and the folder it installs under. */
const ENGINE_PACKAGE = 'coursewright';

/** The command the engine declares under `bin`, the one `npx coursewright` runs. */
const ENGINE_BIN = 'course';

/** What marks a folder as a Coursewright project (docs/architecture.md). */
const PROJECT_MARKER = 'course.config.yml';

/**
 * The engine the project at `workspaceRoot` has installed, as
 * `{ dir, manifest }`, or null when `node_modules/coursewright` holds no
 * `package.json` that parses to an object.
 *
 * Read as data, never loaded: this parses one JSON file with `fs` and
 * `JSON.parse`, and nothing in it or in its callers hands a workspace path to
 * `require`. The reason is the one `readEnvConfig` gives for not requiring
 * dotenv out of the workspace: a module loaded from the opened folder runs in
 * the extension host, so any folder someone opens could run code there. The
 * CLI this finds runs in a child process on the author's own `node`, which is
 * where it always ran.
 */
function installedEngine(workspaceRoot) {
  if (!workspaceRoot) return null;
  const dir = path.join(workspaceRoot, 'node_modules', ENGINE_PACKAGE);
  const manifest = safeReadJSON(path.join(dir, 'package.json'), null);
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return null;
  }
  return { dir, manifest };
}

/** Whether `file` is a regular file (or a link to one). */
function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * The file an installed engine's `bin.course` names, as an absolute path, or
 * null when it names none, names one outside the package, or names one that
 * is not there.
 *
 * The bin is what `npx coursewright` runs in a terminal, so the background runner
 * and the terminal commands start the same file. A path that climbs out of
 * the package is refused: the manifest is the workspace's to write, and a bin
 * of `../../tools/x.js` is not the engine's.
 */
function engineBinPath(engine) {
  const bin = engine && engine.manifest.bin;
  const relative = bin && typeof bin === 'object' ? bin[ENGINE_BIN] : null;
  if (typeof relative !== 'string' || relative === '') return null;
  const entry = path.resolve(engine.dir, relative);
  const inside = path.relative(engine.dir, entry);
  if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
    return null;
  }
  return isFile(entry) ? entry : null;
}

/**
 * Where the CLI this extension drives lives for the project at
 * `workspaceRoot`, or null when the open folder carries none.
 *
 * Two places, in this order:
 *
 * 1. The engine the project installed: `node_modules/coursewright`, at the
 *    path its `package.json` gives as `bin.course`. That is where a project
 *    that depends on the engine has it.
 * 2. `cli/index.js` in the folder itself: the 1.x layout, where the template
 *    ships the CLI beside `course/` and the repository is both the tooling and
 *    the course. A 1.x workspace has no `node_modules/coursewright`, so this
 *    is what it always finds.
 *
 * The installed engine wins when both exist, for two reasons. It is what
 * `npx coursewright` in the integrated terminal runs, since npm puts the project's
 * `node_modules/.bin` first, and the background runner and the terminal
 * commands have to agree on which engine edits the tree. And in a project that
 * depends on the engine, a `cli/index.js` at its root is the author's own
 * file, a lesson's starter code for instance, which this must never mistake
 * for the course CLI.
 *
 * There is no third place. The runner used to fall back on `npx`, which cost
 * more than it bought: on Windows the program is `npx.cmd`, libuv resolves no
 * `.cmd` from PATH, and Node 24 refuses to run one without a shell at all (the
 * CVE-2024-27980 fix), so the fallback could only ever fail there — with an
 * ENOENT naming a program the author never typed. A workspace with neither is
 * not a course project the extension can drive, and saying that plainly (see
 * `missingCliMessage`) is worth more than a second way to fail.
 */
function cliEntryPoint(workspaceRoot) {
  const engine = resolveEngine(workspaceRoot);
  return engine ? engine.entry : null;
}

/**
 * The engine the extension drives for the project at `workspaceRoot`, as
 * `{ entry, layout, manifest, nodeRange }`, or null when there is none. The one place
 * that decides which engine that is: `cliEntryPoint` takes its `entry`,
 * `installedEngineVersion` its version and `projectNodeRange` its
 * `engines.node`, so the three can never describe two different engines.
 *
 * - `installed`: `node_modules/coursewright` with a usable `bin.course`.
 *   `manifest` is that package's `package.json`.
 * - `template`: the 1.x layout's `cli/index.js`, used when there is no usable
 *   installed engine. `manifest` is the project's own `package.json` when it
 *   names itself `coursewright`, as the template's does, and null otherwise:
 *   a `package.json` under another name is not the engine's, and its version
 *   says nothing about the CLI that runs. Its `engines.node` still counts:
 *   the template's CLI runs on whatever Node the project's `package.json`
 *   asks for, renamed or not.
 *
 * An installed engine whose bin is missing or unusable counts as no engine at
 * all. Before this resolver, the version check and the Node check read its
 * `package.json` all the same, while the runner had already fallen back to
 * `cli/index.js`: a warning about one engine and a run of another.
 */
function resolveEngine(workspaceRoot) {
  if (!workspaceRoot) return null;
  const installed = installedEngine(workspaceRoot);
  const bin = engineBinPath(installed);
  if (bin) {
    return {
      entry: bin,
      layout: 'installed',
      manifest: installed.manifest,
      nodeRange: nodeRangeOf(installed.manifest),
    };
  }
  const entry = path.join(workspaceRoot, 'cli', 'index.js');
  if (!fs.existsSync(entry)) return null;
  const own = safeReadJSON(path.join(workspaceRoot, 'package.json'), null);
  const isObject = own && typeof own === 'object' && !Array.isArray(own);
  return {
    entry,
    layout: 'template',
    manifest: isObject && own.name === ENGINE_PACKAGE ? own : null,
    nodeRange: isObject ? nodeRangeOf(own) : null,
  };
}

/** A manifest's `engines.node`, or null. */
function nodeRangeOf(manifest) {
  const engines = manifest && manifest.engines;
  return (engines && typeof engines.node === 'string' && engines.node) || null;
}

/** Whether `workspaceRoot` holds the project marker, `course.config.yml`. */
function isCourseProject(workspaceRoot) {
  return (
    Boolean(workspaceRoot) && isFile(path.join(workspaceRoot, PROJECT_MARKER))
  );
}

/**
 * Whether the project's own `package.json` lists the engine as a dependency
 * of any kind. That is the case `missingCliMessage` answers with "run npm
 * install": the project asks for the engine and does not have it yet.
 */
function declaresEngine(workspaceRoot) {
  if (!workspaceRoot) return false;
  const pkg = safeReadJSON(path.join(workspaceRoot, 'package.json'), null);
  if (!pkg || typeof pkg !== 'object') return false;
  return [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ].some(
    (field) =>
      pkg[field] &&
      typeof pkg[field] === 'object' &&
      Object.prototype.hasOwnProperty.call(pkg[field], ENGINE_PACKAGE),
  );
}

/**
 * What the background runner tells the author when `cliEntryPoint` finds
 * nothing, without the `Coursewright: ` prefix the notification adds.
 *
 * Two cases, because they have two different fixes. A project whose
 * `package.json` names `coursewright` has asked for the engine and not
 * installed it, which `npm install` in that folder settles. Anything else is
 * a folder that is not a course project, or a folder inside or above one, and
 * the fix is to open the project folder itself.
 */
function missingCliMessage(workspaceRoot) {
  if (declaresEngine(workspaceRoot)) {
    return (
      `This project lists ${ENGINE_PACKAGE} in package.json, but ` +
      `node_modules/${ENGINE_PACKAGE} is not installed, so there is no ` +
      'course CLI to run. Run `npm install` in the project folder, then try ' +
      'again.'
    );
  }
  return (
    'No course CLI in this workspace: neither ' +
    `node_modules/${ENGINE_PACKAGE} nor cli/index.js is here. Open the ` +
    'course project folder itself, the one that holds course.config.yml.'
  );
}

/**
 * What in the path of a project's folder keeps npm on Windows from starting
 * the project's CLI: see `unstartableFolderMessage`.
 */
const NPM_ON_WINDOWS_CANNOT_START_IN = {
  '&': 'runs what follows the & as a command of its own',
  '^': 'drops the ^ and looks for Coursewright in a folder that is not there',
  ';': 'takes the ; for the end of a folder on its PATH and finds no Coursewright',
};

/**
 * Why no line typed into a terminal can start the CLI of the project in
 * `projectRoot`, without the `Coursewright: ` prefix the notification adds, or
 * null when one can.
 *
 * `npx` starts `node_modules\.bin\coursewright.cmd`, a launcher npm writes at
 * install, through a cmd of its own. The launcher reads the folder it is in
 * with `SET dp0=%~dp0`, without quotes, so cmd acts on what that path holds.
 * Measured on Windows 11 with npm 11.19.1, with launchers npm itself wrote,
 * from Windows PowerShell 5.1 and from cmd: in `R&D course` the line ended in
 * "'D' is not recognized as an internal or external command" and no CLI ran,
 * in `x&node mark.js&y` the project's own `mark.js` ran, in `a^b` node looked
 * for the CLI under `ab`, and in a folder with a `;` npm warned that its PATH
 * has the delimiter in it and found no `coursewright`. A space, parentheses, a
 * `%`, a `!`, an apostrophe and letters outside ASCII all start. Which shell
 * the line is typed into changes nothing, Git Bash included, since npm starts
 * that cmd itself. The background runner is not affected: it starts node with
 * the CLI's file and no shell.
 *
 * Nothing typed can mend it, so nothing is typed and the author reads why.
 * Under WSL the `npx` is Linux's and would start; that is refused too, since
 * `bash.exe` names both.
 *
 * @param {string} projectRoot - The project's folder, as an absolute path.
 * @param {string} [platform] - A `process.platform` value.
 * @returns {string|null}
 */
function unstartableFolderMessage(projectRoot, platform = process.platform) {
  if (platform !== 'win32') return null;
  const character = /[&^;]/.exec(String(projectRoot))?.[0];
  if (!character) return null;
  return `This project is in ${projectRoot}, and on Windows npm cannot start a command from a folder with ${character} in its path: it ${NPM_ON_WINDOWS_CANNOT_START_IN[character]}. Rename or move the folder, then try again.`;
}

/**
 * Which open folder is the course project: the first one holding
 * `course.config.yml`, else the first one that carries a CLI (see
 * `cliEntryPoint`), else the first folder, else undefined.
 *
 * Always the first folder used to be the answer, so a multi-root workspace
 * that listed a starter-code folder or a notes folder before the course drove
 * a project that is not there. The marker is the project format's own rule,
 * the one the CLI finds a project by (`cli/project-root.js`), so it comes
 * first: it holds for a project that depends on the engine and for the 1.x
 * layout alike, and it picks the project even before `npm install` has put a
 * CLI in it, which is when the runner's advice to install is worth giving.
 * The CLI check stays second for a 1.x course that deleted its
 * `course.config.yml`, which the CLI still serves, and the first-folder
 * fallback keeps a workspace with neither answering as before, so Setup's
 * warning still names the right folder. Two course projects in one window is
 * not chosen between: the first wins, as it did.
 *
 * @param {string[]} folderPaths - The workspace folders, in their order.
 * @param {(root: string) => boolean} [hasCli] - Injection point for tests.
 * @param {(root: string) => boolean} [isProject] - Injection point for tests.
 * @returns {string|undefined}
 */
function courseWorkspaceRoot(
  folderPaths,
  hasCli = (root) => cliEntryPoint(root) !== null,
  isProject = isCourseProject,
) {
  const folders = (folderPaths || []).filter(Boolean);
  return (
    folders.find((root) => isProject(root)) ||
    folders.find((root) => hasCli(root)) ||
    folders[0]
  );
}

/**
 * The range of engine versions this extension declares it works with, in the
 * one form it accepts: `>=a.b.c <d.e.f`, as `{ min, max }` of
 * `[major, minor, patch]`, lower bound included and upper bound excluded.
 *
 * Deliberately not a semver parser. The extension's manifest is the only
 * place a range comes from, so anything else is a mistake in that manifest,
 * and it throws rather than being read as something nearby:
 * `test/release-hygiene.test.js` parses the shipped range, so the mistake
 * fails `npm test` instead of reaching an author.
 *
 * @param {string} range
 * @returns {{min: number[], max: number[]}}
 * @throws {Error} for anything but the one form.
 */
function parseEngineRange(range) {
  const match = /^>=(\d+)\.(\d+)\.(\d+) <(\d+)\.(\d+)\.(\d+)$/.exec(
    typeof range === 'string' ? range : '',
  );
  if (!match) {
    throw new Error(
      `engine range ${JSON.stringify(range)} is not of the form ` +
        '">=a.b.c <d.e.f", the only one the extension reads',
    );
  }
  const numbers = match.slice(1).map(Number);
  const min = numbers.slice(0, 3);
  const max = numbers.slice(3);
  if (versionAtLeast(min, max)) {
    throw new Error(
      `engine range ${JSON.stringify(range)} admits no version: its lower ` +
        'bound is not below its upper bound',
    );
  }
  return { min, max };
}

/**
 * An engine version as `[major, minor, patch]`, or null when it is not one.
 * A pre-release or build suffix is ignored, so `2.0.0-beta.1` compares as
 * `2.0.0`: a pre-release of the next major counts as that major, which is
 * the side to err on.
 */
function parseEngineVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(
    typeof text === 'string' ? text.trim() : '',
  );
  return match ? match.slice(1).map(Number) : null;
}

/**
 * The engine version the project at `workspaceRoot` has, read from disk with
 * no child process, as `{ version, layout }`, or null when it cannot be read.
 *
 * `layout` is `installed` for `node_modules/coursewright/package.json`, the
 * same engine `cliEntryPoint` prefers, and `template` for the 1.x layout,
 * where the project's own `package.json` is the engine's and says so with the
 * name `coursewright`. A project `package.json` under another name is not an
 * engine, and its version says nothing about one.
 */
function installedEngineVersion(workspaceRoot) {
  const engine = resolveEngine(workspaceRoot);
  if (!engine || !engine.manifest) return null;
  return typeof engine.manifest.version === 'string'
    ? { version: engine.manifest.version, layout: engine.layout }
    : null;
}

/**
 * Where `version` sits against `range`: `ok`, `older` (below the lower bound),
 * `newer` (at or above the upper bound), or `unknown` when the version does
 * not parse. The range is parsed by `parseEngineRange` and throws the same.
 */
function engineCompatibility(version, range) {
  const { min, max } = parseEngineRange(range);
  const parsed = parseEngineVersion(version);
  if (!parsed) return 'unknown';
  if (!versionAtLeast(parsed, min)) return 'older';
  if (versionAtLeast(parsed, max)) return 'newer';
  return 'ok';
}

/** How each layout updates its engine, for the "update the project" warning. */
const ENGINE_UPDATE_HINT = {
  installed: 'run `npm install coursewright@latest` in the project folder',
  // Never the 1.x update script: once 2.0 is on `main` it merges the package
  // repository's layout into the course. A 1.x course has no copy of the
  // guide, so it is named by its address on `main`: an extension carrying this
  // text is released from `main`, which holds the guide from 2.0.0 on.
  template:
    'this course was made from the 1.x template, so move it to Coursewright ' +
    '2 with npx coursewright@2 migrate, as the guide at ' +
    'https://github.com/lars-derichter/coursewright/blob/main/docs/migrating-to-2.md ' +
    'describes, and do not run its update-from-upstream.sh, which no longer ' +
    'fits what it merges from',
};

/**
 * Where the author gets the extension for an engine newer than this one knows.
 *
 * A marketplace refuses a prerelease, so the extension for one is a file on the
 * release of that engine, whichever extension asks. For a stable engine a
 * prerelease, which was installed from a file, is updated by the next file. A
 * stable extension came from a marketplace, where VS Code has the update, or
 * from the file on the site. It cannot tell which, and whether a listing is
 * open is the owner's step and nothing here knows: its text names both ways,
 * the view first and the file for when the view has nothing.
 *
 * @param {string} own - This extension's version.
 * @param {string} engine - The version of the project's engine.
 * @returns {string}
 */
function extensionUpdateHint(own, engine) {
  const isPrerelease = (version) => version.includes('-');
  if (isPrerelease(engine)) {
    return (
      `Coursewright ${engine} is a prerelease, and the extension for it is ` +
      'the coursewright.vsix on its release, https://github.com/lars-derichter/' +
      `coursewright/releases/tag/v${engine}. Install that file over this one`
    );
  }
  if (isPrerelease(own)) {
    return (
      `this one is a prerelease (${own}), which VS Code does not update. ` +
      'Download the latest coursewright.vsix from ' +
      'https://coursewright.md/download/coursewright.vsix and install it over ' +
      'this one'
    );
  }
  return (
    'choose Update for Coursewright in the Extensions view, which VS Code ' +
    'does by itself for an extension from a marketplace unless automatic ' +
    'updates are off. If the view offers no update, download the latest ' +
    'coursewright.vsix from https://coursewright.md/download/coursewright.vsix ' +
    'and install it over this one'
  );
}

/**
 * The warning the extension shows at activation when the project's engine is
 * outside the range the extension declares, without the `Coursewright: `
 * prefix, or null when there is nothing to warn about.
 *
 * It names the side to update. An engine below the range is older than this
 * extension was built for: update the project. One at or above the upper
 * bound is newer than this extension knows: update the extension. An engine
 * whose version cannot be read draws nothing, because a guess would be a
 * warning about nothing.
 *
 * @param {string} workspaceRoot
 * @param {string} range - The manifest's `coursewright.engine`.
 * @param {string} version - The manifest's `version`, which says where an
 *   update of the extension comes from.
 * @returns {string|null}
 */
function engineVersionWarning(workspaceRoot, range, version) {
  const found = installedEngineVersion(workspaceRoot);
  if (!found) return null;
  const { min, max } = parseEngineRange(range);
  const status = engineCompatibility(found.version, range);
  if (status === 'older') {
    return (
      `This project's Coursewright engine is ${found.version}, and this ` +
      `version of the extension needs ${min.join('.')} or later. Update the ` +
      `project: ${ENGINE_UPDATE_HINT[found.layout]}.`
    );
  }
  if (status === 'newer') {
    return (
      `This project's Coursewright engine is ${found.version}, newer than ` +
      `this version of the extension supports (below ${max.join('.')}). ` +
      `Update the extension: ${extensionUpdateHint(version, found.version)}.`
    );
  }
  return null;
}

/**
 * The environment the CLI child runs with: this process's, minus
 * `ELECTRON_RUN_AS_NODE`, plus `CW_RESULT=1`.
 *
 * The child is the author's own `node` (see `resolveCliNode`), not the editor's
 * Electron binary, so it needs nothing telling it to behave as node. The
 * variable is taken out rather than left in because the extension host has it:
 * VS Code's bootstrap assigns it to `process.env` at runtime, and a child that
 * inherited it would hand it on to anything Electron-based the CLI ever
 * started, which would then boot as a node interpreter instead of itself.
 *
 * `CW_RESULT=1` asks the item commands for their result line (cli/result.js),
 * which `splitCliResult` takes back out of what they print.
 */
function cliChildEnv(env) {
  const child = { ...env };
  delete child.ELECTRON_RUN_AS_NODE;
  child[CLI_RESULT_ENV] = '1';
  return child;
}

/** The variable and the line prefix of cli/result.js, which this mirrors. */
const CLI_RESULT_ENV = 'CW_RESULT';
const CLI_RESULT_PREFIX = 'CW_RESULT ';

/**
 * A run's stdout, split into what a person reads and the result line an item
 * command adds for the extension (see cli/result.js): `{ text, result }`, with
 * every result line taken out of `text` so neither the output channel nor the
 * status bar shows one, and `result` the last of them parsed, or null.
 *
 * Null too for a line that does not parse or is not an object of the shapes
 * the CLI writes: the result is a convenience (opening or revealing an item),
 * and a run that succeeded is not to be reported as failed over one.
 *
 * @param {string} stdout
 * @returns {{text: string, result: object|null}}
 */
function splitCliResult(stdout) {
  // Anything but a string is handed back as it came, for the caller's own
  // handling to trip over: the runner's catch exists for exactly that, and
  // coercing it here would report a run nobody could read as a success.
  if (typeof stdout !== 'string') return { text: stdout, result: null };
  const kept = [];
  let result = null;
  for (const line of stdout.split('\n')) {
    if (!line.startsWith(CLI_RESULT_PREFIX)) {
      kept.push(line);
      continue;
    }
    result = parseResultLine(line.slice(CLI_RESULT_PREFIX.length));
  }
  return { text: kept.join('\n'), result };
}

/** One result line's JSON, checked against the shapes cli/result.js writes. */
function parseResultLine(json) {
  let value;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const isPath = (p) => typeof p === 'string' && p.length > 0;
  const isMove = (m) => m && isPath(m.from) && isPath(m.to);
  const out = {};
  if (Array.isArray(value.created) && value.created.every(isPath)) {
    out.created = value.created;
  }
  if (isMove(value.renamed)) out.renamed = value.renamed;
  if (isMove(value.moved)) out.moved = value.moved;
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * The absolute path a result points the editor at, or null: the first path a
 * creation names, or where a rename or move ended. A path that leaves the
 * workspace is refused; the CLI writes project-relative paths, and nothing
 * that does not is something to open.
 *
 * @param {string} workspaceRoot
 * @param {object|null} result - As `splitCliResult` returns it.
 * @returns {string|null}
 */
function resultTarget(workspaceRoot, result) {
  if (!workspaceRoot || !result) return null;
  const rel =
    (result.created && result.created[0]) ||
    (result.renamed && result.renamed.to) ||
    (result.moved && result.moved.to);
  if (!rel || path.posix.isAbsolute(rel) || path.win32.isAbsolute(rel)) {
    return null;
  }
  const abs = path.resolve(workspaceRoot, ...rel.split('/'));
  return leavesCourse(path.relative(workspaceRoot, abs)) ? null : abs;
}

/** The executable names `findNodeOnPath` looks for, by platform. */
function nodeExecutableNames(platform) {
  return platform === 'win32' ? ['node.exe'] : ['node'];
}

/**
 * The first `node` on `env`'s PATH that is an executable file, or null.
 *
 * The same lookup a shell makes for `node`, done by hand because nothing here
 * may start a shell and `execFile` would only report ENOENT. A mise, nvm or
 * Volta shim counts: it is an executable file, and running it picks the
 * version the project pins, which is the point. On Windows the name is
 * `node.exe`: a `node.cmd` shim cannot be started without a shell, which this
 * runner never uses.
 *
 * @param {object} env - The environment whose PATH to search; Windows spells
 *   the key `Path`, so either casing is read.
 * @param {string} [platform]
 * @returns {string|null}
 */
function findNodeOnPath(env, platform = process.platform) {
  const key = Object.keys(env || {}).find((k) => k.toLowerCase() === 'path');
  const entries = key ? String(env[key]).split(path.delimiter) : [];
  for (const dir of entries) {
    if (!dir) continue;
    for (const name of nodeExecutableNames(platform)) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate, platform)) return candidate;
    }
  }
  return null;
}

/** Whether `file` is a regular file this process may execute. */
function isExecutableFile(file, platform = process.platform) {
  try {
    if (!fs.statSync(file).isFile()) return false;
    if (platform !== 'win32') fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * The lowest Node version an `engines.node` range allows, as `[major, minor,
 * patch]`, or null when the range is not the simple `>=X.Y.Z` this project
 * writes. A range this cannot read is not checked at all: refusing to run over
 * a manifest the author edited would be worse than letting the CLI say so.
 */
function minimumNodeVersion(range) {
  const match = /^\s*>=\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?\s*$/.exec(
    String(range || ''),
  );
  if (!match) return null;
  return [Number(match[1]), Number(match[2] || 0), Number(match[3] || 0)];
}

/** `v26.13.0` as `[26, 13, 0]`, or null for anything else. */
function parseNodeVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text || '').trim());
  return match ? match.slice(1).map(Number) : null;
}

/** Whether version `a` is at least `b`; both `[major, minor, patch]`. */
function versionAtLeast(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return true;
}

/**
 * The `engines.node` the CLI declares, or null: from the `package.json` of
 * the engine `resolveEngine` picks, the installed engine's own when it is the
 * one that runs, else the 1.x layout's, which is the engine's too.
 *
 * The engine's and not the project's, because it is the engine's code that
 * runs: a project that depends on it may declare no Node version at all, or
 * an older one.
 */
function projectNodeRange(workspaceRoot) {
  const engine = resolveEngine(workspaceRoot);
  return engine ? engine.nodeRange : null;
}

/** What `resolveCliNode` asks the node it found. */
const NODE_VERSION_FLAG = '--version';

/** The advice every refusal below ends with. */
const NODE_FIX =
  'Install Node.js {min} or later, make sure `node` is on the PATH VS Code ' +
  'starts with, and restart VS Code, or set coursewright.nodePath to the ' +
  'node executable.';

/**
 * The `node` the background runner starts the CLI with, checked against the
 * project's `engines.node` before anything runs.
 *
 * The editor's own Electron binary used to run it, and that was the bug: its
 * Node is whatever the editor bundles (20.15 in VS Code 1.93, the declared
 * floor), and the CLI's dependencies need a newer one, so every background
 * command failed on `ERR_REQUIRE_ESM` before the CLI printed a line. The
 * author's own `node` is the one `npx coursewright` uses in their terminal, so the
 * two routes now agree on what runs. `coursewright.nodePath` overrides the
 * PATH lookup, for an editor started without the PATH the terminal has.
 *
 * `node --version` runs in the workspace, so a version manager's shim answers
 * with the version the project pins. `childProcess` is passed in, so the
 * caller's `child_process` is the one used and a test can stand in for it.
 *
 * @param {object} options
 * @param {object} options.env - The environment the child will run with.
 * @param {string} options.workspaceRoot
 * @param {string} [options.configuredPath] - `coursewright.nodePath`.
 * @param {object} options.childProcess - `child_process`, for `execFile`.
 * @param {string} [options.platform]
 * @returns {Promise<{ok: true, nodePath: string, version: string} |
 *   {ok: false, message: string}>}
 */
function resolveCliNode({
  env,
  workspaceRoot,
  configuredPath,
  childProcess,
  platform = process.platform,
}) {
  const range = projectNodeRange(workspaceRoot);
  const minimum = minimumNodeVersion(range);
  const shownMin = minimum ? minimum.join('.') : '24';
  const fix = NODE_FIX.replace('{min}', shownMin);

  let nodePath;
  if (configuredPath) {
    if (!isExecutableFile(configuredPath, platform)) {
      return Promise.resolve({
        ok: false,
        message:
          `coursewright.nodePath is ${configuredPath}, which is not an ` +
          'executable file, so the course CLI cannot run. Point it at the ' +
          'node executable, or clear it to use the `node` on PATH.',
      });
    }
    nodePath = configuredPath;
  } else {
    nodePath = findNodeOnPath(env, platform);
    if (!nodePath) {
      return Promise.resolve({
        ok: false,
        message:
          'No `node` found on the PATH VS Code was started with. Course ' +
          'Manager runs the course CLI with your own Node.js, the one ' +
          `\`npx coursewright\` uses in a terminal. ${fix}`,
      });
    }
  }

  return new Promise((resolve) => {
    // The flag is named rather than written as a literal array: this is
    // node's own `--version`, not a CLI argv, and the extension's CLI
    // contract scan (`test/vscode/cli-contract.test.js`) reads any array
    // with a string literal at its head as a command it has to check.
    childProcess.execFile(
      nodePath,
      [NODE_VERSION_FLAG],
      { cwd: workspaceRoot, env, timeout: 30 * 1000 },
      (err, stdout) => {
        const version = parseNodeVersion(stdout);
        if (err || !version) {
          const reason = err ? err.message.split('\n')[0] : 'no version';
          resolve({
            ok: false,
            message: `${nodePath} --version failed (${reason}). ${fix}`,
          });
          return;
        }
        const shown = `v${version.join('.')}`;
        if (minimum && !versionAtLeast(version, minimum)) {
          resolve({
            ok: false,
            message:
              `The \`node\` Course Manager found, ${nodePath}, is ${shown}, ` +
              `and the course CLI needs ${shownMin} or later. ${fix}`,
          });
          return;
        }
        resolve({ ok: true, nodePath, version: shown });
      },
    );
  });
}

/**
 * A queue that runs one task at a time, in the order they arrive.
 *
 * Two structural commands that overlap both renumber a directory and both
 * rewrite `.canvas-sync.json`, and the second reads a tree the first is halfway
 * through rewriting. Nothing stops an author from starting the second one: a
 * drop, a palette command and a context-menu command are three independent
 * events, and a batch drop already fires the CLI once per dragged row.
 *
 * It serialises commands, not batches. A batch drop is a loop of separate
 * commands, so two overlapping batches still interleave step by step; what
 * keeps that honest is `_resolveRowPath`, which re-resolves each row and
 * refuses an ambiguous one, so the outcome is a stopped batch rather than a
 * wrong move.
 *
 * The hazard in a plain promise chain is a deadlock. A task that queues another
 * task and waits for it waits forever, because its own turn is what has to end
 * first, and a wedged queue takes every later command with it — no error, and
 * nothing in the log. No call site does that today (each one is entered from a
 * VS Code command or a drop handler, never from inside a run), but "today" is
 * not a guarantee, so the queue does not rely on it: `AsyncLocalStorage` tells
 * it when a call comes from inside one of its own tasks, and such a call runs
 * straight through instead of queueing.
 *
 * The escape is scoped to the run, and the flag is what scopes it. A store is
 * inherited by every async resource seeded while the task ran, and those
 * outlive the task: a `.then` registered inside it and resolved later, a
 * `setTimeout` it started, a promise it created and something else settled.
 * Measured, not feared — before the flag, a call fired from a timer that a
 * previous run's completion callback had started sailed past the queue, with
 * two CLI children alive at once. The shape is one small feature away: a Retry
 * button on the error notification is registered inside the run and pressed
 * long after it. So the test is not "is there a store" but "is that run still
 * going", which also settles what a leaked context reaching a later drop
 * handler could do: nothing, because the flag it finds is already false.
 *
 * What the escape still costs, unchanged: a nested call is outside the queue,
 * so it is unserialised against whatever else runs while it lasts. That is
 * what every call had before this queue existed.
 *
 * One thing every task owes the queue: it must settle. The next turn waits for
 * this one, so a task that never resolves stops every later command for the
 * session. `execCli` is written so that each of its paths settles, the
 * completion callback included.
 */
function createSerialQueue() {
  const inTask = new AsyncLocalStorage();
  let tail = Promise.resolve();

  return function enqueue(task) {
    if (inTask.getStore()?.active) return Promise.resolve().then(task);

    const turn = { active: true };
    const result = tail.then(() => inTask.run(turn, task));
    // The next task waits for this one to settle, not to succeed: a task that
    // throws must not wedge the queue, and its failure belongs to the caller
    // holding `result` rather than to whoever is next in line. The same two
    // handlers close the turn, so a run that failed leaks no escape either.
    const close = () => {
      turn.active = false;
    };
    tail = result.then(close, close);
    return result;
  };
}

/**
 * Call `announce` when `work` has not settled inside the window `schedule`
 * opens, and never once it has.
 *
 * `schedule(fn)` opens the window and returns the function that closes it —
 * `setTimeout`/`clearTimeout` in the extension, something deterministic in the
 * tests. Both settle paths close it, so a run that fails fast stays as quiet as
 * one that succeeds fast; handling the rejection here is also what keeps a
 * failed run from reaching the host as an unhandled rejection.
 */
function announceIfSlow(work, announce, schedule) {
  const close = schedule(announce);
  const stop = () => close();
  work.then(stop, stop);
}

/**
 * One indicator for however many runs are outstanding.
 *
 * `track(work, title)` per run: the indicator opens when some run has been
 * outstanding longer than the window `schedule` defines, and closes when the
 * last outstanding run settles. `show(title)` opens it and returns the function
 * that closes it.
 *
 * The counting is the whole point, and a drop is what proves it. Ten rows
 * dropped on a module are ten separate runs, queued; a window armed per run
 * opens one indicator for every row still waiting when its own window expires.
 * Measured on the version before this: a ten-row drop stacked eight
 * simultaneous indicators and unwound them one at a time — the same
 * one-per-rename nuisance the delay was there to prevent, moved rather than
 * removed. So the window arms per run, because a run that waits its turn is
 * exactly the one nobody has been told about, but what it opens is shared.
 *
 * The title is the one belonging to the run that opened the indicator. For the
 * ordinary single command that is its name; for a batch it is the name of the
 * command that was slow first, which is what is running.
 *
 * Both settle paths count, so a run that fails or is rejected releases the
 * indicator like any other. A rejected run reaching the host is what would
 * otherwise leave a spinner turning with nothing behind it.
 */
function createProgressGate(schedule, show) {
  let outstanding = 0;
  let close = null;

  return function track(work, title) {
    outstanding += 1;
    const settled = () => {
      outstanding -= 1;
      if (outstanding === 0 && close) {
        const finish = close;
        close = null;
        finish();
      }
    };
    work.then(settled, settled);
    announceIfSlow(
      work,
      () => {
        if (close) return;
        close = show(title);
      },
      schedule,
    );
  };
}

/**
 * The terminal the preview should type into, with what is known about its
 * shell: `{ terminal, flavour }`, or null when the caller has to open one.
 *
 * A stamp is a fact about one terminal object, not about a name, so `known`,
 * the one this window opened and stamped, comes first, wherever it stands
 * among the others of its name. Another terminal under the name, from before a
 * window reload or somebody else's, has a shell nobody here knows, and its
 * stamp is null. The rule of the terminal pool holds for it: it takes a line
 * that needs no quoting (`unquoted`), and a line that carries a value to quote
 * passes it over.
 *
 * Held apart from the command so it can be tested: the case that matters is one
 * where two terminals share a name, and driving that through a live editor is
 * not something a test can do.
 */
function previewTerminalEntry(
  terminals,
  name,
  known,
  { unquoted = false } = {},
) {
  const open = (terminals || []).filter((terminal) => terminal.name === name);
  const usable = (entry) => entry.flavour != null || unquoted;
  if (known && open.includes(known.terminal) && usable(known)) return known;
  return unquoted && open.length > 0
    ? { terminal: open[0], flavour: null }
    : null;
}

/**
 * A value as the digits every shell reads as they stand, or null for anything
 * else. The one kind of value a command line may carry without being quoted
 * for the shell it is typed into, and the preview's port is the only one there
 * is: `previewPort` answers a whole number, and this is asked where the line
 * is built, so that nothing there rests on what `previewPort` happens to
 * return.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
function bareDigits(value) {
  const text = typeof value === 'number' ? String(value) : value;
  return typeof text === 'string' && /^[0-9]+$/.test(text) ? text : null;
}

/** Where the preview server runs when nothing says otherwise. */
const DEFAULT_PREVIEW_PORT = 3000;

/**
 * The port the preview command should use, as `{ port, rejected }`.
 *
 * `rejected` is the configured value when it could not be used, so the caller
 * can say so: silently falling back would leave an author who set 3001 looking
 * at a preview on 3000 with nothing to explain it.
 *
 * The port is not cosmetic here. It goes into the URL that decides whether a
 * server is already running, so a wrong one either polls whatever else answers
 * on 3000 and opens that, or waits two minutes for a Docusaurus that is
 * answering happily on another port.
 *
 * A number reaches this straight from the settings file, where nothing enforces
 * the manifest's schema: VS Code reports a type mismatch in the editor and
 * hands the value over anyway. A digits-only string is taken, because that is
 * the mistake a settings file invites (`"previewPort": "3001"`); anything else,
 * including a boolean, a float and 0 (which means "any free port" to a server
 * and nothing at all to a poller), is refused. A leading zero is refused with
 * them: `"007"` is a typo, and reading it as 7 would put the preview on a
 * privileged port without a word.
 */
function previewPort(configured) {
  if (configured === undefined || configured === null) {
    return { port: DEFAULT_PREVIEW_PORT, rejected: null };
  }
  const port =
    typeof configured === 'number'
      ? configured
      : typeof configured === 'string' &&
          /^(?:0|[1-9]\d*)$/.test(configured.trim())
        ? Number(configured.trim())
        : NaN;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { port: DEFAULT_PREVIEW_PORT, rejected: configured };
  }
  return { port, rejected: null };
}

/**
 * The course title as `course.config.yml` spells it, or null when the file
 * has no top-level `title:` this can read.
 *
 * The preview needs one fact from that file: which site a running Docusaurus
 * is serving, and the title is what tells two courses apart (see
 * `classifyPreviewResponse`). The CLI reads the file with js-yaml, which the
 * extension cannot load (it ships no dependencies), so this reads the one key
 * with the reader the tree has for frontmatter, `topLevelScalars`, and trims
 * it as `loadCourseConfig` does. A test runs the shapes through js-yaml as
 * well, to keep the two in step.
 *
 * Whatever that reader does not take for a text comes back null, and the probe
 * then goes on the generator tag alone rather than refusing a server whose
 * title it misread: a file it cannot read, a list, and what the two YAMLs do
 * not read alike, because the reader is YAML 1.1 and the CLI reads this file
 * as YAML 1.2. That is a number or a word that may be one (`2026`, `08`,
 * `0o17`, `+.5`), and a title over more lines between quotes, which shows in
 * a line break, a tab or two spaces in it.
 *
 * @param {string} text - The file's content.
 * @returns {string|null}
 */
function parseConfigTitle(text) {
  const values = topLevelScalars(String(text).replace(/^\uFEFF/, ''));
  const title = values?.get('title');
  if (typeof title !== 'string') return null;
  const name = title.trim();
  const readsOtherwise =
    /^[-+]?(?:\.?\d[\da-fxob_.:+-]*|\.(?:inf|nan))$/i.test(name) ||
    /[\t\n]| {2}/.test(name);
  return readsOtherwise ? null : name || null;
}

/**
 * The site title the preview should find, read from `course.config.yml` in
 * the workspace, or null when the file or its title cannot be read.
 *
 * @param {string} workspaceRoot
 * @returns {string|null}
 */
function readSiteTitle(workspaceRoot) {
  try {
    return parseConfigTitle(
      fs.readFileSync(path.join(workspaceRoot, 'course.config.yml'), 'utf8'),
    );
  } catch {
    return null;
  }
}

/** The five entities an HTML serialiser writes in text, decoded. */
function decodeHtmlText(text) {
  return String(text).replace(
    /&(amp|lt|gt|quot|#39|#x27|apos);/g,
    (m, name) =>
      ({
        amp: '&',
        lt: '<',
        gt: '>',
        quot: '"',
        '#39': "'",
        '#x27': "'",
        apos: "'",
      })[name],
  );
}

/**
 * Whether a response on the preview port comes from this course's site:
 * 'ours', or 'foreign' for anything else.
 *
 * Any HTTP answer used to count, so a different application on the port, a
 * Docusaurus serving another course, or an error page was opened as though it
 * were the preview. Three things now have to hold: a 2xx status, the
 * `<meta name="generator" content="Docusaurus…">` tag every Docusaurus page
 * carries (the dev server's HTML shell included), and, when the course title
 * is known, a `<title>` that is that title or ends in ` | <title>`, which is
 * how Docusaurus titles the shell and every page under the site.
 *
 * @param {number} status - The HTTP status code.
 * @param {string} body - The start of the response body.
 * @param {string|null} expectedTitle - From readSiteTitle; null skips the
 *   title check.
 * @returns {'ours'|'foreign'}
 */
function classifyPreviewResponse(status, body, expectedTitle) {
  if (!(status >= 200 && status < 300)) return 'foreign';
  const html = String(body || '');
  if (!/<meta\s+name=["']generator["']\s+content=["']Docusaurus/i.test(html)) {
    return 'foreign';
  }
  if (expectedTitle == null) return 'ours';
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return 'foreign';
  const title = decodeHtmlText(m[1]).trim();
  return title === expectedTitle || title.endsWith(` | ${expectedTitle}`)
    ? 'ours'
    : 'foreign';
}

/**
 * What to tell the author about a directory listing that threw, or null when
 * there is nothing to tell.
 *
 * The tree lists a directory each time it draws a row, and every one of those
 * listings races the author: a folder can be renamed, moved or deleted between
 * the refresh being scheduled and the read happening, and the CLI's own
 * renumbering renames folders under the tree by design. A throw there takes out
 * whatever the caller was building, up to and including the whole view.
 *
 * Catching it is not enough on its own, because "gone" and "unreadable" are not
 * the same event and an empty tree is a plausible answer to only one of them:
 *
 *   - ENOENT and ENOTDIR mean the folder is not there any more, or is not a
 *     folder. The refresh that follows the change will draw the truth, so
 *     saying nothing is right.
 *   - Everything else — EACCES on a folder whose permissions changed, EMFILE
 *     when the host has run out of descriptors — means the content is there and
 *     this process cannot see it. Answering [] silently would draw an empty
 *     module and call it the truth.
 */
function directoryReadError(dir, error) {
  const code = error && error.code;
  if (code === 'ENOENT' || code === 'ENOTDIR') return null;
  const reason = code || (error && error.message) || 'unknown error';
  return `${dir} could not be read (${reason}), so the tree is showing it empty.`;
}

/**
 * What is wrong with a typed points-possible value, or null when nothing is.
 * The shape `showInputBox`'s `validateInput` wants.
 *
 * What counts as valid is the CLI's answer, not Canvas's: the value goes to
 * `--points`, and `readPoints` in `cli/new-item.js` decides there what reaches
 * the frontmatter. This is a copy of that rule, kept by hand because an
 * installed extension has no `node_modules` and no `cli/` to require the
 * original out of (AGENTS.md), and held to the same table of cases in
 * `test/helpers/points-cases.js` so the copy cannot quietly stop matching.
 *
 * The rule, in a sentence: a plain decimal and nothing else. Digits, then
 * optionally a point and more digits, and what comes back has to print as the
 * digits that went in.
 *
 *   - A fraction is a real number of points. Canvas takes
 *     `points_possible: 2.5` and `lib/sync/canvas-write.js` sends whatever the
 *     frontmatter holds, so the box used to send authors to the frontmatter for
 *     a value the flag carries perfectly well. How fine a fraction may be is
 *     Canvas's business to round in its gradebook, not this box's to cut off.
 *   - Zero is valid: an assignment worth no points is an ordinary Canvas
 *     assignment.
 *   - Empty is valid and means 100, which is what the box is pre-filled with
 *     and what the CLI's own interactive prompt defaults to on an empty answer.
 *
 * What is refused is refused for being a guess about intent, never for being a
 * fraction: a sign (`-5`, `+5`, `-0`), an exponent (`1e5`, `0e2`), a hex
 * literal, a numeric separator, whitespace in the middle, a decimal point with
 * nothing on one side of it (`.5`, `5.`). The minus is the one that matters,
 * because commander hands `--points -5` through as a value rather than reading
 * it as a flag of its own, and nothing is worth minus five points. The rest are
 * slips rather than shorthands, and go the same way. The last check is the one
 * that used to be `Number.isSafeInteger`, widened to cover fractions: past 2^53
 * the digits stop being kept, and past six zeros after the point a number
 * prints itself as `1e-7`.
 *
 * Which puts the edge where `String` stops writing a number out in full rather
 * than where the arithmetic stops being exact. A one with twenty zeros after it
 * is accepted and a one with twenty-one is refused, because the second prints
 * as `1e+21`; 2^53 exactly is accepted, although it is past the safe integers,
 * because it prints as itself. That is on purpose. What the guard protects is
 * the file saying what the author typed, and a value that prints as itself does
 * that no matter how large it is — while `1e+21` in the frontmatter is a number
 * nobody wrote there. Nothing in this range is a real number of points either
 * way, so the line is drawn where it can be stated exactly.
 */
function validatePoints(value) {
  const typed = String(value ?? '').trim();
  if (typed === '') return null;
  if (!/^\d+(\.\d+)?$/.test(typed)) {
    return 'Points must be 0 or more, written as digits or a decimal like 2.5';
  }
  // Leading zeros and trailing zeros past the point carry nothing and do not
  // survive the trip through a number, so they come off before the comparison.
  const [whole, fraction = ''] = typed.split('.');
  const kept = fraction.replace(/0+$/, '');
  const spelled = whole.replace(/^0+(?=\d)/, '') + (kept ? `.${kept}` : '');
  if (spelled !== String(Number(typed))) {
    return 'That is more digits than a number keeps';
  }
  return null;
}

/**
 * The item types `new-item` can create where it is being run, as quick-pick
 * rows in the order they are offered.
 *
 * Only one of them depends on the place. A subsection is a folder of items,
 * and the CLI will not put one inside another: `--type subsection` together
 * with `--subsection` exits 1 (cli/new-item.js). Offering the row from a
 * subheader row and refusing it afterwards asked a question with a wrong
 * answer in it, and the wrong answer is the one a reader picks precisely when
 * they do not know the rule. The row keeps its "module root only" note where
 * it is offered, so its absence lower down reads as the rule rather than as
 * something missing.
 *
 * The `type` values are what goes to `--type`, so they have to be the CLI's
 * own spellings; helpers.test.js holds them against its VALID_TYPES.
 */
function newItemTypes({ inSubsection = false } = {}) {
  return [
    { label: 'Page', type: 'page' },
    { label: 'Assignment', type: 'assignment' },
    { label: 'Discussion', type: 'discussion' },
    { label: 'External URL', type: 'url' },
    ...(inSubsection
      ? []
      : [
          {
            label: 'Subsection',
            type: 'subsection',
            description: 'module root only',
          },
        ]),
    { label: 'File', type: 'file' },
  ];
}

/**
 * Where `export-toc` writes the curated table of contents, or null when no
 * folder is open to write it in.
 *
 * One fact, three readers that have to agree on it: the command that generates
 * the file and opens it for editing, the activation check that restores the
 * context key gating "Coursewright: Export via TOC...", and the watcher that clears
 * that key when the file goes away. The CLI's own `--output` can put the file
 * somewhere else; the extension never asks it to, so this is the path it means.
 */
function curatedTocPath(root) {
  if (!root) return null;
  return path.join(root, 'exports', 'toc.md');
}

module.exports = {
  splitCliResult,
  resultTarget,
  batchStopMessage,
  itemPickEntry,
  LOCAL_CHANGE_NOTE,
  projectPath,
  itemPlace,
  deleteItemPrompt,
  deleteModulePrompt,
  mergePrompt,
  displayTitle,
  safeReadJSON,
  readCategoryLabel,
  readFrontmatter,
  publishedKey,
  hasPublishCommands,
  registerPublishFallback,
  unpublishedNotes,
  fileItemTitle,
  itemDisplayName,
  renameRequested,
  extractPosition,
  isCourseEntry,
  courseDepth,
  cliSiblings,
  reorderPosition,
  crossContainerPosition,
  nameSuffix,
  matchBySuffix,
  appendPosition,
  batchPositions,
  sortByVisualOrder,
  validateBatchDrop,
  leavesCourse,
  courseLocation,
  isCourseItemLocation,
  promoteActive,
  seedsDestination,
  getCanvasId,
  moduleCanvasId,
  getModuleCanvasId,
  canvasModuleUrl,
  normaliseCanvasBaseUrl,
  stateEnvMismatch,
  readSyncState,
  readEnvConfig,
  CANVAS_ENV_KEYS,
  canvasInUse,
  isWebUrl,
  DEFAULT_PREVIEW_PORT,
  bareDigits,
  previewPort,
  previewTerminalEntry,
  parseConfigTitle,
  readSiteTitle,
  classifyPreviewResponse,
  directoryReadError,
  newItemTypes,
  validatePoints,
  curatedTocPath,
  terminalNumber,
  pickTerminal,
  shellFlavour,
  shellQuote,
  commandLineFor,
  UnquotableValue,
  cliEntryPoint,
  courseWorkspaceRoot,
  installedEngine,
  isCourseProject,
  missingCliMessage,
  unstartableFolderMessage,
  parseEngineRange,
  parseEngineVersion,
  installedEngineVersion,
  resolveEngine,
  engineCompatibility,
  engineVersionWarning,
  cliChildEnv,
  findNodeOnPath,
  minimumNodeVersion,
  parseNodeVersion,
  resolveCliNode,
  createSerialQueue,
  announceIfSlow,
  createProgressGate,
};
