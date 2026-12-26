const { Lexer } = require('marked');

/**
 * A markdown body as marked reads it, or no tokens for one it cannot lex.
 *
 * Nothing is kept here: lexing is most of what a page costs `validate`, so
 * whoever asks a page several questions gets its tokens once and hands them on.
 * They are read and never changed.
 *
 * `Lexer.lex` is the static form, which builds a fresh lexer with default
 * options rather than picking up whatever extensions another module registered
 * on a shared one.
 *
 * @param {string} body - Markdown with the frontmatter already stripped.
 * @returns {Array<object>}
 */
function markdownTokens(body) {
  try {
    return Lexer.lex(body);
  } catch {
    return [];
  }
}

module.exports = { markdownTokens };
