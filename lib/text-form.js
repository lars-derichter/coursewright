/**
 * The form a text file is saved in, apart from what it says: a UTF-8 byte order
 * mark in front, and the line ending. An editor or a Windows tool chooses them,
 * and neither changes what the engine reads.
 *
 * One rule for a write. A command that changes a file the author writes as well
 * (a page, a `_category_.json`, `course.config.yml`) keeps the form the file
 * has. A file the engine writes whole (a pulled page, `.canvas-sync.json`, the
 * two records of what was installed) gets LF and no mark, and so does a new
 * one, but for the second half of a split, which has the line endings of the
 * first.
 */

const MARK = '\uFEFF';

/** A text without the byte order mark in front of it. */
function withoutMark(text) {
  return text.startsWith(MARK) ? text.slice(1) : text;
}

/** The line ending a text uses: CRLF when its first line ends in one. */
function eolOf(text) {
  return /^[^\n]*\r\n/.test(text) ? '\r\n' : '\n';
}

/** `text` in the form of `previous`: its mark or none, and its line ending. */
function inFormOf(previous, text) {
  const body = withoutMark(text).replace(/\r?\n/g, eolOf(previous));
  return previous.startsWith(MARK) ? MARK + body : body;
}

/**
 * Parse a JSON file's text. `JSON.parse` refuses the mark, and nothing else in
 * the engine parses a file of the project without this.
 *
 * @throws {SyntaxError}
 */
function parseJson(text) {
  return JSON.parse(withoutMark(text));
}

module.exports = { eolOf, inFormOf, parseJson, withoutMark };
