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

/** A line that opens a footnote, whose text goes on in what is indented. */
const NOTE = /^ {0,3}\[\^[^\]\s]+\]:/;

const isBlank = (line) => /^[ \t]*$/.test(line);

/** The number of spaces and tabs a line starts with. */
const indent = (line) => line.length - line.trimStart().length;

/** The lines a token covers, less the blank ones at its end. */
const height = (raw) => raw.replace(/[ \t\n]+$/, '').split('\n').length;

/**
 * Walk the blocks of a text and report what of it is no markdown.
 *
 * @param {object[]} tokens - Marked's, of the text the lines make up.
 * @param {{text: string, at: number}[]} lines - Each line with the place in the
 *   page of its first character. Where marked has made spaces of a tab that is
 *   not one of the line, which is right from its first letter on.
 * @param {(kind: 'code'|'html', from: number, to: number,
 *   isPart: boolean) => void} report - Called for each line of a block, and for
 *   each part of a line of text, in places of the page.
 */
function walk(tokens, lines, report) {
  let next = 0;
  let inNote = false;
  /** The lines of the token that comes next. */
  const take = (raw) => {
    while (next < lines.length && isBlank(lines[next].text)) next += 1;
    const from = next;
    next = Math.min(lines.length, from + height(raw));
    return lines.slice(from, next);
  };

  for (const token of tokens) {
    if (token.type === 'space' || token.type === 'checkbox') continue;
    if (token.type === 'list') {
      for (const item of token.items) {
        const own = within(item.text, take(item.raw));
        walk(item.tokens, own, report);
      }
      inNote = false;
      continue;
    }
    const own = take(token.raw);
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
      for (const line of own) {
        reportLine(report, token.type, line, 0, line.text.length);
      }
    } else if (token.type === 'blockquote') {
      walk(token.tokens, within(token.text, own), report);
    } else if (token.type === 'table') {
      for (const line of own) {
        for (const cell of line.text.matchAll(/(?:\\.|[^|\\]|\\$)+/g)) {
          scan([{ text: cell[0], at: line.at + cell.index }], report);
        }
      }
    } else if (token.type !== 'def' || NOTE.test(token.raw)) {
      scan(own, report);
      inNote = own.some((line) => NOTE.test(line.text));
    }
  }
}

/** Report a line, or a part of one, from its first letter on. */
function reportLine(report, kind, { text, at }, from, to, isPart = false) {
  const start = Math.max(from, indent(text));
  if (start < to) report(kind, at + start, at + to, isPart);
}

/** The lines of what a quote or a list item holds, each with its place. */
function within(text, outer) {
  return text
    .split('\n')
    .slice(0, outer.length)
    .map((line, i) => {
      const { text: whole, at } = outer[i];
      const content = line.trim();
      return { text: line, at: at + whole.lastIndexOf(content) - indent(line) };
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

/**
 * @param {string} md
 * @param {Set<string>} kinds - What to blank: `code`, `html`.
 * @returns {string} Of the same length, line for line.
 */
function mask(md, kinds) {
  if (!/[`~<\t]| {4}/.test(md)) return md;
  // A div the exporter wrote for an alert is a border between blocks.
  const text = md.replace(/^:::.*$/gm, (line) => ' '.repeat(line.length));
  const chars = md.split('');
  let at = 0;
  const lines = text.split('\n').map((line) => {
    at += line.length + 1;
    return { text: line, at: at - line.length - 1 };
  });
  try {
    walk(Lexer.lex(text, { gfm: true }), lines, (kind, from, to, isPart) => {
      if (kinds.has(kind)) {
        chars.fill(isPart ? FILLER : ' ', from, to);
      }
    });
  } catch {
    // Marked stops at a page it cannot get through, which no page should do.
    return maskCodeRegions(md);
  }
  return chars.join('');
}

const CODE = new Set(['code']);
const CODE_AND_HTML = new Set(['code', 'html']);

/** A page with its code blanked: the blocks as spaces, a span as `FILLER`. */
const maskCode = (md) => mask(md, CODE);

/** `maskCode`, and the HTML blanked as well, and the addresses in `<…>`. */
const maskLiteral = (md) => mask(md, CODE_AND_HTML);

module.exports = { maskCode, maskLiteral };
