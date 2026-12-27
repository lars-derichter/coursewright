const { decodeSourceEntities } = require('./entities');

/**
 * The address of a link or an image written inline, `[text](address "title")`,
 * read once for everything that reads one: `validate`, `check-links`, a push
 * and the exports.
 */

/** ASCII punctuation, the characters a backslash may escape in markdown. */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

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
 * @returns {{end: number, dest: string, title: string|null}|null} `end` is the
 *   index after the closing `)`; null when this is no such thing.
 */
function parseTarget(md, open) {
  if (md[open] !== '(') return null;
  let i = open + 1;

  const skipSpace = () => {
    while (i < md.length && /[ \t\n]/.test(md[i])) i += 1;
  };
  const unescape = (text) =>
    text.replace(/\\(.)|&#?\w+;/g, (m, ch) => {
      if (ch === undefined) return decodeSourceEntities(m);
      return ESCAPABLE.test(ch) ? ch : m;
    });

  skipSpace();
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
    dest = unescape(md.slice(destStart, i));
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
    dest = unescape(md.slice(destStart, i));
  }

  const beforeTitle = i;
  skipSpace();
  let title = null;
  const close = { '"': '"', "'": "'", '(': ')' }[md[i]];
  if (close && i > beforeTitle) {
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
    title = unescape(md.slice(titleStart, i));
    i += 1;
    skipSpace();
  }
  if (md[i] !== ')') return null;
  return { end: i + 1, dest, title };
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
 * @returns {{dest: string, end: number}|null} `end` is the index after the
 *   `)`. Null for `()` and where no `)` follows.
 */
function destinationAt(text, open) {
  if (text[open] !== '(' || text[open + 1] === ')') return null;
  const target = parseTarget(text, open);
  if (target) return { dest: target.dest, end: target.end };
  const close = text.indexOf(')', open + 1);
  if (close === -1) return null;
  return { dest: linkDestination(text.slice(open + 1, close)), end: close + 1 };
}

/**
 * Every `[text](address)` and `![alt](address)` of a text, where the text is
 * whatever stands between a `[` and the first `]` behind it. One pass: asking a
 * pattern for it went from every `[` to the next `]`, which a page of brackets
 * nothing closes made a matter of minutes.
 *
 * @param {string} text
 * @yields {{image: boolean, dest: string, start: number, end: number}}
 */
function* inlineAddresses(text) {
  let first = -1;
  let from = 0;
  // No address ends behind the last `)`, so none is looked for there.
  const last = text.lastIndexOf(')');
  for (let i = 0; i < last; i += 1) {
    const c = text[i];
    if (c === '[') {
      if (first === -1) first = i;
    } else if (c === ']') {
      const found = first !== -1 ? destinationAt(text, i + 1) : null;
      if (found) {
        const image = first > from && text[first - 1] === '!';
        yield { image, dest: found.dest, start: first, end: found.end };
        from = found.end;
        i = found.end - 1;
      }
      first = -1;
    }
  }
}

module.exports = {
  destinationAt,
  inlineAddresses,
  linkDestination,
  parseTarget,
};
