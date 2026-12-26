const { Lexer } = require('marked');

const { maskCodeRegions } = require('../convert/link-resolver');

/**
 * What of a page is no markdown, for the passes that rewrite its links, images,
 * references and footnotes before pandoc reads it. The website prints a link in
 * a code block as it was typed, and one in the middle of a `<div>` too, since a
 * block of HTML lasts until a blank line; so an export has to leave both alone.
 *
 * The blocks are marked's, the parser `lib/convert/raw-html.js` reads a page's
 * HTML with: where a list, a quote or a block of HTML ends is nothing a pattern
 * says. `maskCodeRegions`, which the rename and the sync use, knows neither a
 * fence behind a `>` nor one behind the marker of a list item.
 *
 * Marked gives a token its text and not its place. Its blocks are whole lines,
 * one after the other, and what a quote or a list item holds is each of its
 * lines without the marker before it, so the place is found by counting lines.
 */

/** What stands for a part of a line. Not a space: the line is not blank. */
const FILLER = '\u{FFFD}';

/** The parts of a line of text that are code or HTML, from where they start. */
const AUTOLINK =
  /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[^\s<>@]+@[\w.-]+)>/y;
const TAG = new RegExp(
  [
    '<!--(?:-?>|[\\s\\S]*?-->)',
    '<\\?[\\s\\S]*?\\?>',
    '<![A-Za-z][^>]*>',
    '<!\\[CDATA\\[[\\s\\S]*?\\]\\]>',
    '</[A-Za-z][A-Za-z0-9-]*\\s*>',
    '<[A-Za-z][A-Za-z0-9-]*' +
      '(?:\\s+[A-Za-z_:][\\w.:-]*' +
      '(?:\\s*=\\s*(?:"[^"]*"|\'[^\']*\'|[^\\s"\'=<>`]+))?)*\\s*/?>',
  ].join('|'),
  'y',
);

/** The target of a link in angle brackets, `](<my file.md>`, which is no tag. */
const TARGET = /\]\(\s*<(?:\\.|[^<>\\\n])*>/y;

/** A line a link reference definition may start on. */
const MAY_DEFINE = /^ {0,3}\[(?!\^)(?:[^[\]\\]|\\.)+\]:/;

/** A line that opens a footnote, whose text goes on in what is indented. */
const NOTE = /^ {0,3}\[\^[^\]\s]+\]:/;

/**
 * A tab in a definition, after the colon or at the end of a line. The website
 * takes one for a space there, and marked only a space.
 */
const DEFINITION_TAB = /(?<=\]:.*)\t|\t(?=[ \t]*$)/gm;

const isBlank = (line) => /^[ \t]*$/.test(line);

/** The number of spaces and tabs a line starts with. */
const indent = (line) => line.length - line.trimStart().length;

/** The columns a text takes at the start of a line, a tab up to the next stop. */
const width = (text) =>
  [...text].reduce((at, c) => (c === '\t' ? at + 4 - (at % 4) : at + 1), 0);

/** The lines a token covers, less the blank ones at its end. */
const height = (raw) => raw.replace(/[ \t\n]+$/, '').split('\n').length;

/**
 * Walk the blocks of a text and report what of it is no markdown.
 *
 * @param {object[]} tokens - Marked's, of the text the lines make up.
 * @param {{text: string, at: number}[]} lines - Each line with the place in the
 *   page of its first character. Where marked has made spaces of a tab that is
 *   not one of the line, which is right from its first letter on.
 * @param {(kind: 'code'|'html'|'definition', from: number, to: number,
 *   isPart: boolean) => void} report - Called for each line of a block, and for
 *   each part of a line of text, in places of the page. The second line of a
 *   definition is a part as well, of the one before it.
 */
function walk(tokens, lines, report) {
  let next = 0;
  let inNote = false;
  /** The token after a definition that was read together with it. */
  let read;
  /** The lines of the token that comes next. */
  const take = (raw) => {
    while (next < lines.length && isBlank(lines[next].text)) next += 1;
    const from = next;
    next = Math.min(lines.length, from + height(raw));
    return lines.slice(from, next);
  };

  for (const [i, token] of tokens.entries()) {
    if (token === read) continue;
    if (token.type === 'space' || token.type === 'checkbox') continue;
    if (token.type === 'list') {
      for (const item of token.items) {
        const own = within(item.text, take(item.raw), true);
        walk(item.tokens, own, report);
      }
      inNote = false;
      continue;
    }
    const above = next;
    const own = take(token.raw);
    // `[^1]: Word` is a definition to marked, and the next line one of its own.
    const isInNote = inNote && own[0] === lines[above];
    if (
      token.type === 'code' &&
      token.codeBlockStyle === 'indented' &&
      inNote
    ) {
      const text = own.map((line) => line.text.replace(/^(?: {4}| *\t)/, ''));
      const note = text.join('\n');
      walk(Lexer.lex(note, { gfm: true }), within(note, own), report);
      continue;
    }
    inNote = false;
    if (token.type === 'code' || token.type === 'html') {
      const end = blockEnd(token.type, own);
      for (const line of own.slice(0, end)) {
        reportLine(report, token.type, line, 0, line.text.length);
      }
      const rest = own.slice(end).map((line) => line.outside ?? line);
      const text = rest.map((line) => line.text).join('\n');
      if (end < own.length) walk(Lexer.lex(text, { gfm: true }), rest, report);
    } else if (token.type === 'blockquote') {
      walk(token.tokens, unquoted(own), report);
    } else if (token.type === 'table') {
      for (const line of own) {
        for (const cell of line.text.matchAll(/(?:\\.|[^|\\]|\\$)+/g)) {
          scan([{ text: cell[0], at: line.at + cell.index }], report);
        }
      }
    } else if (token.type === 'def' && !NOTE.test(token.raw) && !isInNote) {
      const after = tokens[i + 1];
      const more = after?.type === 'paragraph' ? height(after.raw) : 0;
      const longer = [...own, ...lines.slice(next, next + more)];
      if (more > 0 && runsOn(longer, report, own.length)) {
        read = after;
        next += more;
        continue;
      }
      own.forEach((line, n) => {
        reportLine(report, 'definition', line, 0, line.text.length, n > 0);
      });
    } else if (
      token.type === 'paragraph' &&
      !isInNote &&
      MAY_DEFINE.test(own.map((line) => line.text).join('\n')) &&
      runsOn(own, report)
    ) {
      // Its definitions and the text after them are reported.
    } else {
      scan(own, report);
      inNote = isInNote || own.some((line) => NOTE.test(line.text));
    }
  }
}

/**
 * How many of the lines marked gives a block of HTML are in it: such a block
 * ends with the list item it is in, at a line that starts left of the item's
 * text, and marked goes on.
 */
function blockEnd(kind, own) {
  const outside = own.findIndex((line, i) => i > 0 && line.outside);
  return kind === 'html' && outside !== -1 ? outside : own.length;
}

/**
 * A paragraph that begins with definitions, read by itself: in a quote, marked
 * takes a definition whose address is on the next line, without the marker of
 * the quote, for text, where the website reads the definition it is. A title
 * there is a paragraph of its own to marked, so a definition is read once more
 * with the paragraph under it.
 *
 * @param {number} [known] - How many of the lines are a definition as it is.
 * @returns {boolean} Whether it does begin with one, of more lines than that,
 *   and is reported.
 */
function runsOn(own, report, known = 0) {
  const text = own.map((line) => line.text.trimStart()).join('\n');
  const tokens = Lexer.lex(text, { gfm: true });
  if (tokens[0]?.type !== 'def') return false;
  if (height(tokens[0].raw) <= known) return false;
  const lines = own.map(({ text: line, at }) => ({
    text: line.trimStart(),
    at: at + indent(line),
  }));
  walk(tokens, lines, report);
  return true;
}

/** Report a line, or a part of one, from its first letter on. */
function reportLine(report, kind, { text, at }, from, to, isPart = false) {
  const start = Math.max(from, indent(text));
  if (start < to) report(kind, at + start, at + to, isPart);
}

/**
 * The lines of what a list item holds, each with its place.
 *
 * @throws {Error} Where a line of the text is not in the line of the page it
 *   is counted to be, so that no place is a guess.
 */
function within(text, outer, isItem = false) {
  const marker = /^[ \t]*(?:[-*+]|\d+[.)])(?: {1,4}(?=\S)|[ \t])?/;
  const edge = isItem ? width(marker.exec(outer[0].text)?.[0] ?? '') : 0;
  return text
    .split('\n')
    .slice(0, outer.length)
    .map((line, i) => {
      const { text: whole, at } = outer[i];
      const isLeft =
        i > 0 && !isBlank(whole) && width(/^[ \t]*/.exec(whole)[0]) < edge;
      const outside = outer[i].outside ?? (isLeft ? outer[i] : undefined);
      const content = line.trim();
      const found = whole.lastIndexOf(content);
      if (found === -1) throw new Error('A line is not where it is counted.');
      return { text: line, at: at + found - indent(line), outside };
    });
}

/**
 * The lines of what a quote holds: each without its marker, and a line that
 * runs on without one as it is. Not from the text marked gives a quote, which
 * has lines too many where a quote in a quote is followed by a line without a
 * marker.
 */
function unquoted(outer) {
  return outer.map(({ text, at, outside }) => {
    const marker = /^ {0,3}>[ \t]?/.exec(text)?.[0].length ?? 0;
    if (marker === 0) return { text, at, outside: outside ?? { text, at } };
    return { text: text.slice(marker), at: at + marker, outside };
  });
}

/** Report the code and the HTML in the lines of a paragraph, a heading, a cell. */
function scan(lines, report) {
  const text = lines.map((line) => line.text).join('\n');
  if (!/[`<]/.test(text)) return;
  const found = (kind, from, to) => {
    let start = 0;
    for (const line of lines) {
      const end = start + line.text.length;
      const first = Math.max(from, start) - start;
      const last = Math.min(to, end) - start;
      reportLine(report, kind, line, first, last, true);
      start = end + 1;
    }
  };
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
    } else if (c === '`') {
      const run = /`+/y;
      run.lastIndex = i;
      const [open] = run.exec(text);
      // Closed by a run of the same length, or text.
      const rest = text.slice(i + open.length);
      const close = new RegExp(`(?<!\`)\`{${open.length}}(?!\`)`).exec(rest);
      const end = i + open.length;
      if (close) found('code', i, end + close.index + open.length);
      i = close ? end + close.index + open.length : end;
    } else if (c === '<') {
      AUTOLINK.lastIndex = TAG.lastIndex = i;
      const part = AUTOLINK.exec(text) ?? TAG.exec(text);
      if (part) found('html', i, i + part[0].length);
      i += part ? part[0].length : 1;
    } else {
      TARGET.lastIndex = i;
      i += c === ']' ? (TARGET.exec(text)?.[0].length ?? 1) : 1;
    }
  }
}

/** `walk` over a whole page. Throws where marked does. */
function walkPage(md, report) {
  // A div the exporter wrote for an alert is a border between blocks.
  const text = md
    .replace(/^:::.*$/gm, (line) => ' '.repeat(line.length))
    .replace(DEFINITION_TAB, ' ');
  let at = 0;
  const lines = text.split('\n').map((line) => {
    at += line.length + 1;
    return { text: line, at: at - line.length - 1 };
  });
  walk(Lexer.lex(text, { gfm: true }), lines, report);
}

/**
 * @param {string} md
 * @param {Set<string>} kinds - What to blank: `code`, `html`.
 * @returns {string} Of the same length, line for line.
 */
function mask(md, kinds) {
  if (!/[`~<\t]| {4}/.test(md)) return md;
  const chars = md.split('');
  try {
    walkPage(md, (kind, from, to, isPart) => {
      if (!kinds.has(kind)) return;
      // A place that is counted wrong takes no line break with it.
      if (md.slice(from, to).includes('\n')) throw new Error('Not one line.');
      chars.fill(isPart ? FILLER : ' ', from, to);
    });
  } catch {
    // Marked stops at a page it cannot get through, which no page should do,
    // and its lines are not always where this counts them.
    return maskCodeRegions(md);
  }
  return chars.join('');
}

/**
 * The link reference definitions of a page, wherever they stand, each as its
 * lines: the address may be on the line after the label, and the title on the
 * one after that.
 *
 * @param {string} md
 * @returns {{from: number, to: number}[][]} Each line less what a quote or a
 *   list puts before it, in the order of the page.
 */
function definitionsIn(md) {
  const found = [];
  if (!md.includes(']:')) return found;
  try {
    walkPage(md, (kind, from, to, isPart) => {
      if (kind !== 'definition') return;
      if (!isPart) found.push([]);
      found.at(-1).push({ from, to });
    });
  } catch {
    return [];
  }
  return found;
}

const CODE = new Set(['code']);
const CODE_AND_HTML = new Set(['code', 'html']);

/** A page with its code blanked: the blocks as spaces, a span as `FILLER`. */
const maskCode = (md) => mask(md, CODE);

/** `maskCode`, and the HTML blanked as well, and the addresses in `<…>`. */
const maskLiteral = (md) => mask(md, CODE_AND_HTML);

module.exports = { definitionsIn, maskCode, maskLiteral };
