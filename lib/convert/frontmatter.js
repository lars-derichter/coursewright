const { isDeepStrictEqual } = require('util');

const matter = require('gray-matter');
const yaml = require('js-yaml');

const { RefusalError } = require('../errors');

/**
 * The YAML engine every write in this file goes through, and the reason it is
 * spelled out rather than left to gray-matter's own.
 *
 * **The dump moves to the top-level js-yaml; the parse deliberately does not.**
 * gray-matter bundles a js-yaml 3 of its own, and that dumper walks a string by
 * UTF-16 code unit. Each half of an emoji's surrogate pair fails its
 * `isPrintable` test, so a title carrying one is forced into double quotes and
 * written as `title: "\U0001F4D8 ..."` — read back correctly by every parser,
 * and unreadable to the author who opens the file. js-yaml 4 fixed it by
 * switching to `codePointAt`, and no option on js-yaml 3 turns it off.
 *
 * The parse stays gray-matter's, which is YAML **1.1**, because swapping it for
 * 1.2 would change how frontmatter already on disk reads. That is also why
 * `noCompatMode` is left at its default: it is what quotes `Yes`, `Off` and
 * `2024`, and without those quotes the 1.1 parser hands back a boolean or a
 * number instead of the string that went in. `renderFrontmatterKey` below is
 * built on that round-trip holding.
 *
 * `lineWidth: -1` never folds, so a long title stays on one line.
 */
const ENGINES = {
  yaml: {
    parse: matter.engines.yaml.parse,
    stringify: (data) => yaml.dump(data, { lineWidth: -1 }),
  },
};

// Frontmatter is YAML and nothing else, so gray-matter's other engines go.
// Its JavaScript engine is `eval`, and gray-matter reaches for an engine by
// the word after a `---`: with the engine gone, a block that names it cannot
// run even on a path that forgot the guard below. The object is gray-matter's
// own, shared by every call in this process, and this module is the only one
// that loads gray-matter. Docusaurus has a copy of its own, which the site's
// `markdown.parseFrontMatter` hook guards (lib/site/create-config.js).
for (const name of Object.keys(matter.engines)) {
  if (name !== 'yaml') delete matter.engines[name];
}

/**
 * A frontmatter block that cannot be read. A refusal: whoever needed the block
 * cannot go on, and the message is for the author, who has a line to put
 * right. `detail` is the message without the file, and `describe` puts another
 * spelling of the file's path in front of it.
 */
class FrontmatterError extends RefusalError {
  constructor(name, { detail, line = null, filePath, cause }) {
    super('');
    this.name = name;
    this.detail = detail;
    this.line = line;
    this.message = this.describe(filePath);
    if (cause) this.cause = cause;
  }

  /** The message for a file under this name, or for text without one. */
  describe(file) {
    if (this.line === null)
      return file ? `${file}: ${this.detail}` : this.detail;
    return `${file ? `${file}:` : 'line '}${this.line}: ${this.detail}`;
  }
}

/**
 * A frontmatter block that names a language other than YAML: `---js`,
 * `---coffee`, `---json` and any other word after the opening fence.
 */
class FrontmatterLanguageError extends FrontmatterError {
  constructor(language, filePath) {
    super('FrontmatterLanguageError', {
      detail:
        `the frontmatter block opens with "---${language}". Only YAML ` +
        'frontmatter is read, and a block in another language is refused ' +
        'rather than run: change the first line to "---" and write the block ' +
        'as YAML.',
      filePath,
    });
    this.language = language;
  }
}

/**
 * The language a file's frontmatter block names after its opening fence, or
 * `''` for a plain `---` and for a file with no frontmatter.
 *
 * gray-matter runs the block through the engine of that name, and its
 * JavaScript engine is `eval`: a course file that opens with `---js` runs its
 * block as code on whoever reads it, with `validate` or the preview. The
 * language is read with gray-matter's own `matter.language`, so this can never
 * disagree with the parser it guards about what the tag is, and only for a
 * block gray-matter would read (`opensFrontmatterBlock`).
 *
 * @param {string} text - The whole file.
 * @returns {string}
 */
function frontmatterLanguage(text) {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  if (!opensFrontmatterBlock(body)) return '';
  return matter.language(body).name;
}

/**
 * Refuse a frontmatter block with a language tag, before anything parses it.
 * The one guard every reader of course files goes through: the CLI's
 * `parseFrontmatter` below, and the website's `markdown.parseFrontMatter` in
 * lib/site/create-config.js, which Docusaurus would otherwise hand to its own
 * copy of gray-matter with the same engine.
 *
 * @param {string} text - The whole file.
 * @param {string} [filePath] - Named in the error.
 * @throws {FrontmatterLanguageError}
 */
function assertYamlFrontmatter(text, filePath) {
  const language = frontmatterLanguage(text);
  if (language) throw new FrontmatterLanguageError(language, filePath);
}

/** What is wrong with a line `key: value`, in the author's terms, or null. */
function adviceFor(line) {
  const match = /^([\w-]+):[ \t]+(\S.*?)\s*$/.exec(line || '');
  if (!match) return null;
  const [, key, value] = match;
  if (/^["']/.test(value)) {
    const closed = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:\s+#.*)?$/;
    if (closed.test(value)) return null;
    return (
      `The quotes around the value of \`${key}\` do not close, or one stands ` +
      'inside the text: put the whole value in the other kind of quotes.'
    );
  }
  if (!/^[@`%&*!]|:(?:\s|$)/.test(value)) return null;
  return (
    `Put the value of \`${key}\` in quotes: ` +
    `\`${key}: ${JSON.stringify(value)}\`.`
  );
}

/**
 * Where a block goes wrong and what to do about it. YAML notices an unclosed
 * quote at the end of the block only, so the line it names is where the search
 * starts, and a line above it that is wrong by itself is the one to report.
 *
 * @param {string} text - The whole file, whose first line is the first fence.
 * @param {number} noticed - The line the parser gave, counted from 0.
 * @returns {{line: number, advice: string}} The line counted from 1.
 */
function locateMistake(text, noticed) {
  const lines = text.split(/\r?\n/);
  const end = lines.findIndex((line, i) => i > 0 && /^---\s*$/.test(line));
  const last = Math.min(noticed, lines.length - 1);
  const merge = lines.findIndex(
    (line, i) => i > 0 && i <= last && /^(?:<{7}|={7}|>{7})/.test(line),
  );
  if (merge > 0) {
    return {
      line: merge + 1,
      advice: 'It holds the marks of a merge that was not finished.',
    };
  }
  for (let i = last; i > 0; i -= 1) {
    const advice = adviceFor(lines[i]);
    if (advice) return { line: i + 1, advice };
  }
  return {
    line: last + 1,
    advice:
      end === -1
        ? 'The block has no closing `---` line.'
        : 'Correct the block between the two `---` lines.',
  };
}

/** A frontmatter block that is not valid YAML, or holds no `key: value`. */
class FrontmatterYamlError extends FrontmatterError {
  constructor(text, filePath, cause) {
    let detail =
      'the frontmatter holds no `key: value` line. Write a space after the ' +
      'colon (`title: Loops`).';
    let line = 2;
    if (cause) {
      const [message] = String(cause.message).split('\n');
      const reason = cause.reason || message;
      const mistake = locateMistake(text, cause.mark?.line ?? 0);
      ({ line } = mistake);
      detail = `the frontmatter is not valid YAML (${reason}). ${mistake.advice}`;
    }
    super('FrontmatterYamlError', { detail, line, filePath, cause });
  }
}

/**
 * The refusal for a command that needs what the frontmatter of these files
 * says: their type, their title, whether they are published.
 *
 * @param {Array<{file: string, error: FrontmatterError}>} unreadable
 * @returns {RefusalError}
 */
function unreadableRefusal(unreadable) {
  const lines = unreadable.map(({ file, error }) =>
    error.describe(`course/${file}`),
  );
  if (lines.length === 1) return new RefusalError(lines[0]);
  return new RefusalError(
    `${lines.length} files have frontmatter that cannot be read:\n` +
      lines.map((line) => `  - ${line}`).join('\n'),
  );
}

/**
 * Parse YAML frontmatter from a file content string. The one reader of
 * frontmatter in the code base: nothing else requires gray-matter
 * (test/source-hygiene.test.js holds that).
 *
 * @param {string} fileContent - Raw file content with optional YAML frontmatter.
 * @param {string} [filePath] - The file, named when the block is refused.
 * @returns {{ data: object, content: string }} Parsed frontmatter data and body content.
 * @throws {FrontmatterLanguageError} For a block with a language tag, which
 *   is never handed to gray-matter.
 * @throws {FrontmatterYamlError} For a block that is not valid YAML, and for
 *   one that is a text or a list: `title:Loops` is one text to YAML, and read
 *   as a block without a title it would be a page that lost its own.
 */
function parseFrontmatter(fileContent, filePath) {
  assertYamlFrontmatter(fileContent, filePath);
  // With options, if only empty ones: without any, gray-matter keeps every text
  // it was handed, the one it could not parse included, and answers the second
  // call for that text with no data and no error.
  let result;
  try {
    result = matter(fileContent, {});
  } catch (err) {
    throw new FrontmatterYamlError(fileContent, filePath, err);
  }
  const { data, content } = result;
  if (data && (typeof data !== 'object' || Array.isArray(data))) {
    throw new FrontmatterYamlError(fileContent, filePath);
  }
  return { data, content };
}

/**
 * Serialize frontmatter data and body content back into a full file string.
 * @param {object} data - Frontmatter key-value pairs.
 * @param {string} content - Markdown body content.
 * @returns {string} Full file string with YAML frontmatter block.
 */
function serializeFrontmatter(data, content) {
  // gray-matter.stringify adds frontmatter fences and joins with content.
  // The body goes in as a file object, never as a string: handed a string,
  // gray-matter parses it for frontmatter first, so a body that itself opens
  // with a `---` block had that block read, merged into `data` and dropped
  // from the page, and run when it named a language (`---js`).
  return matter.stringify({ content, data: {} }, data, { engines: ENGINES });
}

/**
 * Serialise one key the way `serializeFrontmatter` would, without its fences.
 *
 * The point is the escaping. A value holding a colon, a `#`, a quote, padding,
 * or one of YAML 1.1's spellings of true (`Yes`, `On`) has to come back out of
 * `parseFrontmatter` as the string that went in, and the writer that already
 * gets that right is the one this file uses everywhere else. So the key is
 * rendered as a whole one-key document and the two `---` lines are dropped
 * again. A value with a newline in it renders as a block scalar, which is
 * several lines rather than one — hence a string of lines rather than a line.
 *
 * @returns {string} The key's YAML lines, with no trailing newline.
 */
function renderFrontmatterKey(key, value) {
  const lines = serializeFrontmatter({ [key]: value }, '').split('\n');
  // Everything between the two fences. Found by searching rather than counted
  // from the end, because `matter.stringify` pads a document with no body: the
  // last line is not reliably the closing fence. A rendered value never *is* a
  // fence — a block scalar's continuation lines are indented — so the first
  // `---` after the opening one is the closing one.
  return lines.slice(1, lines.indexOf('---', 1)).join('\n');
}

/**
 * The offset a key can be spliced in at, and the newline the file is written
 * with — or null when there is no frontmatter block to splice into.
 *
 * An opening `---` with no closing one is deliberately not a block. gray-matter
 * reads such a file as YAML all the way to the end, so a key put in "after the
 * opening fence" would land in the middle of the author's prose.
 */
function locateFrontmatterBlock(text) {
  const bom = text.startsWith('\uFEFF') ? 1 : 0;
  const open = /^---[^\S\r\n]*(\r?\n)/.exec(text.slice(bom));
  if (!open) return null;
  const offset = bom + open[0].length;
  if (!/^---[^\S\r\n]*(\r?\n|$)/m.test(text.slice(offset))) return null;
  return { offset, newline: open[1] };
}

/**
 * Whether gray-matter will read the top of this file as frontmatter.
 *
 * The question only matters once `locateFrontmatterBlock` has said no: a file
 * gray-matter reads frontmatter out of, but whose fences cannot be found, has
 * to be left alone. Adding a block above one would demote the author's keys
 * into the body, which is the corruption the refusal exists to prevent.
 *
 * **Asked of the text rather than of gray-matter, and that is the point.** The
 * obvious version — call `matter(text)` and look at `.matter` — is wrong in
 * production and right in a unit test, which is the worst way to be wrong.
 * `matter()` caches by input string and returns `Object.assign({}, cached)` on
 * a hit, and `.matter` is a *non-enumerable* own property, so the copy does not
 * carry it (`orig` is non-enumerable too and is restored by hand on the next
 * line; `matter` is not). Every caller here arrives on a second call for the
 * same string, because `writeTitleIfAbsent` parses the file before it inserts
 * into it — so `.matter` was always `undefined`, the refusal never fired, and a
 * unit test calling this on a fresh string watched it fire every time.
 *
 * The rule is mirrored from `parseMatter` in `gray-matter/index.js` instead,
 * where it is two lines and has not moved: the delimiter is `---` at the start
 * of the BOM-stripped text, and a fourth `-` after it makes the line a
 * thematic break rather than a delimiter. gray-matter's third condition \u2014 the
 * empty string is never frontmatter \u2014 needs no line of its own here, because
 * the empty string does not start with `---` either.
 */
function opensFrontmatterBlock(text) {
  const body = text.startsWith('\uFEFF') ? text.slice(1) : text;
  return body.startsWith('---') && body.charAt(3) !== '-';
}

/**
 * Add one key to a file's frontmatter, leaving every other byte where it was.
 *
 * `serializeFrontmatter` cannot do this, and the difference is not cosmetic. It
 * hands the *parsed* object to `matter.stringify`, so what comes back is YAML's
 * rendering of that object rather than the author's block: a `# comment` is
 * gone, `canvas_type:   assignment` loses its spacing, and
 * `tags: [ intro , welcome ]` becomes a two-line list. Those are the author's
 * bytes, and a write whose whole job is to add a line has no business touching
 * them.
 *
 * So the key is spliced in as text, immediately after the opening `---` — the
 * front of the block, because the key this exists to add is the one an author
 * reads first — and everything else in the file is treated as an opaque string.
 * Nothing is reformatted, which is also what keeps the result honest against
 * `prettier --check`: `.prettierrc.json` sets `embeddedLanguageFormatting:
 * "off"`, so Prettier does not touch frontmatter at all, and a file that was
 * clean before this stays clean while a file that was not stays exactly as
 * unclean as its author left it.
 *
 * A file with no frontmatter gets a block, followed by the blank line
 * Prettier's markdown printer puts there. An empty file gets the block alone,
 * because there a trailing blank line is the one thing Prettier would strip.
 *
 * @param {string} text - The whole file.
 * @param {string} key - The key to add. The caller has already established that
 *   the file does not declare it.
 * @param {*} value - Its value, escaped by `renderFrontmatterKey`.
 * @returns {string|null} The new file text, or null when the frontmatter is
 *   shaped in a way no key can be placed in safely — an unterminated block, or
 *   one of gray-matter's non-YAML languages (`---js`). Guessing at either would
 *   rewrite the file into something its author did not write.
 */
function insertFrontmatterKey(text, key, value) {
  const rendered = renderFrontmatterKey(key, value);
  const block = locateFrontmatterBlock(text);

  if (block) {
    // Rendered with `\n`, written with whatever the file already uses: one
    // added line is no reason to give a file two kinds of line ending.
    const lines = rendered.split('\n').join(block.newline);
    return (
      text.slice(0, block.offset) +
      lines +
      block.newline +
      text.slice(block.offset)
    );
  }

  // No fences this can find. Either there is no frontmatter, in which case a
  // block is the right thing to add, or gray-matter can see one that this
  // cannot — and then the honest answer is to add nothing.
  if (opensFrontmatterBlock(text)) return null;

  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = rendered.split('\n').join(newline);
  const fenced = `---${newline}${lines}${newline}---${newline}`;
  if (text === '') return fenced;
  return `${fenced}${text.startsWith(newline) ? '' : newline}${text}`;
}

/**
 * Replace the value of one key already in a file's frontmatter, leaving every
 * other byte where it was.
 *
 * `insertFrontmatterKey`'s counterpart, for the same reason: re-serialising the
 * parsed object would drop the author's comments and respace their block, on a
 * write whose whole job is one value. The new value is rendered by
 * `renderFrontmatterKey`, so it is escaped exactly as `serializeFrontmatter`
 * would escape it, and spliced over the old line.
 *
 * Only a key written on one line of its own is replaced. A key whose value runs
 * on to further lines (a block scalar, a nested list), a key written twice, or
 * a block this cannot find the fences of all return null, and the caller
 * decides what to do instead: guessing at the extent of a multi-line value is
 * how a splice eats the key below it. A `# comment` at the end of the replaced
 * line goes with the old value, since it was most likely about that value.
 *
 * @param {string} text - The whole file.
 * @param {string} key - A key the frontmatter already declares.
 * @param {*} value - Its new value.
 * @returns {string|null} The new file text, or null when the key is not there
 *   as a single line.
 */
function replaceFrontmatterKey(text, key, value) {
  const block = locateFrontmatterBlock(text);
  if (!block) return null;
  const rest = text.slice(block.offset);
  const close = /^---[^\S\r\n]*(\r?\n|$)/m.exec(rest);
  const yaml = rest.slice(0, close.index);

  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}[^\\S\\r\\n]*:([^\\r\\n]*)`, 'gm');
  const hits = [...yaml.matchAll(pattern)];
  if (hits.length !== 1) return null;
  const hit = hits[0];
  const after = hit[1].trim();
  if (after === '' || /^[|>]/.test(after)) return null;
  const tail = yaml.slice(hit.index + hit[0].length);
  if (/^\r?\n[ \t]/.test(tail)) return null;

  const rendered = renderFrontmatterKey(key, value)
    .split('\n')
    .join(block.newline);
  const start = block.offset + hit.index;
  return text.slice(0, start) + rendered + text.slice(start + hit[0].length);
}

/**
 * Set one key of a file's frontmatter to a value that fits on one line, leaving
 * every other byte where it was: the key's own line is replaced, or a line is
 * added at the end of the block, or a block at the top of a file without one.
 *
 * The result is parsed again before it is handed back, and has to hold the
 * keys the file had and this one. That is what a splice into a block written
 * some other way (`{ title: Intro }` on one line, a key twice) fails on.
 *
 * @param {string} text - The whole file.
 * @param {string} key
 * @param {boolean|number|string} value
 * @returns {string|null} The new file text, or null when the key cannot be set
 *   without rewriting more than its line, or the frontmatter does not parse.
 */
function setFrontmatterKey(text, key, value) {
  let before;
  try {
    before = parseFrontmatter(text);
  } catch {
    return null;
  }
  const { data } = before;
  if (Object.hasOwn(data, key) && data[key] === value) return text;

  const block = locateFrontmatterBlock(text);
  let result;
  if (!block) {
    result = insertFrontmatterKey(text, key, value);
  } else {
    const rest = text.slice(block.offset);
    const close = block.offset + /^---[^\S\r\n]*(\r?\n|$)/m.exec(rest).index;
    const line = renderFrontmatterKey(key, value);
    if (Object.hasOwn(data, key)) {
      const own = new RegExp(`^${key}[^\\S\\r\\n]*:[^\\r\\n]*`, 'm');
      const head = text.slice(0, close);
      const at = head.slice(block.offset).search(own);
      if (at === -1) return null;
      const start = block.offset + at;
      result =
        head.slice(0, start) +
        head.slice(start).replace(own, () => line) +
        text.slice(close);
    } else {
      result = text.slice(0, close) + line + block.newline + text.slice(close);
    }
  }
  if (result === null) return null;

  try {
    const after = parseFrontmatter(result);
    const kept = !block || after.content === before.content;
    return kept && isDeepStrictEqual(after.data, { ...data, [key]: value })
      ? result
      : null;
  } catch {
    return null;
  }
}

/**
 * A file's text without one key of its frontmatter, for comparing two versions
 * by everything else: what `setFrontmatterKey` adds is taken out again, with
 * the block when the key was all there was in it. A file without the key on a
 * line of its own comes back as it is.
 *
 * @param {string} text - The whole file.
 * @param {string} key
 * @returns {string}
 */
function dropFrontmatterKey(text, key) {
  const block = locateFrontmatterBlock(text);
  if (!block) return text;
  const rest = text.slice(block.offset);
  const close = /^---[^\S\r\n]*(\r?\n|$)/m.exec(rest);
  const yaml = rest.slice(0, close.index);
  const own = new RegExp(`^${key}[^\\S\\r\\n]*:[^\\r\\n]*\\r?\\n`, 'm');
  const without = yaml.replace(own, '');
  if (without === yaml) return text;
  if (without !== '') {
    return text.slice(0, block.offset) + without + rest.slice(close.index);
  }
  const body = rest.slice(close.index + close[0].length);
  return body.replace(/^\r?\n/, '');
}

module.exports = {
  FrontmatterError,
  FrontmatterLanguageError,
  assertYamlFrontmatter,
  dropFrontmatterKey,
  frontmatterLanguage,
  insertFrontmatterKey,
  replaceFrontmatterKey,
  parseFrontmatter,
  serializeFrontmatter,
  setFrontmatterKey,
  unreadableRefusal,
};
