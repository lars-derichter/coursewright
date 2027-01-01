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

/** Every one of them in a text. */
const TAGS = new RegExp(TAG.source, 'g');

/**
 * The target of a link in angle brackets, `](<my file.md>`, which is no tag.
 * Not one that begins as a comment does: `[plan](<!-- old.md --> plan.md)` is
 * no link, and the website hides the comment in it. Where the link is whole
 * that is its address (`RESOURCE`).
 */
const TARGET = /\]\(\s*<(?!!--)(?:\\.|[^<>\\\n])*>/y;

/**
 * The whole of what stands behind the text of a link, to its closing bracket:
 * the address, in which brackets come in pairs, and a title. Both are text,
 * whatever is in them.
 */
const RESOURCE = new RegExp(
  [
    String.raw`\]\(\s*`,
    String.raw`(?:<(?:\\.|[^<>\\\n])*>|(?!<)(?:\\.|[^\s\\()]|\((?:\\.|[^\s\\()])*\))+)`,
    String.raw`(?:\s+(?:"(?:\\[^]|[^"\\])*"|'(?:\\[^]|[^'\\])*'|\((?:\\[^]|[^()\\])*\)))?`,
    String.raw`\s*\)`,
  ].join(''),
  'y',
);

/** A line a link reference definition may start on. */
const MAY_DEFINE = /^ {0,3}\[(?!\^)(?:[^[\]\\]|\\.)+\]:/;

/** A line that opens a footnote, whose text goes on in what is indented. */
const NOTE = /^ {0,3}\[\^[^\]\s]+\]:[ \t]*/;

/** The same on a line further down in a text. */
const HOLDS_NOTE = /\n {0,3}\[\^[^\]\s]+\]:/;

/** The HTML a blank line does not end, and what does: any closing tag of it. */
const UNTIL_CLOSED = /^ {0,3}<(?:pre|script|style|textarea)(?:[\s>]|$)/i;
const CLOSES = /<\/(?:pre|script|style|textarea)>/i;

const isBlank = (line) => /^[ \t]*$/.test(line);

/** The number of spaces and tabs a line starts with. */
const indent = (line) => line.length - line.trimStart().length;

/** The columns a text takes at the start of a line, a tab up to the next stop. */
const width = (text) =>
  [...text].reduce((at, c) => (c === '\t' ? at + 4 - (at % 4) : at + 1), 0);

/**
 * Where the blanks at the end of a text begin. By hand: the pattern for it goes
 * over a run of them once for every blank in it, wherever in the text it is.
 */
function endOf(text) {
  let end = text.length;
  while (end > 0 && ' \t\n'.includes(text[end - 1])) end -= 1;
  return end;
}

/** The lines a token covers, less the blank ones at its end. */
const height = (raw) => raw.slice(0, endOf(raw)).split('\n').length;

/** Whether a line is one of the page itself: in no quote, item or note. */
const isAtMargin = (line) => line.level === undefined && !line.outside;

/** The lines of the text that `walk` read last, for one that runs on from it. */
let openText = [];

/**
 * Walk the blocks of a text and report what of it is no markdown.
 *
 * @param {object[]} tokens - Marked's, of the text the lines make up.
 * @param {{text: string, at: number}[]} lines - Each line with the place in the
 *   page of its first character. Where marked has made spaces of a tab that is
 *   not one of the line, which is right from its first letter on.
 * @param {(kind: 'code'|'html'|'definition'|'heading'|'table'|'comment'|
 *   'lead'|'emptied'|'emptiedNote'|'quoted'|'noted'|'tagged'|'under'|'fenced'|
 *   'raw'|'open', from: number, to: number, isPart: boolean,
 *   line?: object) => void} report - Called for
 *   each line of a block, and for each part of a line of text, in places of the
 *   page. The second line of a definition or of a heading is a part as well, of
 *   the one before it, and so is that of a `comment`, wherever it stands: in a
 *   line of text one that is closed in the same text, and in a block of HTML
 *   one that ends with the block where nothing closes it. `emptied` is a list
 *   item, a quote or, as `emptiedNote`, a footnote with nothing but comments in
 *   it, from its marker to its end, `lead` the comments of a list item before
 *   its first text, up to that text, and `quoted` and `noted` a line of a
 *   comment in a quote and in a footnote.
 *   `fenced` is a whole block of code between fences that is in no quote, list
 *   item or footnote, from its first line to its last, and `raw` one of HTML.
 *   `open` is a comment that starts a block of HTML and that the block leaves
 *   open, for `runsTo`: it comes with the first line of the block. `tagged` is
 *   the start of a comment in any other block of HTML, and `under` that of a
 *   block of HTML right under a paragraph of a list, a quote or a footnote,
 *   which comes with the last line of text that was read, for `underEnd`.
 * @param {boolean} [isParagraph] - Whether the lines are those of one
 *   paragraph, in which no line opens a block.
 * @returns {boolean} Whether a paragraph is open where the lines end.
 */
function walk(tokens, lines, report, isParagraph = false) {
  let next = 0;
  /** The last token that was read together with the one before it. */
  let read = -1;
  /** The lines of the token that comes next. */
  const take = (raw) => {
    while (next < lines.length && isBlank(lines[next].text)) next += 1;
    const from = next;
    next = Math.min(lines.length, from + height(raw));
    return lines.slice(from, next);
  };

  /** Whether a paragraph is open where the token begins. */
  let isOpen = false;
  /** The line after the last definition, which may go on with another. */
  let underDefinition = -1;
  /** The line after a list or a quote with a paragraph open at its end. */
  let runningOn = -1;
  /** The line after the last footnote, which goes on in text right under it. */
  let underNote = -1;
  let endsOpen = false;

  for (const [i, token] of tokens.entries()) {
    if (i <= read) continue;
    const wasOpen = isOpen;
    const ranOn = endsOpen;
    isOpen = false;
    endsOpen = false;
    if (token.type === 'space' || token.type === 'checkbox') continue;
    if (isParagraph && token.type !== 'def') {
      // Behind the definitions it begins with, all of a paragraph is text.
      scan(lines.slice(next), report);
      return true;
    }
    if (token.type === 'list') {
      const emptied = token.items.map((item) => {
        const outer = take(item.raw);
        const own = within(item.text, outer, true);
        const comments = new Map();
        endsOpen = walk(item.tokens, own, noting(report, comments));
        // The box of a task is in no text of the item.
        return item.task ? null : emptiedPart(outer, own, comments);
      });
      // Of a numbered list only the last go: an item under one that went would
      // get another number.
      const kept = emptied.findLastIndex((part) => !part?.isWhole);
      emptied.forEach((part, at) => {
        if (!part || (token.ordered && part.isWhole && at < kept)) return;
        const kind = part.isWhole ? 'emptied' : 'lead';
        report(kind, part.from, part.to, false);
      });
      if (endsOpen) runningOn = next;
      continue;
    }
    const own = take(token.raw);
    // A line that is in its quote or its item for being more of a paragraph
    // is that, whatever marked reads the two as: a heading, for one.
    isOpen =
      /^(?:paragraph|text)$/.test(token.type) || Boolean(own.at(-1)?.outside);
    // In a quote, marked ends a list behind a line without the `>`, and the
    // paragraph in it goes on. Neither of these ends a paragraph.
    const isRunningOn = runningOn === next - own.length;
    const isText =
      (token.type === 'def' && !NOTE.test(own[0]?.text ?? '')) ||
      token.codeBlockStyle === 'indented';
    // Unless a line of it opens a block where it stands in the item, which
    // marked has closed: `##` one space into it is a heading there.
    const opensNone = () =>
      own.every((line) => isMoreText(line.text.trimStart()));
    if (isRunningOn && isText && opensNone()) {
      scan(own, report);
      openText = [...openText, ...own];
      runningOn = next;
      endsOpen = true;
      continue;
    }
    // Right under a definition it is more of the same paragraph, where its
    // indentation counts for nothing: another definition may begin it.
    const isMore = underDefinition === next - own.length;
    // `[^1]: Word` is a definition to marked, or in a paragraph, or in the
    // text of a list item with no empty line in it.
    const note = /^(?:def|paragraph|text)$/.test(token.type)
      ? own.findIndex((line) => line.isNote ?? NOTE.test(line.text))
      : -1;
    if (note !== -1) {
      walkParagraph(own.slice(0, note), report, isMore);
      const from = next - own.length + note;
      read = i;
      while (isOfNote(tokens[read + 1], lines[next])) {
        read += 1;
        if (tokens[read].type !== 'space') take(tokens[read].raw);
      }
      // With nothing behind the label no paragraph is open: a line right under
      // it that is not indented is outside the note, where marked takes it in.
      const empty = isParagraph
        ? -1
        : lines.findIndex(
            (line, at) =>
              at >= from && at < next && endsEmpty(line, lines[at + 1]),
          );
      if (empty !== -1) {
        walkNotes(lines.slice(from, empty + 1), report);
        const under = lines.slice(empty + 1);
        const rest = under[0].outside ? outward(under) : under;
        const text = rest.map((line) => line.text).join('\n');
        return walk(Lexer.lex(text, { gfm: true }), rest, report);
      }
      walkNotes(lines.slice(from, next), report);
      // A note ends in text, as far as can be told here.
      isOpen = true;
      underNote = next;
      continue;
    }
    if (token.type === 'code' || token.type === 'html') {
      // A tag that ends no paragraph is HTML for the one line.
      const isTag = isRunningOn && isMoreText(own[0]?.text ?? '');
      const end = isTag ? 1 : blockEnd(token.type, own, wasOpen);
      for (const line of own.slice(0, end)) {
        reportLine(report, token.type, line, 0, line.text.length);
      }
      if (token.type === 'html') reportComments(own.slice(0, end), report);
      if (!isTag && (isRunningOn || underNote === next - own.length)) {
        const at = own[0].at + indent(own[0].text);
        report('under', at, at, false, openText.at(-1));
      }
      // A block at the margin of the page that no blank line ends, for
      // `closeOpenBlock`.
      const isWhole = end > 0 && end === own.length && isAtMargin(own[0]);
      if (isWhole && token.codeBlockStyle !== 'indented') {
        const last = own[end - 1];
        const kind = token.type === 'code' ? 'fenced' : 'raw';
        report(kind, own[0].at, last.at + last.text.length, false);
      }
      if (end === own.length) continue;
      // A line outside the item has ended it, and what marked read as more of
      // the item is outside it too.
      const isOver = Boolean(own[end].outside);
      const after = isOver ? lines.slice(next) : [];
      const rest = outward([...own.slice(end), ...after]);
      const text = rest.map((line) => line.text).join('\n');
      walk(Lexer.lex(text, { gfm: true }), rest, report);
      if (isOver) return false;
    } else if (token.type === 'blockquote') {
      const held = unquoted(own);
      const comments = new Map();
      endsOpen = walk(token.tokens, held, noting(report, comments));
      const part = emptiedPart(own, held, comments);
      if (part?.isWhole) report('emptied', part.from, part.to, false);
      for (const [from, to] of comments) report('quoted', from, to, true);
      if (endsOpen) runningOn = next;
    } else if (token.type === 'table') {
      reportBlock(report, 'table', own);
      for (const line of own) {
        for (const cell of line.text.matchAll(/(?:\\.|[^|\\]|\\$)+/g)) {
          scan([{ text: cell[0], at: line.at + cell.index }], report);
        }
      }
    } else if (token.type === 'def') {
      // A label with nothing behind it is no definition when the line under it
      // opens a block, a fence for one: that line is no address then, and
      // marked takes it for one. The page goes on from that line.
      const label = own.findIndex((line) => /\]:[ \t]*$/.test(line.text));
      const under = label === -1 ? undefined : own[label + 1];
      // By what the line is where it stands: one that runs on outside its
      // quote is indented out there, or not.
      const isAddress =
        !under || isParagraph || isMoreText((under.outside ?? under).text);
      if (!isAddress) {
        // The underline of a heading is the label's, which is the heading.
        const isUnderlined =
          !under.outside && /^ {0,3}(?:=+|-+)[ \t]*$/.test(under.text);
        const cut = label + (isUnderlined ? 2 : 1);
        if (isUnderlined) reportBlock(report, 'heading', own.slice(0, cut));
        scan(own.slice(0, cut), report);
        const from = lines.slice(next - own.length + cut);
        const rest = under.outside ? outward(from) : from;
        const text = rest.map((line) => line.text).join('\n');
        return walk(Lexer.lex(text, { gfm: true }), rest, report);
      }
      const after = tokens[i + 1];
      const more = after?.type === 'paragraph' ? height(after.raw) : 0;
      const longer = [...own, ...lines.slice(next, next + more)];
      const end = more > 0 ? runsOn(longer, report, own.length) : null;
      if (end) {
        endsOpen = end.isOpen;
        read = i + 1;
        next += more;
        continue;
      }
      reportBlock(report, 'definition', own);
      underDefinition = next;
    } else if (/^(?:paragraph|text)$/.test(token.type)) {
      if (isMore || token.type === 'paragraph') {
        endsOpen = walkParagraph(own, report, isMore);
      } else {
        scan(own, report);
        endsOpen = true;
      }
      // More of the paragraph that the list or the quote above left open,
      // where marked reads two: a comment or code may begin up there.
      if (isRunningOn) scan([...openText, ...own], report);
      openText = isRunningOn ? [...openText, ...own] : own;
      // Unless a line outside the item, or a footnote there, has ended it.
      endsOpen &&= ranOn || isMore || !own[0]?.outside;
      endsOpen &&= !own.some((line) => line.outside && NOTE.test(line.text));
    } else {
      // Text with a line under it is none where the text runs on a paragraph
      // above it, or a line of it is a footnote or stands outside.
      const isMoreOf = isRunningOn || underNote === next - own.length;
      const isHeading =
        token.type === 'heading' &&
        !(own.length > 1 && isMoreOf) &&
        !own.some((line) => line.outside || NOTE.test(line.text));
      if (isHeading) reportBlock(report, 'heading', own);
      scan(own, report);
    }
  }
  // A blank line at the end, the `>` of a quote alone, is in no token.
  return endsOpen && next === lines.length;
}

/**
 * A paragraph, which may begin with a definition marked has not seen. Under
 * another one its first line may be indented, and `    [^1]: /a` is then no
 * footnote and defines a label like any other.
 *
 * @returns {boolean} Whether it ends in text, and not in a definition.
 */
function walkParagraph(own, report, isMore = false) {
  const text = own.map((line) => line.text).join('\n');
  const mayDefine = isMore
    ? MAY_DEFINE.test(text.trimStart().replace('[^', '['))
    : MAY_DEFINE.test(text);
  const end = mayDefine ? runsOn(own, report) : null;
  if (!end) scan(own, report);
  return end?.isOpen ?? true;
}

/** What is in a footnote for its indentation, or is blank. */
const IN_NOTE = /^(?: {4}| *\t|[ \t]*$)/;

/** The columns that indentation takes. */
const NOTE_INDENT = 4;

/** The marker of a quote before a line of it. */
const QUOTE = /^ {0,3}>[ \t]?/;

/** Whether a line opens a footnote with nothing in it, by the line under it. */
const endsEmpty = (line, under) =>
  under !== undefined &&
  !IN_NOTE.test((under.outside ?? under).text) &&
  NOTE.exec(line.text)?.[0].length === line.text.length;

/**
 * Whether a block goes on with the footnote above it: what is indented does,
 * with the blank lines before it, and a line right under it.
 */
function isOfNote(token, line) {
  if (!token) return false;
  if (token.type === 'code') return token.codeBlockStyle === 'indented';
  if (token.type === 'space') return true;
  if (isBlank(line?.text ?? '')) return false;
  // Outside the note `===` underlines nothing: it is more of its paragraph.
  return (
    /^(?:def|paragraph)$/.test(token.type) ||
    (token.type === 'heading' && /\n {0,3}=+[ \t]*\n*$/.test(token.raw))
  );
}

/**
 * Footnotes, one after the other: what a note holds is markdown of its own. A
 * line under the first is in the note when it is indented, and else only as more
 * of a paragraph, as is one that stands outside the quote the note is in.
 */
function walkNotes(own, report) {
  const starts = own.flatMap((line, i) => (NOTE.test(line.text) ? [i] : []));
  starts.forEach((start, n) => {
    const held = own.slice(start, starts[n + 1]).map((line, i) => {
      const isOutside = i > 0 && line.outside;
      const indented = i === 0 ? NOTE : IN_NOTE;
      const before = isOutside ? null : indented.exec(line.text);
      const level = (line.level ?? 0) + 1;
      const own = { level, held: NOTE_INDENT, holder: 'footnote' };
      const inner = { ...line, up: line, ...own };
      if (!before) return { ...inner, outside: line.outside ?? line };
      const { length } = before[0];
      return { ...inner, text: line.text.slice(length), at: line.at + length };
    });
    const text = held.map((line) => line.text).join('\n');
    const comments = new Map();
    walk(Lexer.lex(text, { gfm: true }), held, noting(report, comments));
    const part = emptiedPart(own.slice(start), held, comments);
    if (part?.isWhole) report('emptiedNote', part.from, part.to, false);
    for (const [from, to] of comments) report('noted', from, to, true);
  });
}

/** `report`, which also notes where each comment or emptied part ends. */
const noting =
  (report, comments) =>
  (kind, from, to, ...rest) => {
    if (/^(?:comment|emptied|lead)$/.test(kind)) comments.set(from, to);
    report(kind, from, to, ...rest);
  };

/**
 * What goes with the comments of a list item, a quote or a footnote: all of it,
 * its marker included, when it holds nothing else, and else the lines before its
 * first text. That text is then behind the marker, since an item that starts
 * with an empty line ends at a second one. Not before a line of code, which is
 * code for its indentation.
 *
 * @param {object[]} outer - Its lines as they stand, with the marker.
 * @param {object[]} own - The same without it.
 * @param {Map<number, number>} comments - From `noting`.
 * @returns {{from: number, to: number, isWhole: boolean}|null}
 */
function emptiedPart(outer, own, comments) {
  if (comments.size === 0) return null;
  let start = null;
  let last = 0;
  // Up to where they reach: an emptied quote in it is one part of many lines.
  let end = 0;
  for (const [i, { text, at, outside }] of own.entries()) {
    // Outside it, marked has read on.
    if (i > 0 && outside && outside !== own[0].outside) break;
    if (isBlank(text)) continue;
    end = Math.max(end, at + indent(text));
    while (comments.has(end)) {
      start ??= end;
      end = comments.get(end);
      end += indent(text.slice(end - at));
    }
    if (end < at + text.length) {
      const isBehind = start !== null && last < i && indent(text) < 4;
      return isBehind ? { from: start, to: end, isWhole: false } : null;
    }
    last = i;
  }
  if (start === null) return null;
  const from = outer[0].at + indent(outer[0].text);
  return { from, to: outer[last].at + outer[last].text.length, isWhole: true };
}

/** Whether a line under a paragraph is more of it, and opens no block. */
function isMoreText(line) {
  const tokens = Lexer.lex(`x\n${line}`, { gfm: true });
  return tokens.length === 1 && tokens[0].type === 'paragraph';
}

/**
 * How many of the lines marked gives a block of code or of HTML are in it: such
 * a block ends with the list item it is in, at a line that starts left of the
 * item's text, and marked goes on. So does a `<pre>`, a `<script>` or a
 * `<style>`, at the line that closes any of them.
 *
 * A block on a line that is outside the item already has none of its lines in
 * it, with one exception: under a paragraph, a line that opens no block where a
 * paragraph is open, a tag for one, is HTML in the item all the same, to the
 * website, for as long as that line.
 */
function blockEnd(kind, own, isOpen) {
  const isKept = isOpen && isMoreText(own[0].outside?.text ?? '');
  if (own[0].outside && !isKept) return 0;
  const outside = own.findIndex((line, i) => i > 0 && line.outside);
  const closing =
    kind === 'html' && UNTIL_CLOSED.test(own[0].text)
      ? own.findIndex((line) => CLOSES.test(line.text)) + 1
      : 0;
  return Math.min(
    outside === -1 ? own.length : outside,
    closing === 0 ? own.length : closing,
  );
}

/**
 * The lines after a block that was cut. The first that stands outside the list
 * item, the quote or the note has ended it, so that line and every one after it
 * is read as it stands out there: `    text` in an item is a line of code once
 * the item's indentation is off it, and a line of the paragraph it is with it.
 */
function outward(lines) {
  const first = lines.findIndex((line) => line.outside);
  if (first === -1) return lines;
  const level = lines[first].outside.level ?? 0;
  return lines.map((line, i) => {
    let out = line;
    while (i >= first && (out.level ?? 0) > level && out.up) out = out.up;
    return out;
  });
}

/**
 * A paragraph that begins with definitions, read by itself: in a quote, marked
 * takes a definition whose address is on the next line, without the marker of
 * the quote, for text, where the website reads the definition it is. A title
 * there is a paragraph of its own to marked, so a definition is read once more
 * with the paragraph under it.
 *
 * @param {number} [known] - How many of the lines are a definition as it is.
 * @returns {{isOpen: boolean}|null} What `walk` says of its end, once it is
 *   reported; null when it does not begin with one, of more lines than that.
 */
function runsOn(own, report, known = 0) {
  const text = own.map((line) => line.text.trimStart()).join('\n');
  const tokens = Lexer.lex(text, { gfm: true });
  if (tokens[0]?.type !== 'def') return null;
  if (height(tokens[0].raw) <= known) return null;
  const lines = own.map(({ text: line, at }) => ({
    text: line.trimStart(),
    at: at + indent(line),
    // Without its indentation every line is one a footnote may open, so
    // each says whether it was one with it.
    isNote: NOTE.test(line),
  }));
  return { isOpen: walk(tokens, lines, report, true) };
}

/** What in HTML holds text up to its closing tag, a `<!--` included. */
const TEXT_ONLY = /<(script|style|textarea)(?=[\s/>])[\s\S]*?(?:<\/\1\s*>|$)/iy;

/**
 * Report the comments in a block of HTML. The website reads one that nothing
 * closes to the end of the block, and shows what comes after. Not on a line that
 * stands outside its quote or item: there it is text of a paragraph.
 */
function reportComments(own, report) {
  const text = own.map((line) => line.text).join('\n');
  const isOwnBlock = /^ {0,3}<!--/.test(text);
  let i = text.indexOf('<');
  while (i !== -1) {
    TEXT_ONLY.lastIndex = TAG.lastIndex = i;
    const part = (TEXT_ONLY.exec(text) ?? TAG.exec(text))?.[0];
    const isComment =
      text.startsWith('<!--', i) && Boolean(part || !own[0].outside);
    const end = part || !isComment ? i + (part?.length ?? 1) : text.length;
    if (isComment) reportPart(own, report, 'comment', i, end);
    if (isComment && !isOwnBlock) reportPart(own, report, 'tagged', i, i + 4);
    if (isComment && !part && isOwnBlock) {
      const last = own.at(-1);
      const to = last.at + last.text.length;
      report('open', to - (text.length - i), to, false, own[0]);
    }
    i = text.indexOf('<', end);
  }
}

/** Report a line, or a part of one, from its first letter on. */
function reportLine(report, kind, { text, at }, from, to, isPart = false) {
  const start = Math.max(from, indent(text));
  if (start < to) report(kind, at + start, at + to, isPart);
}

/** Report the lines of a block of text, each after the first as a part of it. */
function reportBlock(report, kind, own) {
  own.forEach((line, i) => {
    reportLine(report, kind, line, 0, line.text.length, i > 0);
  });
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
      const level = (outer[i].level ?? 0) + 1;
      const inner = { text: line, at: at + found - indent(line), outside };
      return { ...inner, up: outer[i], level, held: edge, holder: 'list item' };
    });
}

/**
 * The lines of what a quote holds: each without its marker, and a line that
 * runs on without one as it is. Not from the text marked gives a quote, which
 * has lines too many where a quote in a quote is followed by a line without a
 * marker.
 */
function unquoted(outer) {
  return outer.map((line) => {
    const { text, at, outside } = line;
    const level = (line.level ?? 0) + 1;
    const inner = { up: line, level, held: 'quote', holder: 'quote' };
    const marker = QUOTE.exec(text)?.[0].length ?? 0;
    if (marker === 0) return { ...inner, text, at, outside: outside ?? line };
    return { ...inner, text: text.slice(marker), at: at + marker, outside };
  });
}

/**
 * Report a part of a text by its place there, each of its lines by itself: as a
 * part of a line, but for the first line of a comment.
 */
function reportPart(lines, report, kind, from, to) {
  let start = 0;
  for (const line of lines) {
    const end = start + line.text.length;
    const first = Math.max(from, start) - start;
    const last = Math.min(to, end) - start;
    const isPart = kind !== 'comment' || start > from;
    reportLine(report, kind, line, first, last, isPart);
    start = end + 1;
  }
}

/** Report the code and the HTML in the lines of a paragraph, a heading, a cell. */
function scan(lines, report) {
  const text = lines.map((line) => line.text).join('\n');
  if (!/[`<]/.test(text)) return;
  const found = (...part) => reportPart(lines, report, ...part);
  /** For each `[` before this place that is open, whether it is an image's. */
  let open = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\\') {
      i += 2;
    } else if (c === '`') {
      const run = /`+/y;
      run.lastIndex = i;
      const [{ length }] = run.exec(text);
      // Closed by a run of the same length, or text.
      const end = i + length;
      const close = new RegExp(`(?<!\`)\`{${length}}(?!\`)`).exec(
        text.slice(end),
      );
      if (close) found('code', i, end + close.index + length);
      i = close ? end + close.index + length : end;
    } else if (c === '<') {
      AUTOLINK.lastIndex = TAG.lastIndex = i;
      const part = AUTOLINK.exec(text) ?? TAG.exec(text);
      // A footnote right under a line of a tight list item ends its paragraph.
      if (part?.[0].startsWith('<!--') && HOLDS_NOTE.test(part[0])) {
        i += 1;
        continue;
      }
      if (part) found('html', i, i + part[0].length);
      if (part?.[0].startsWith('<!--')) {
        found('comment', i, i + part[0].length);
      }
      i += part ? part[0].length : 1;
    } else if (c === ']') {
      TARGET.lastIndex = RESOURCE.lastIndex = i;
      const isOpen = open.length > 0;
      const isImage = open.pop();
      const rest = isOpen && RESOURCE.exec(text);
      // No link holds another: what is open around this one is none.
      if (rest && !isImage) open = open.filter(Boolean);
      // An address that begins as a comment does is the address all the same.
      const [before] = (rest && /^\]\(\s*(?=<!--)/.exec(rest[0])) || [];
      if (before) found('address', i + before.length, i + before.length + 4);
      i += (rest || TARGET.exec(text))?.[0].length ?? 1;
    } else {
      if (c === '[') open.push(text[i - 1] === '!');
      i += 1;
    }
  }
}

/**
 * A page with the tabs of a definition, after its colon or at the end of a
 * line, as the spaces the website takes them for. Marked takes only a space.
 * By hand as well, for the same reason.
 */
function definitionTabs(text) {
  return text.replace(/.+/g, (line) => {
    if (!line.includes('\t')) return line;
    const end = endOf(line);
    const colon = line.indexOf(']:');
    const from = colon === -1 ? end : Math.min(end, colon);
    return line.slice(0, from) + line.slice(from).replaceAll('\t', ' ');
  });
}

/** `walk` over a whole page. Throws where marked does. */
function walkPage(md, report) {
  // A div the exporter wrote for an alert is a border between blocks.
  const text = definitionTabs(
    md.replace(/^:::.*$/gm, (line) => ' '.repeat(line.length)),
  );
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
 * The blocks of one kind of a page, wherever they stand, each as its lines.
 *
 * @param {string} md
 * @param {'definition'|'heading'|'table'} kind
 * @returns {{from: number, to: number}[][]} Each line less what a quote or a
 *   list puts before it, in the order of the page. None of a page that cannot be
 *   read.
 */
function blocksOf(md, kind) {
  const found = [];
  try {
    walkPage(md, (each, from, to, isPart) => {
      if (each !== kind) return;
      if (!isPart) found.push([]);
      found.at(-1).push({ from, to });
    });
  } catch {
    return [];
  }
  return found;
}

/**
 * The link reference definitions of a page: the address may be on the line
 * after the label, and the title on the one after that.
 */
const definitionsIn = (md) =>
  md.includes(']:') ? blocksOf(md, 'definition') : [];

/**
 * The headings of a page: one line that starts with `#`, or lines of text with
 * a line of `=` or `-` under them, which is the last of its lines.
 */
const headingsIn = (md) =>
  /#|^[ \t>]*(?:=+|-+)[ \t]*$/m.test(md) ? blocksOf(md, 'heading') : [];

/** The tables of a page: a line of cells, a line of `-` under it and the rest. */
const tablesIn = (md) =>
  /^[ \t>|:-]*-[ \t|:-]*$/m.test(md) ? blocksOf(md, 'table') : [];

/** A comment by its look: only one at the margin runs over a blank line. */
const COMMENT =
  /(?<=^ {0,3})<!--[\s\S]*?-->|<!--(?:(?!<!--|\n[ \t>]*\n)[\s\S])*?-->/gm;

/** What starts a quote, a list item or a footnote, and a line that is a rule. */
const OPENS = /^ {0,3}(?:>|(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)|\[\^[^\]\s]+\]:)/;
const RULE = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/;

/**
 * Whether a line ends a comment that a quote, a list item or a footnote left
 * open: one that is not in them all and starts one of its own. Any other line
 * the website reads on as more of the comment.
 *
 * @param {string} text - The line as it stands in the page.
 * @param {('quote'|number)[]} held - What the comment is in, from the outside
 *   in: a quote, or the columns that the text of an item or a note starts at.
 */
function endsOpenComment(text, held) {
  let rest = text;
  for (const each of held) {
    if (isBlank(rest)) return false;
    const marker =
      each === 'quote'
        ? QUOTE.exec(rest)?.[0].length
        : width(rest.slice(0, indent(rest))) >= each && each;
    if (!marker) return OPENS.test(rest) && !RULE.test(rest);
    rest = each === 'quote' ? rest.slice(marker) : unindented(rest, marker);
  }
  return false;
}

/** A line without the first columns of its indentation. */
function unindented(text, columns) {
  let at = 0;
  while (width(text.slice(0, at)) < columns) at += 1;
  return text.slice(at);
}

/**
 * Where the website ends a comment that starts a block of HTML and that the
 * block leaves open. Docusaurus reads a comment with a plugin of its own
 * (`markdown.mdx1Compat.comments`, which is on), and that one does not end with
 * the quote, the list item or the footnote the comment starts in: it reads on
 * to the first `-->`, over empty lines and over lines outside them. Only a line
 * that starts a quote, an item or a footnote of its own stops it, and then, or
 * with no `-->` to come, the comment ends with its block after all, as in any
 * markdown.
 *
 * @param {string} md
 * @param {number} from - Where the block ends.
 * @param {object} line - The first line of the block, from `walk`.
 * @returns {number} Behind the `-->`, or -1 where it ends with the block. The
 *   end of the page for one at its margin that nothing closes: a second comment
 *   on the line of a first, which is where its block ended.
 */
function runsTo(md, from, line) {
  const held = [];
  for (let each = line; each?.held !== undefined; each = each.up) {
    held.unshift(each.held);
  }
  let at = md.indexOf('\n', from);
  while (at !== -1) {
    const next = md.indexOf('\n', at + 1);
    const text = md.slice(at + 1, next === -1 ? md.length : next);
    if (endsOpenComment(text.replace(/\r$/, ''), held)) return -1;
    const end = text.indexOf('-->');
    if (end !== -1) return at + 1 + end + 3;
    at = next;
  }
  // At the margin of the page nothing ends it.
  return held.length === 0 ? md.length : -1;
}

/** Whether a page has the label a footnote starts with once more. */
const isReferredTo = (md, note) =>
  md.toLowerCase().split(/^[^\]]*\]/.exec(note)[0].toLowerCase()).length > 2;

/**
 * The comments of a page, wherever they stand, each from its start to its end. A
 * `<!--` that opens none is not among them. A list item, a quote or a footnote
 * with nothing else in it goes as a whole, with its marker (`isBlock`), but for
 * a footnote the page refers to. One in a quote is `isQuoted`.
 *
 * In a page that cannot be read they are found by their look, since a note its
 * author hid is not to come out for that.
 *
 * @param {string} md
 * @returns {{from: number, to: number, isBlock?: boolean, isQuoted?: boolean}[]}
 *   In the order of the page, none within another.
 */
function commentsIn(md) {
  if (!md.includes('<!--')) return [];
  const found = [];
  const quoted = new Set();
  try {
    walkPage(md, (kind, from, to, isPart, line) => {
      if (kind === 'quoted') quoted.add(from);
      if (kind === 'comment' && isPart) found.at(-1).to = to;
      else if (/^(?:comment|lead)$/.test(kind)) found.push({ from, to });
      const isBlock =
        kind === 'emptied' ||
        (kind === 'emptiedNote' && !isReferredTo(md, md.slice(from, to)));
      if (isBlock) found.push({ from, to, isBlock });
      const end = kind === 'open' ? runsTo(md, to, line) : -1;
      if (end !== -1) found.push({ from, to: end });
    });
  } catch {
    return [...maskCode(md).matchAll(COMMENT)].map(
      ({ 0: { length }, index }) => ({ from: index, to: index + length }),
    );
  }
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  // One that runs on takes along what stands in its way.
  const parts = [];
  for (const part of found) {
    const last = parts.at(-1);
    if (last && part.from < last.to) last.to = Math.max(last.to, part.to);
    else parts.push({ ...part, isQuoted: quoted.has(part.from) });
  }
  return parts;
}

/**
 * A page without what the website reads as more of a comment below the quote,
 * the list item or the footnote it starts in (`runsTo`). Pandoc ends such a
 * comment with them, as any markdown does, and would print the rest of it.
 *
 * @param {string} md
 * @returns {string}
 */
function endRunOnComments(md) {
  if (!md.includes('<!--')) return md;
  const cuts = [];
  try {
    walkPage(md, (kind, from, to, isPart, line) => {
      const end = kind === 'open' ? runsTo(md, to, line) : -1;
      if (end !== -1) cuts.push({ from: to, to: end });
    });
  } catch {
    return md;
  }
  let out = '';
  let last = 0;
  for (const { from, to } of cuts) {
    if (from < last) continue;
    // What stands behind the `-->` is text, on a line of its own.
    const isText = /^[^\n]*\S/.test(md.slice(to));
    out += md.slice(last, from) + (isText ? '\n' : '');
    last = to;
  }
  return out + md.slice(last);
}

/** The comments of a text as a browser reads them: a `--!>` ends one too. */
const BROWSER_COMMENT = /<!--(?:-?>|[\s\S]*?(?:--!?>|$))/g;

/**
 * The part of a comment to replace with an empty one, so that a browser hides
 * what the website does, or null where both read it alike.
 *
 * @param {string} text
 * @param {{from: number, to: number, runsOn?: boolean}} comment - As the
 *   website has it.
 * @param {{inTag: boolean, inNote: boolean}} where
 * @returns {{from: number, to: number, as: string}|null}
 */
function commentEdit(text, { from, to, runsOn }, { inTag, inNote }) {
  const comment = text.slice(from, to);
  if (inTag) {
    // The website has the browser's reading here, but ends it with the block.
    const open = [...comment.matchAll(BROWSER_COMMENT)].find(
      ([part]) => !/--!?>$/.test(part),
    );
    return open ? { from: from + open.index, to, as: '<!-- -->' } : null;
  }
  // What stands behind the `-->` of one that runs on is a paragraph.
  if (runsOn) return { from, to, as: '<!-- -->\n' };
  // Over an empty line in a footnote it is text to marked.
  const isSplit = inNote && /\n[ \t>]*\n/.test(comment);
  const [[first]] = comment.matchAll(BROWSER_COMMENT);
  const isAlike = first === comment && comment.endsWith('-->');
  return isAlike && !isSplit ? null : { from, to, as: '<!-- -->' };
}

/**
 * The comments a browser reads in one that its block leaves open with a `--!>`
 * in it. The website's own reader of comments wants a `-->`, so without one
 * the block is HTML there, in which the comment ends at the `--!>` and what
 * stands behind it shows. Each goes for an empty one.
 *
 * @param {string} text
 * @param {number} from
 * @param {number} to
 * @returns {{from: number, to: number, as: string}[]|null} Null for a comment
 *   with a `-->` or without a `--!>`.
 */
function browserEdits(text, from, to) {
  const comment = text.slice(from, to);
  if (comment.includes('-->') || !comment.includes('--!>')) return null;
  return [...comment.matchAll(BROWSER_COMMENT)].map(({ 0: part, index }) => ({
    from: from + index,
    to: from + index + part.length,
    as: '<!-- -->',
  }));
}

/**
 * Whether a line is in all that a comment is in (`in`), is an empty line that a
 * list item may go on behind (`blank`), or neither (`out`).
 *
 * @param {string} text - The line as it stands in the page.
 * @param {('quote'|number)[]} held - As for `endsOpenComment`.
 */
function heldBy(text, held) {
  let rest = text;
  for (const [i, each] of held.entries()) {
    if (isBlank(rest)) return held.includes('quote', i) ? 'out' : 'blank';
    const marker =
      each === 'quote'
        ? QUOTE.exec(rest)?.[0].length
        : width(rest.slice(0, indent(rest))) >= each && each;
    if (!marker) return 'out';
    rest = each === 'quote' ? rest.slice(marker) : unindented(rest, marker);
  }
  return 'in';
}

/**
 * Where a comment ends that nothing closes and that stands right under the text
 * of a quote, a list item or a footnote. The website has it in that quote or
 * item, for its own line and for every line under it that is in there too, and
 * shows what follows.
 *
 * @param {string} text
 * @param {number} from - Where the comment starts.
 * @param {object} [above] - The line of text that was read before it, from
 *   `walk`.
 * @returns {number} The end of its last line, or -1 where the line above it is
 *   not that text: no paragraph is open there, and the comment is a block of
 *   its own that hides the rest of the page.
 */
function underEnd(text, from, above) {
  const start = text.lastIndexOf('\n', from - 1) + 1;
  const before = text.lastIndexOf('\n', start - 2) + 1;
  // `walk` keeps that line from one page to the next: only one that stands
  // right above the comment, in this page, says what the comment is in.
  const isAbove =
    above !== undefined &&
    above.at >= before &&
    above.at < start &&
    text.startsWith(above.text, above.at);
  if (!isAbove) return -1;
  const held = [];
  for (let each = above; each?.held !== undefined; each = each.up) {
    held.unshift(each.held);
  }
  const lines = text.slice(from).split('\n');
  let end = from + lines[0].length;
  // Under a line that runs on outside them all, the next one does so too, and
  // is text.
  if (held.length === 0) return end;
  let at = end;
  for (const line of lines.slice(1)) {
    at += 1 + line.length;
    const where = heldBy(line, held);
    if (where === 'out') break;
    if (where === 'in') end = at;
  }
  return end;
}

/** A line below the first that starts with a tag or a fence, in a quote or not. */
const OPENS_BELOW = /\n[ \t>]*(?:<|`{3}|~{3})/;

/**
 * The comments of a page where the website has them, up to the first that
 * changes how the lines behind it read: the page is to be read again then, with
 * that comment out of the way.
 *
 * @param {string} text - With a `\n` at the end of each line.
 * @returns {{
 *   comments: {from: number, to: number, runsOn?: boolean}[],
 *   starts: {tagged: Set<number>, noted: Set<number>, under: Map, open: Map},
 *   literal: Uint8Array,
 *   again: {comment: object, isUnder: boolean, end: number}|null,
 * }|null} Null for a page that cannot be read.
 */
function readComments(text) {
  const comments = [];
  const starts = {
    tagged: new Set(),
    noted: new Set(),
    under: new Map(),
    open: new Map(),
  };
  /** 1 for each place that is code, HTML or a comment, and so no text. */
  const literal = new Uint8Array(text.length);
  try {
    walkPage(text, (kind, from, to, isPart, line) => {
      if (kind === 'comment' && isPart) comments.at(-1).to = to;
      else if (kind === 'comment') comments.push({ from, to });
      else if (kind === 'code' || kind === 'html') literal.fill(1, from, to);
      // Marked reads the link as the website does, and not with a `&lt;`.
      // So it does the definition of one, `[r]: <!-- todo -->`.
      else if (kind === 'address' || kind === 'definition') {
        literal.fill(1, from, to);
      } else if (kind === 'under') starts.under.set(from, line);
      // The comment that comes right before it.
      else if (kind === 'open') starts.open.set(comments.at(-1).from, line);
      else starts[kind]?.add(from);
      const end = kind === 'open' ? runsTo(text, to, line) : -1;
      if (end !== -1) Object.assign(comments.at(-1), { to: end, runsOn: true });
    });
  } catch {
    return null;
  }
  comments.sort((a, b) => a.from - b.from);
  let again = null;
  for (const comment of comments) {
    const { from, to, runsOn } = comment;
    const isShort =
      starts.under.has(from) && !text.slice(from, to).includes('-->');
    // Right under a quote or a list the website ends it with them.
    const end = isShort ? underEnd(text, from, starts.under.get(from)) : -1;
    // One that runs on takes the lines below its block out of the page. Where
    // one of them opens a block, a `<div>` or a fence, `walk` has read what
    // stands behind the comment as more of that block, which the website
    // never saw.
    const isOver = runsOn && OPENS_BELOW.test(text.slice(from, to));
    if (end !== -1 || isOver) {
      again = { comment, isUnder: end !== -1, end: end === -1 ? to : end };
      break;
    }
  }
  return { comments, starts, literal, again };
}

/**
 * A page whose comments a browser reads as the website does, for the HTML a push
 * makes of it. To a browser a comment ends at a `--!>` too, and one that nothing
 * closes hides the rest of the page. So one that would end elsewhere there goes
 * for an empty one: with a `--!>` in it, left open by its block, or running on
 * below its quote or its list item (`runsTo`). Canvas keeps no comment, so
 * nothing is lost with what it said. Any other stays as typed, and a `<!--` that
 * opens none on the website is written as the text it is.
 *
 * @param {string} md
 * @returns {string} As it was where it cannot be read.
 */
function closeComments(md) {
  if (!md.includes('<!--')) return md;
  const text = md.replace(/\r\n?/g, '\n');
  const read = readComments(text);
  if (!read) return md;
  const { comments, starts, literal, again } = read;
  // The page is read again once the last of them is closed, with every comment
  // before it as it goes out: one of those that nothing closes is not to end at
  // the `-->` written here.
  const until = again ? again.end : text.length;
  const edits = [];
  for (const comment of comments) {
    const { from, to } = comment;
    if (from >= until) break;
    if (again?.isUnder && again.comment === comment) {
      // But for what stands behind a `--!>` in it, as in `browserEdits`.
      const under = text.slice(from, until);
      const as = under.includes('--!>')
        ? under.replace(BROWSER_COMMENT, '<!-- -->')
        : '<!-- -->';
      literal.fill(1, from, until);
      edits.push({ from, to: until, as });
      break;
    }
    literal.fill(1, from, to);
    const inTag = starts.tagged.has(from);
    const open = inTag ? null : browserEdits(text, from, to);
    const edit =
      open ??
      commentEdit(text, comment, { inTag, inNote: starts.noted.has(from) });
    if (edit) edits.push(...[edit].flat());
  }
  for (const { 0: match, index } of text.matchAll(/\\*<!--/g)) {
    const at = index + match.length - 4;
    // An odd number of backslashes before it makes it text already.
    if (match.length % 2 === 0 && !literal[at] && at < until) {
      edits.push({ from: at, to: at + 1, as: '&lt;' });
    }
  }
  edits.sort((a, b) => a.from - b.from || b.to - a.to);
  let out = '';
  let last = 0;
  for (const { from, to, as } of edits) {
    if (from >= last) out += text.slice(last, from) + as;
    last = Math.max(last, to);
  }
  const closed = out + text.slice(last);
  return again ? closeComments(closed) : closed;
}

/**
 * A page with a comment as spaces where it has its lines to itself, and else as
 * `FILLER`: in a block of HTML an empty line would end the block, and under a
 * line of text it would end the paragraph (`isKept`).
 */
function withoutComment(text, from, to, isKept) {
  const start = text.lastIndexOf('\n', from - 1) + 1;
  const isAlone =
    !isKept &&
    /^[ \t>]*(?:[-*+]|\d+[.)])?[ \t]*$/.test(text.slice(start, from));
  const lines = text.slice(from, to).split('\n');
  const isTextBehind = /^[^\n]*\S/.test(text.slice(to));
  const out = lines.map((line, i) => {
    const isBlanked = isAlone && !(isTextBehind && i === lines.length - 1);
    if (isBlanked) return line.replace(/\S/g, ' ');
    // The `>` before a further line is that of the quote the comment is in.
    const held = i === 0 ? 0 : /^[ \t>]*/.exec(line)[0].length;
    return line.slice(0, held) + line.slice(held).replace(/\S/g, FILLER);
  });
  return text.slice(0, from) + out.join('\n') + text.slice(to);
}

/** A character of a text that is there to be read. */
const SHOWN = new RegExp(`[^\\s${FILLER}]`);

/**
 * A page without its comments, as far as the website hides them, for `validate`
 * to say what is in one and what is not.
 *
 * @param {string} md
 * @returns {{text: string, cut: {line: number, atEmptyLine: boolean}[],
 *   unclosed: {line: number, holder: string, isMoreBelow: boolean}[],
 *   asText: number[]}} The page, line for line, and the comments that ended
 *   before their `-->` with text of the page below, each by the line it starts
 *   on: a block of HTML ends at an empty line, and the comments in it do too.
 *   `unclosed` has every other comment without a `-->`, with what it hides the
 *   rest of, and whether the website shows text below that.
 *   `asText` has the lines with a `<!--` that starts no comment, which the
 *   website shows as the text it is: one behind other text, whose `-->` is not
 *   in its paragraph or its cell.
 */
function hideComments(md) {
  const none = { text: md, cut: [], unclosed: [], asText: [] };
  if (!md.includes('<!--')) return none;
  const whole = md.replace(/\r\n?/g, '\n');
  let text = whole;
  const ended = [];
  let read;
  do {
    read = readComments(text);
    if (!read) return none;
    const { comments, starts, again } = read;
    for (const { from, to } of comments) {
      if (from >= (again?.end ?? text.length)) break;
      const isUnder = again?.isUnder && again.comment.from === from;
      const end = isUnder ? again.end : to;
      const open = [...whole.slice(from, end).matchAll(BROWSER_COMMENT)].at(-1);
      const isTagged = starts.tagged.has(from);
      if (!/--!?>$/.test(open[0])) {
        const held = isUnder
          ? (starts.under.get(from).holder ?? 'line')
          : (starts.open.get(from)?.holder ?? 'page');
        const holder = isTagged ? 'block of HTML' : held;
        ended.push({ from: from + open.index, to: end, isTagged, holder });
      }
      // Right under the text of a quote or an item it leaves no empty line
      // either: the line below it is under that text still, a second such
      // comment too.
      text = withoutComment(text, from, end, isTagged || isUnder);
    }
  } while (read.again);
  const noCode = maskCode(text);
  const isMoreBelow = ({ to }) => SHOWN.test(text.slice(to).replace(TAGS, ''));
  const isCut = (comment) =>
    // One that only its quote or its list ended is cut when its `-->` is below.
    noCode.includes('-->', comment.to) ||
    (comment.isTagged && isMoreBelow(comment));
  const lineOf = ({ from }) => whole.slice(0, from).split('\n').length;
  // Every comment is out of the text by now, so a `<!--` that is left and is
  // no code, no HTML and no address starts none, as in `closeComments`.
  const asText = new Set();
  for (const { 0: match, index } of text.matchAll(/\\*<!--/g)) {
    const at = index + match.length - 4;
    // An odd number of backslashes before it is how to write it as text.
    if (match.length % 2 === 0 && !read.literal[at]) {
      asText.add(text.slice(0, at).split('\n').length);
    }
  }
  return {
    text,
    cut: ended.filter(isCut).map((comment) => ({
      line: lineOf(comment),
      atEmptyLine:
        comment.isTagged && /^\n[ \t>]*(?:\n|$)/.test(whole.slice(comment.to)),
    })),
    unclosed: ended
      .filter((comment) => !isCut(comment))
      .map((comment) => ({
        line: lineOf(comment),
        holder: comment.holder,
        isMoreBelow: isMoreBelow(comment),
      })),
    asText: [...asText],
  };
}

/** The fence that opens a block of code: up to three columns in. */
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/;

/** What closes it: the same character, as many of it or more, nothing behind. */
const closing = (fence) =>
  new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*$`);

/**
 * Where the fence opens that a page leaves open at its end, read line by line
 * with no eye for a quote, a list or a footnote: -1 when the last one is closed.
 */
function openFenceByLine(md) {
  let open = null;
  let at = 0;
  for (const whole of md.split('\n')) {
    const line = whole.replace(/\r$/, '');
    if (open) {
      if (open.closes.test(line)) open = null;
    } else {
      const [, fence] = FENCE.exec(line) ?? [];
      if (fence) open = { at, closes: closing(fence) };
    }
    at += whole.length + 1;
  }
  return open?.at ?? -1;
}

/** The HTML that no blank line ends: what opens it, what ends it, and an end. */
const RAW = [
  [UNTIL_CLOSED, CLOSES, (line) => `</${/[a-z]+/i.exec(line)[0]}>`],
  [/^ {0,3}<!--/, /-->/, () => '-->'],
  [/^ {0,3}<\?/, /\?>/, () => '?>'],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/, () => ']]>'],
  [/^ {0,3}<![A-Za-z]/, />/, () => '>'],
];

/** What ends a block of code between fences, or null when that is there. */
function endOfFence(block) {
  const lines = block.split('\n');
  const [, fence] = FENCE.exec(lines[0]) ?? [];
  if (!fence) return null;
  const isClosed =
    lines.length > 1 && closing(fence).test(lines.at(-1).trimEnd());
  return isClosed ? null : fence;
}

/** The same for a block of HTML; null too for one that ends at a blank line. */
function endOfRaw(block) {
  const [line] = block.split('\n', 1);
  const [, ends, end] = RAW.find(([opens]) => opens.test(line)) ?? [];
  return !end || ends.test(block) ? null : end(line);
}

/**
 * A page with the block closed that it leaves open at its end: one of code
 * between fences, or of the HTML that a blank line does not end, a `<pre>` or a
 * comment say. To the website such a block runs to the end of the page, which
 * is where its author sees it end. In one document with the pages after it, it
 * ran on over their headings to the first fence or the first such tag of a next
 * page, which closed it, and what that was to open was read as markdown.
 *
 * Only a block at the margin of the page: in a list item, a quote or a footnote
 * it ends with the item, the quote or the note on every reader.
 *
 * A fence too many does what one too few did, so the page gets one only where
 * two readings agree on the line that opened the block: the one of `walk`,
 * which knows what the line is in, and one line by line, which does not take
 * the fence under `[label]:` for an address, as marked does, and then the
 * fence that closes the block for one that opens it. A closing tag too many
 * opens nothing.
 *
 * @param {string} md
 * @returns {string}
 */
function closeOpenBlock(md) {
  if (!/^ {0,3}(?:`{3,}|~{3,}|<[!?a-z])/im.test(md)) return md;
  let last = null;
  try {
    walkPage(md, (kind, from, to) => {
      if (kind === 'fenced' || kind === 'raw') last = { kind, from, to };
    });
  } catch {
    return md;
  }
  if (!last || md.slice(last.to).trim() !== '') return md;
  const isRaw = last.kind === 'raw';
  if (!isRaw && last.from !== openFenceByLine(md)) return md;
  const block = md.slice(last.from, last.to);
  const end = isRaw ? endOfRaw(block) : endOfFence(block);
  return end === null ? md : `${md.trimEnd()}\n${end}`;
}

const CODE = new Set(['code']);
const CODE_AND_HTML = new Set(['code', 'html']);

/** A page with its code blanked: the blocks as spaces, a span as `FILLER`. */
const maskCode = (md) => mask(md, CODE);

/** `maskCode`, and the HTML blanked as well, and the addresses in `<…>`. */
const maskLiteral = (md) => mask(md, CODE_AND_HTML);

module.exports = {
  closeComments,
  closeOpenBlock,
  commentsIn,
  definitionTabs,
  definitionsIn,
  endRunOnComments,
  headingsIn,
  hideComments,
  maskCode,
  maskLiteral,
  tablesIn,
};
