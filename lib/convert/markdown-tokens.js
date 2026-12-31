const { Marked } = require('marked');

/**
 * The label of a footnote and its colon, `[^1]:`, as the website's parser has
 * it: `^` and at least one character, none of them a space or a bracket without
 * a backslash. `[^my note]: plan.pdf`, with a space in it, is no footnote but
 * the definition of a link, there as here.
 *
 * The one place that says so, for whoever reads the definitions of a page:
 * the parser below and the one a push has (`footnoteTokenizer`), a rename
 * (`relink.js`) and `validate`. The exports read a page by its blocks and have
 * a pattern of their own (`NOTE` in lib/export/mask.js).
 */
const FOOTNOTE_LABEL = String.raw`\[\^(?:[^\s[\]\\]|\\(?:[[\]\\]|(?![[\]\\])))+\]:`;

const FOOTNOTE = new RegExp(`^ {0,3}${FOOTNOTE_LABEL}`);

/**
 * For `marked.use`. Marked knows no footnotes, and `[^1]: Note.` is the
 * definition of a link with the label `^1` to it: the marker became a link to
 * `Note.`, and the note was gone from the page. A note of more words is no
 * definition, so it is text, and with this every note is.
 */
const footnoteTokenizer = {
  def(src) {
    // `false` leaves it to marked, `undefined` says there is none here.
    return FOOTNOTE.test(src) ? undefined : false;
  },
};

const marked = new Marked({ tokenizer: footnoteTokenizer });

/**
 * A markdown body as marked reads it, or no tokens for one it cannot lex.
 *
 * Nothing is kept here: lexing is most of what a page costs `validate`, so
 * whoever asks a page several questions gets its tokens once and hands them on.
 * They are read and never changed.
 *
 * By an instance of its own, so with marked's default options and the one change
 * above, and none of the extensions another module registers on its own.
 *
 * @param {string} body - Markdown with the frontmatter already stripped.
 * @returns {Array<object>}
 */
function markdownTokens(body) {
  try {
    return marked.lexer(body);
  } catch {
    return [];
  }
}

module.exports = { FOOTNOTE_LABEL, footnoteTokenizer, markdownTokens };
