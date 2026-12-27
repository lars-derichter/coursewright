const { decodeSourceEntities } = require('../convert/entities');
const { definitionsIn, maskLiteral } = require('./mask');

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

/** A definition as `definitionsIn` gives one: label, destination and title. */
const DEFINITION =
  /^\[((?:[^[\]\\]|\\.)+)\]:\s*(<(?:[^<>\\]|\\.)*>|[^\s<]\S*)(?:\s+(["'(].*))?$/s;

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

/**
 * Whether the line under a definition stands as well without it: it starts as
 * the definition's own line does, with a space for a list marker, and is not
 * indented beyond that. One that runs on without the `>` of its quote, left of
 * the text of its list item or indented by four does not: alone, it is outside
 * the quote or the item, or a block of code.
 */
function standsAlone(before, line) {
  // A definition that is indented so far itself: in a list, or more of a
  // paragraph, and its line does not say which.
  if (/^(?: {4}| {0,3}\t)\s*$/.test(before)) return false;
  const same = before.replace(/[^>\s]/g, ' ');
  if (!line.startsWith(same)) return false;
  return !/^(?: {4}| {0,3}\t)/.test(line.slice(same.length));
}

/** A line of a quote, which may be the first one of a list item. */
const IN_QUOTE = /^(?:\s|[-*+]\s|\d+[.)]\s)*>/;

/**
 * Take the link reference definitions out of a page. Which lines are one is for
 * `definitionsIn` to say, in a quote and in a list too.
 *
 * Definitions with text right under them that would not stand alone leave one
 * behind that nothing refers to, `[//]: # ""`, so that the text stays where the
 * website has it: more of the paragraph the definitions began.
 *
 * @param {string} md
 * @returns {{body: string, definitions: Map<string, string>}} The page without
 *   them, and for each label the destination and title as written, on one line.
 */
function takeDefinitions(md) {
  const definitions = new Map();
  /** Where a line of a definition starts, to what stands there before it. */
  const taken = new Map();
  /** Definitions one under the other: where the first starts and the last ends. */
  const runs = [];
  for (const parts of definitionsIn(md)) {
    const text = parts.map(({ from, to }) => md.slice(from, to)).join('\n');
    const found = DEFINITION.exec(text.trim());
    if (!found) continue;
    const [, name, destination, title] = found;
    const label = normaliseLabel(name);
    // The first of two counts.
    if (!definitions.has(label)) {
      const end = title ? ` ${title.replace(/\s*\n\s*/g, ' ')}` : '';
      definitions.set(label, `${destination}${end}`);
    }
    const starts = parts.map(({ from }) => md.lastIndexOf('\n', from - 1) + 1);
    // The marker of a quote or of a list item stays, once.
    starts.forEach((start, i) => {
      taken.set(start, i === 0 ? md.slice(start, parts[0].from) : '');
    });
    const under = md.indexOf('\n', parts.at(-1).from) + 1;
    // One right under another is more of its paragraph, unless its line opens
    // a list item or a quote the other is not in.
    const before = taken.get(starts[0]);
    const depth = before.split('>').length - 1;
    const last = runs.at(-1);
    const isMore =
      last?.under === starts[0] &&
      !/[^>\s]/.test(before) &&
      depth <= last.depth;
    if (isMore) last.under = under;
    else runs.push({ start: starts[0], under, depth });
  }
  if (taken.size === 0) return { body: md, definitions };

  // A label the page neither defines nor has in its text.
  let unused = '//';
  while (definitions.has(unused) || md.includes(`[${unused}]`)) unused += '/';
  /** Where a line starts that stays for its run, and to where the run goes. */
  const kept = new Map();
  for (const { start, under } of runs) {
    const line = under === 0 ? '' : md.slice(under).split('\n', 1)[0];
    // Blank, in a quote too, or the definition another paragraph begins with.
    if (/^[>\s]*$/.test(line) || taken.has(under)) continue;
    if (standsAlone(taken.get(start), line)) continue;
    kept.set(start, under);
  }

  const lines = [];
  /** Whether a definition outside any quote was taken out behind the last line. */
  let isApart = false;
  const add = (line) => {
    // Two quotes it stood between would be one without a line in its place.
    if (isApart && IN_QUOTE.test(lines.at(-1)) && /^\s*>/.test(line)) {
      lines.push('');
    }
    isApart = false;
    lines.push(line);
  };
  const outside = new Set(
    runs.filter(({ depth }) => depth === 0).map((run) => run.start),
  );
  let gap = false;
  let start = 0;
  let skipTo = 0;
  for (const line of md.split('\n')) {
    const at = start;
    start += line.length + 1;
    if (at < skipTo) continue;
    const before = taken.get(at);
    if (kept.has(at)) {
      add(`${before}[${unused}]: # ""`);
      skipTo = kept.get(at);
      continue;
    }
    if (before !== undefined) {
      if (outside.has(at)) isApart = true;
      if (before.trim() !== '') add(before.trimEnd());
      else gap = true;
      continue;
    }
    // Definitions leave no gap where they stood.
    const last = lines.at(-1);
    const doubled = last === undefined || last.trim() === '';
    if (gap && line.trim() === '' && doubled) continue;
    gap = false;
    add(line);
  }
  return { body: lines.join('\n'), definitions };
}

/** Whether the character at `at` stands behind a backslash that escapes it. */
function isEscaped(text, at) {
  let slashes = 0;
  while (text[at - 1 - slashes] === '\\') slashes += 1;
  return slashes % 2 === 1;
}

/** How deep in brackets a reference is still looked for. */
const DEEPEST = 64;

/** A line break with nothing but blanks up to the next one, or to the end. */
const BLANK_LINE = /[ \t]*(?:\n|$)/y;

/**
 * The `]` that closes each `[` of a text, by the place of the `[`: brackets
 * nest, a backslash takes the character behind it out of the count, and none
 * closes over a blank line, where the paragraph ends. One pass over the text,
 * where asking for each bracket by itself went to the end of the paragraph for
 * every one that is never closed.
 *
 * @param {string} masked
 * @returns {Map<number, number>}
 */
function bracketPairs(masked) {
  const pairs = new Map();
  let open = [];
  for (let i = 0; i < masked.length; i += 1) {
    const c = masked[i];
    if (c === '\\') i += 1;
    else if (c === '[') open.push(i);
    else if (c === ']') {
      if (open.length > 0) pairs.set(open.pop(), i);
    } else if (c === '\n' && open.length > 0) {
      BLANK_LINE.lastIndex = i + 1;
      if (BLANK_LINE.test(masked)) open = [];
    }
  }
  return pairs;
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
 * What this does not read for a use stays as written.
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
  const pairs = bracketPairs(masked);

  /** The text from `from` to `end`, and whether there is a link in it. */
  function resolve(from, end, depth = 0) {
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
      const close = c === '[' ? (pairs.get(i) ?? -1) : -1;
      if (close === -1 || body[i + 1] === '^') {
        i = Math.max(i, close) + 1;
        continue;
      }
      const isImage = bang === i - 1 && bang >= from;
      const raw = body.slice(i + 1, close);
      // The alt text of an image is text, whatever is in it.
      // So is what stands deeper in brackets than any page has them, which
      // would be read once for every pair around it.
      const inner =
        isImage || depth === DEEPEST
          ? { text: raw }
          : resolve(i + 1, close, depth + 1);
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
        (second || !isTask(i, after)) &&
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

  /** Whether brackets by themselves are the box of a task. */
  function isTask(open, after) {
    const before = body.slice(body.lastIndexOf('\n', open - 1) + 1, open);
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
  const pairs = bracketPairs(masked);
  let out = '';
  let last = 0;
  let i = 0;
  while (i < masked.length) {
    const c = masked[i];
    if (c === '\\') {
      i += 2;
      continue;
    }
    const close = c === '[' ? (pairs.get(i) ?? -1) : -1;
    const target = close === -1 ? null : parseTarget(md, close + 1);
    if (!target) {
      i += 1;
      continue;
    }
    // A `!` that is escaped is text, and the brackets after it a link.
    const image = md[i - 1] === '!' && !isEscaped(md, i - 1);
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
