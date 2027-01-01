const { Marked, Tokenizer } = require('marked');

const { unescapeDestination } = require('./link-target');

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
 *
 * Text with a line of `---` or `===` under it is a heading, and a note is not:
 * on the website `---` ends the note and is a rule, and `===` is more of the
 * note. Marked reads both so once the lines are no heading to it.
 */
const footnoteTokenizer = {
  def(src) {
    // `false` leaves it to marked, `undefined` says there is none here.
    return FOOTNOTE.test(src) ? undefined : false;
  },
  lheading(src) {
    if (!FOOTNOTE.test(src)) return false;
    const heading = this.rules.block.lheading.exec(src);
    if (!heading) return undefined;
    // The lines marked had for the heading are the note. A line of `=` is
    // one more of them, and a line of `-` is left for the rule it is.
    const [all, lines, underline] = heading;
    const isRule = underline.startsWith('-');
    const raw = isRule ? `${lines}\n` : all.replace(/\n+$/, '\n');
    const text = raw.trimEnd();
    return { type: 'paragraph', raw, text, tokens: this.lexer.inline(text) };
  },
};

/**
 * The definition of a link, with its address read as that of an inline link is
 * (`link-target.js`): `[r]: a&amp;b.md` is the file `a&b.md`, as on the
 * website. Marked takes out the backslashes alone. It hands a link its address
 * from here, so each link behind the definition has this one too.
 */
const definitionTokenizer = {
  def(src) {
    if (FOOTNOTE.test(src)) return undefined;
    const token = Tokenizer.prototype.def.call(this, src);
    if (!token) return undefined;
    const [, , written = ''] = this.rules.block.def.exec(src);
    const address = written.replace(/^<(.*)>$/s, '$1');
    return { ...token, href: unescapeDestination(address) };
  },
};

const marked = new Marked({
  tokenizer: { ...footnoteTokenizer, ...definitionTokenizer },
});

/**
 * A markdown body as marked reads it, or no tokens for one it cannot lex.
 *
 * Nothing is kept here: lexing is most of what a page costs `validate`, so
 * whoever asks a page several questions gets its tokens once and hands them on.
 * They are read and never changed.
 *
 * By an instance of its own, so with marked's default options and the two
 * changes above, and none of the extensions another module registers on its own.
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
