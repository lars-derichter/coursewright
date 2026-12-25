const { decodeSourceEntities } = require('../convert/entities');
const { maskLiteral } = require('./mask');

/** ASCII punctuation, the characters a backslash may escape in markdown. */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

/**
 * Parse what follows the text of an inline link or image, from its `(`, the
 * CommonMark way: optional whitespace, a destination, an optional title and
 * `)`. The destination is either wrapped in angle brackets, where it may hold
 * spaces, or bare, where it ends at whitespace and may hold balanced
 * parentheses. The title is `"…"`, `'…'` or `(…)`. Backslash escapes are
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
      if (c === '(') parens += 1;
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

/** The markers of the quotes a line is in. */
const QUOTE = /^(?: {0,3}>[ \t]?)*/;

/** A link reference definition on one line: label, then destination and title. */
const DEFINITION =
  /^ {0,3}\[((?:[^[\]\\\n]|\\.)+)\]:[ \t]*((<(?:[^<>\\\n]|\\.)*>|[^\s<]\S*)(?:[ \t]+(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\((?:[^()\\\n]|\\.)*\)))?)[ \t]*$/;

/** A line that is the title of the definition on the line before it. */
const TITLE =
  /^[ \t]*("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\((?:[^()\\\n]|\\.)*\))[ \t]*$/;

/** What a page with a definition in it has on some line, and more than that. */
const MAY_DEFINE = /^[ \t>]*\[[^\]\n]/m;

/** A heading or the fence of a code block, after which a paragraph starts anew. */
const NO_PARAGRAPH = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,})/;

/**
 * A label as markdown compares it: case and the width of its spaces aside, and
 * without the marker of a quote whose line it runs over.
 */
const normaliseLabel = (label) =>
  label
    .replace(/\n[ \t]*(?:>[ \t]*)+/g, '\n')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();

/** Whether the parentheses of a bare link destination are in balance. */
function hasBalancedParentheses(destination) {
  let depth = 0;
  for (const c of destination.replace(/\\./g, '')) {
    if (c === '(') depth += 1;
    if (c === ')') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Take the link reference definitions out of a page.
 *
 * Read are those on one line, in a quote or not, with the title on that line or
 * on the next. One whose address is on a line of its own stays in the text.
 *
 * @param {string} md
 * @returns {{body: string, definitions: Map<string, string>}} The page without
 *   them, and for each label the destination and title as written.
 */
function takeDefinitions(md) {
  const definitions = new Map();
  if (!MAY_DEFINE.test(md)) return { body: md, definitions };
  const lines = md.split('\n');
  const masked = maskLiteral(md).split('\n');
  const kept = [];
  // A definition cannot interrupt a paragraph: it opens a block, or follows
  // another definition.
  let opensBlock = true;
  let gap = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const quote = QUOTE.exec(line)[0];
    const text = line.slice(quote.length);
    // A line of a code fence or of a block of HTML is blank in the masked view.
    const isCode =
      text.trim() !== '' && masked[i].slice(quote.length).trim() === '';
    const found = opensBlock && !isCode && DEFINITION.exec(text);
    if (
      found &&
      found[1].trim() !== '' &&
      !found[1].startsWith('^') &&
      (found[3].startsWith('<') || hasBalancedParentheses(found[3]))
    ) {
      const label = normaliseLabel(found[1]);
      // A title may stand on the next line, where it would print as a
      // paragraph of its own once the definition above it is gone.
      const next = lines[i + 1];
      const title =
        found[2] === found[3] &&
        next !== undefined &&
        next.startsWith(quote) &&
        TITLE.exec(next.slice(quote.length));
      if (title) i += 1;
      // The first of two counts.
      if (!definitions.has(label)) {
        definitions.set(label, title ? `${found[3]} ${title[1]}` : found[2]);
      }
      if (quote.trim() !== '') kept.push(quote.trimEnd());
      else gap = true;
      continue;
    }
    // Definitions leave no gap where they stood.
    const last = kept.at(-1);
    const doubled = last === undefined || last.trim() === '';
    if (gap && text.trim() === '' && quote === '' && doubled) continue;
    gap = false;
    kept.push(line);
    opensBlock = text.trim() === '' || NO_PARAGRAPH.test(text);
  }
  return { body: kept.join('\n'), definitions };
}

/** Index of the `]` that closes the `[` at `open`, or -1. */
function closingBracket(masked, open, end) {
  let depth = 0;
  for (let i = open; i < end; i += 1) {
    const c = masked[i];
    if (c === '\\') i += 1;
    else if (c === '[') depth += 1;
    else if (c === ']') {
      depth -= 1;
      if (depth === 0) return i;
    } else if (c === '\n' && /^[ \t]*(?:\n|$)/.test(masked.slice(i + 1, end))) {
      return -1;
    }
  }
  return -1;
}

/** The second pair of brackets of a reference, which holds no other pair. */
const LABEL = /\[((?:[^[\]\\]|\\.)*)\]/y;

/**
 * Write every reference-style link and image of a page inline: with
 * `[p]: other.md "Title"` in the page, `[text][p]`, `[p][]` and `[p]` become
 * `[text](other.md "Title")` and so on, and the definitions go.
 *
 * What the exporter does with a link or an image depends on where it stands: a
 * link to a page outside the export becomes text with a note, an image outside
 * `course/` its alt text. A definition can serve several of both, so it cannot
 * be rewritten itself; written inline, a reference is read and refused as every
 * other link is.
 *
 * It also keeps the pages of an export apart. They are joined into one
 * document, where a label counts for the whole of it: with `[docs]` defined in
 * two pages, every page got the address of the first one.
 *
 * What this does not read for a definition (one over several lines) or for a
 * use stays as written, for pandoc to resolve.
 *
 * @param {string} md
 * @returns {string}
 */
function inlineReferences(md) {
  const { body, definitions } = takeDefinitions(md);
  if (definitions.size === 0) return md;
  // Brackets are read in the masked view, so one in a code span or in a block
  // of HTML is none; the text comes from the real one.
  const masked = maskLiteral(body);

  /** The text from `from` to `end`, and whether there is a link in it. */
  function resolve(from, end) {
    let text = '';
    let last = from;
    let hasLink = false;
    let bang = -1;
    let i = from;
    while (i < end) {
      const c = masked[i];
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (c === '!') bang = i;
      const close = c === '[' ? closingBracket(masked, i, end) : -1;
      if (close === -1 || body[i + 1] === '^') {
        i = Math.max(i, close) + 1;
        continue;
      }
      const isImage = bang === i - 1 && bang >= from;
      const raw = body.slice(i + 1, close);
      // The alt text of an image is text, whatever is in it.
      const inner = isImage ? { text: raw } : resolve(i + 1, close);
      const after = close + 1;
      text += `${body.slice(last, i)}[${inner.text}]`;
      last = after;

      const target = parseTarget(body, after);
      if (target && target.end <= end) {
        i = target.end;
        if (!isImage) hasLink = true;
        continue;
      }
      LABEL.lastIndex = after;
      const second = LABEL.exec(masked);
      const label = second
        ? body.slice(after + 1, after + 1 + second[1].length)
        : '';
      const definition =
        !inner.hasLink &&
        (second || !isNoShortcut(i, after)) &&
        definitions.get(normaliseLabel(label.trim() === '' ? raw : label));
      if (definition) {
        // In the cell of a table a bare `|` would end the cell.
        const inline = definition.replace(/\\.|\|/g, (m) =>
          m === '|' ? '\\|' : m,
        );
        text += `(${inline})`;
        last = second ? after + second[0].length : after;
        if (!isImage) hasLink = true;
      } else if (inner.hasLink) {
        hasLink = true;
      }
      i = last;
    }
    return { text: text + body.slice(last, end), hasLink };
  }

  /** Whether brackets by themselves are something else than a reference. */
  function isNoShortcut(open, after) {
    const before = body.slice(body.lastIndexOf('\n', open - 1) + 1, open);
    // A definition `takeDefinitions` does not read.
    if (body[after] === ':' && /^[\s>]*$/.test(before)) return true;
    // The box of a task.
    return (
      /^[ xX]$/.test(body.slice(open + 1, after - 1)) &&
      /^[\s>]*(?:[-*+]|\d+[.)])\s+$/.test(before)
    );
  }

  return resolve(0, body.length).text;
}

/**
 * Replace the inline links and images of a text, read the CommonMark way: a
 * text in brackets that may hold brackets of its own, an image among them, then
 * the target (`parseTarget`), whose title may be in parentheses. Code is left
 * alone.
 *
 * A pattern cannot say either: `\\[[^\\]]+\\]\\([^)]+\\)` ends the text of
 * `[a [b] c](x.md)` at the first `]` and the target of `[a](x.md (Title))` at
 * the first `)`, which left a `)` in the text.
 *
 * @param {string} md
 * @param {(link: {image: boolean, text: string, dest: string,
 *   title: string|null, raw: string}) => string|undefined} replace - What to
 *   write in its place; undefined keeps it, and what is in its text is then
 *   read for links and images of its own.
 * @returns {string}
 */
function replaceInlineLinks(md, replace) {
  const masked = maskLiteral(md);
  let out = '';
  let last = 0;
  let i = 0;
  while (i < masked.length) {
    const c = masked[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    const close = c === '[' ? closingBracket(masked, i, masked.length) : -1;
    const target = close === -1 ? null : parseTarget(md, close + 1);
    if (!target) {
      i += 1;
      continue;
    }
    // A `!` that is escaped is text, and the brackets after it a link.
    const image =
      md[i - 1] === '!' && !/(?:^|[^\\])(?:\\\\)*\\$/.test(md.slice(0, i - 1));
    const start = image ? i - 1 : i;
    if (start < last) {
      i += 1;
      continue;
    }
    const answer = replace({
      image,
      text: md.slice(i + 1, close),
      dest: target.dest,
      title: target.title,
      raw: md.slice(start, target.end),
    });
    if (answer === undefined) {
      i += 1;
      continue;
    }
    out += md.slice(last, start) + answer;
    last = target.end;
    i = target.end;
  }
  return out + md.slice(last);
}

module.exports = { inlineReferences, parseTarget, replaceInlineLinks };
