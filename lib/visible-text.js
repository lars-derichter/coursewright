/**
 * Control characters in a message. An address can hold any of them behind a `%`
 * escape (`%00`, `%0A`, `%1B`), and a terminal swallows one, breaks the line on
 * it or obeys it. They are shown as an author can read them, `\u0000`.
 */

const escaped = (character) =>
  `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`;

/**
 * An address or a path, or a message of one line that quotes one.
 *
 * @param {string} text
 * @returns {string}
 */
function visible(text) {
  return String(text).replace(/\p{Cc}/gu, escaped);
}

/**
 * A message that may have several lines and tabs of its own. What it quotes
 * goes through `visible` first, or a line break in that reads as one of the
 * message.
 *
 * @param {string} text
 * @returns {string}
 */
function visibleLines(text) {
  return text.replace(/(?!\t|\r?\n)\p{Cc}/gu, escaped);
}

/**
 * What an error says. One of the file system quotes the path it failed on, and
 * has a line of its own.
 *
 * @param {Error} err
 * @returns {string}
 */
function messageOf(err) {
  return err.syscall ? visible(err.message) : err.message;
}

module.exports = { messageOf, visible, visibleLines };
