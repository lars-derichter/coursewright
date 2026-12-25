/**
 * The form a text file is saved in, apart from what it says: the line ending an
 * editor or a Windows checkout gave it. A command that rewrites a file keeps
 * the form it had.
 */

/** The line ending a text uses: CRLF when its first line ends in one. */
function eolOf(text) {
  return /^[^\n]*\r\n/.test(text) ? '\r\n' : '\n';
}

module.exports = { eolOf };
