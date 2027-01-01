const { decodeSourceEntities } = require('./entities');

/**
 * The address of a link or an image written inline, `[text](address "title")`,
 * read once for everything that reads one: `validate`, `check-links`, a push
 * and the exports.
 */

/** ASCII punctuation, the characters a backslash may escape in markdown. */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

/**
 * A destination without its backslash escapes and its entities, as the address
 * it is. A backslash makes text of the entity behind it.
 */
const unescapeDestination = (written) =>
  written.replace(/\\(.)|&#?\w+;/g, (m, ch) => {
    if (ch === undefined) return decodeSourceEntities(m);
    return ESCAPABLE.test(ch) ? ch : m;
  });

/** How deep the parentheses of a bare destination may nest. */
const MOST_PARENTHESES = 32;

/**
 * Parse what follows the text of an inline link or image, from its `(`, the
 * CommonMark way: optional whitespace, a destination, an optional title and
 * `)`. The destination is either wrapped in angle brackets, where it may hold
 * spaces, or bare, where it ends at whitespace and may hold balanced
 * parentheses, 32 deep at most. The title is `"…"`, `'…'` or `(…)`. Backslash escapes are
 * honoured in both and removed from them, and an entity is the character it
 * stands for (`decodeSourceEntities`), unless a backslash makes it text.
 *
 * @param {string} md
 * @param {number} open - Index of the `(`.
 * @returns {{end: number, dest: string, from: number, to: number, title:
 *   string|null}|null} `end` is the index after the closing `)`, and `from` and
 *   `to` are the ends of the destination as written, its angle brackets
 *   included; null when this is no such thing.
 */
function parseTarget(md, open) {
  if (md[open] !== '(') return null;
  let i = open + 1;

  const skipSpace = () => {
    while (i < md.length && /[ \t\n]/.test(md[i])) i += 1;
  };

  skipSpace();
  const from = i;
  let dest;
  if (md[i] === '<') {
    i += 1;
    const destStart = i;
    while (i < md.length && md[i] !== '>') {
      if (md[i] === '\n' || md[i] === '<') return null;
      if (md[i] === '\\') i += 1;
      i += 1;
    }
    if (i >= md.length) return null;
    dest = unescapeDestination(md.slice(destStart, i));
    i += 1;
  } else {
    const destStart = i;
    let parens = 0;
    while (i < md.length) {
      const c = md[i];
      if (c === '\\' && i + 1 < md.length) {
        i += 2;
        continue;
      }
      if (/\s/.test(c)) break;
      if (c === '(') {
        // No deeper, as the website's parser has it: a run of them is text.
        if (parens === MOST_PARENTHESES) return null;
        parens += 1;
      }
      if (c === ')') {
        if (parens === 0) break;
        parens -= 1;
      }
      i += 1;
    }
    if (parens !== 0) return null;
    dest = unescapeDestination(md.slice(destStart, i));
  }

  const to = i;
  skipSpace();
  let title = null;
  const close = { '"': '"', "'": "'", '(': ')' }[md[i]];
  if (close && i > to) {
    i += 1;
    // A title that never ends is none, which is not found out a letter at a
    // time for each of many.
    if (md.indexOf(close, i) === -1) return null;
    const titleStart = i;
    while (i < md.length && md[i] !== close) {
      if (md[i] === '\\') i += 1;
      i += 1;
    }
    if (i >= md.length) return null;
    title = unescapeDestination(md.slice(titleStart, i));
    i += 1;
    skipSpace();
  }
  if (md[i] !== ')') return null;
  return { end: i + 1, dest, from, to, title };
}

/** A backslash escape: only a punctuation mark of ASCII can have one. */
const ESCAPE = /\\([!-/:-@[-`{-~])/g;

/**
 * The destination of a markdown link or image, from the text between its
 * parentheses: an angle-bracketed destination ends at its `>` and keeps its
 * spaces (`<my file.pdf> "Title"` is `my file.pdf`, as marked reads it), a
 * bare one ends at the first whitespace, where a title would start. A
 * backslash before a punctuation mark is an escape and goes, as the website's
 * parser and marked both have it: `my\_file.pdf` is `my_file.pdf`, and
 * `..\..\plan.pdf` is `....\plan.pdf`. The fragment stays attached; nothing else is
 * decoded.
 *
 * Splitting on whitespace first, as every caller used to, turned
 * `<my file.pdf>` into `<my` and reported a file that was never named.
 *
 * @param {string} raw
 * @returns {string}
 */
function linkDestination(raw) {
  const t = String(raw).trim();
  const unescaped = (text) => text.trim().replace(ESCAPE, '$1');
  if (t.startsWith('<')) {
    const close = t.indexOf('>');
    if (close !== -1) return unescaped(t.slice(1, close));
  }
  const ws = t.search(/\s/);
  return unescaped(ws === -1 ? t : t.slice(0, ws));
}

/**
 * The address of the link or image whose `(` stands at `open`, as the
 * website's parser reads it (`parseTarget`): parentheses in it balance,
 * `a(1).png`, angle brackets hold it whole, and an entity is the character it
 * stands for. Where that parser sees no link (`[a](b c)`), the reading is the
 * one every caller had before, up to the first `)`: what they said of such a
 * page stays as it was.
 *
 * @param {string} text
 * @param {number} open - Index of the `(`.
 * @returns {{dest: string, end: number, from?: number, to?: number}|null}
 *   `end` is the index after the `)`, and `from` and `to` are those of
 *   `parseTarget`, for a link alone. Null for `()` and where no `)` follows.
 */
function destinationAt(text, open) {
  if (text[open] !== '(' || text[open + 1] === ')') return null;
  const target = parseTarget(text, open);
  if (target) return target;
  const close = text.indexOf(')', open + 1);
  if (close === -1) return null;
  return { dest: linkDestination(text.slice(open + 1, close)), end: close + 1 };
}

/**
 * Every `[text](address)` and `![alt](address)` of a text, as the website's
 * parser finds them: the text may hold brackets of its own, `[see [1] here](…)`,
 * and an image, whose address comes first, but no other link; a bracket behind a
 * backslash is a letter, and `\![x](y)` is a link. One pass: asking a pattern
 * for it went from every `[` to the next `]`, which a page of brackets nothing
 * closes made a matter of minutes. An empty line ends a paragraph, so a link
 * neither holds one nor has one in its address.
 *
 * @param {string} text - With its code blanked out (`maskCodeRegions`).
 * @param {string} [written] - The same as it is typed, where a line that holds
 *   code and nothing else is no empty one.
 * @yields {{image: boolean, dest: string, start: number, open: number, end:
 *   number, from?: number, to?: number}} `start` is the index of the `[`,
 *   `open` that of the `(`, and the rest is that of `destinationAt`.
 */
function* inlineAddresses(text, written = text) {
  /** The brackets that are open, each with whether a `!` of its own is there. */
  const open = [];
  /** How many of them have a link behind them, and so can begin none. */
  let around = 0;
  /** The index after the last `!` that can make an image of a bracket. */
  let bang = -1;
  // An empty line in a quote has the marker of the quote.
  const EMPTY = /\n(?=[ \t\r>]*(?:\n|$))/g;
  const nextEmpty = () => EMPTY.exec(written)?.index ?? Infinity;
  let empty = nextEmpty();
  // No address ends behind the last `)`, so none is looked for there.
  const last = text.lastIndexOf(')');
  for (let i = 0; i < last; i += 1) {
    const c = text[i];
    if (i >= empty) {
      open.length = 0;
      around = 0;
      while (empty <= i) empty = nextEmpty();
    }
    if (c === '\\') i += 1;
    else if (c === '!') bang = i + 1;
    else if (c === '[') open.push({ start: i, image: bang === i });
    else if (c === ']' && open.length > 0) {
      const { start, image } = open.pop();
      const isInert = !image && open.length < around;
      around = Math.min(around, open.length);
      const found = isInert ? null : destinationAt(text, i + 1);
      if (!found || found.end > empty) continue;
      if (!image) around = open.length;
      const { dest, end, from, to } = found;
      yield { image, dest, start, open: i + 1, end, from, to };
      i = end - 1;
    }
  }
}

module.exports = {
  destinationAt,
  inlineAddresses,
  linkDestination,
  parseTarget,
  unescapeDestination,
};
