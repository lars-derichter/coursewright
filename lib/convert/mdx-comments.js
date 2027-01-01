const { parseTarget } = require('./link-target');

/**
 * The comments that stop the build of the website in a page it reads as MDX, an
 * `.mdx` file or any page of a course with `markdown.mdx: true`. MDX has no HTML
 * comment of its own: Docusaurus reads `<!-- … -->` with a plugin
 * (`@slorber/remark-comment`), and a `<!--` that one passes by is a tag without
 * a name to MDX, "Unexpected character `!` (U+0021) before name".
 *
 * Read off builds with Docusaurus 3.10:
 *
 * - at the start of a line, in a quote or a list item too, a comment runs to its
 *   `-->`, over empty lines and between two tags alike;
 * - behind other text it has to close in its paragraph, its heading or its cell;
 * - behind a tag or a `{…}` that its line starts with it is none, closed or not,
 *   unless two `{…}` follow each other there, which makes the line a paragraph;
 * - one with nothing in it, `<!-->` or `<!---->`, is none.
 *
 * A `<!--` in code, in a `{…}`, in a tag, in the address of a link or behind a
 * backslash is text. Code by indentation is none in MDX.
 *
 * Where this reader is not sure, a comment whose quote or item ends before its
 * `-->` say, it says nothing: what it does name stops the build.
 */

/** What a line starts with before its text: the marks of a quote and an item. */
const MARKS =
  /(?:[ \t]*(?:>|[-*+](?=[ \t])|\d{1,9}[.)](?=[ \t])|\[\^[^\]\s]+\]:))*[ \t]*/y;

const SPACES = /[ \t]*/y;
const FENCE = /(`{3,}(?=[^`\n]*(?:\n|$))|~{3,})/y;
const HEADING = /#{1,6}(?=[ \t])/y;
const ESM = /(?:import|export)\b/y;
const TAG = /<\/?(?:[A-Za-z_$][\w$.:-]*)?(?=[\s/>{])/y;
const DEFINITION =
  /\[[^\]\n]+\]:[ \t]*\n?[ \t]*(?:<[^<>\n]*>|[^\s<]\S*)(?:[ \t]+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*(?=\n|$)/y;
/** A line of a table under its header, with a `|` in it. */
const DELIMITER =
  /^[ \t>]*(?=[^\n]*\|)\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
/**
 * What ends a paragraph: an empty line, an item, a heading, a fence, and a line
 * of `-`, `=`, `*` or `_` alone, which is a rule or makes a heading of it.
 */
const PARAGRAPH_END =
  /\n(?=[ \t>]*(?:\n|$|(?:[-*+]|1[.)])[ \t]+\S|#{1,6}[ \t]|`{3,}[^`\n]*(?:\n|$)|~{3,}|(?:-+|=+|\*{3,}|_{3,})[ \t]*(?:\n|$)))/g;

const matchAt = (pattern, text, at) => {
  pattern.lastIndex = at;
  return pattern.exec(text);
};

const from = (found, otherwise) => (found === -1 ? otherwise : found);

/** The index behind the `}` that closes the `{` at `at`, or `at` for none. */
function behindBraces(text, at) {
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1;
    if (text[i] === '}' && (depth -= 1) === 0) return i + 1;
  }
  return at;
}

/** The index behind the tag that starts at `at`, or `at` when none does. */
function behindTag(text, at) {
  const name = matchAt(TAG, text, at);
  if (!name) return at;
  let i = at + name[0].length;
  while (i < text.length && text[i] !== '>') {
    if (text[i] === '{') {
      const behind = behindBraces(text, i);
      if (behind === i) return at;
      i = behind;
    } else if (text[i] === '"' || text[i] === "'") {
      const close = text.indexOf(text[i], i + 1);
      if (close === -1) return at;
      i = close + 1;
    } else i += 1;
  }
  return i < text.length ? i + 1 : at;
}

/**
 * The index behind the tags and the `{…}` a line starts with, and the spaces.
 * Two `{…}` in a row start a paragraph, so such a line starts with none.
 */
function behindTags(text, at) {
  let i = at;
  let wasBraces = false;
  for (;;) {
    const isBraces = text[i] === '{';
    const behind = isBraces ? behindBraces(text, i) : behindTag(text, i);
    if (behind === i) return i;
    if (isBraces && wasBraces) return at;
    wasBraces = isBraces;
    i = behind;
    while (/[ \t]/.test(text[i] ?? '')) i += 1;
  }
}

/** The index behind a fence and its code, by the line that closes it. */
function behindFence(text, at, fence) {
  const closes = new RegExp(
    `\\n[ \\t>]*${fence[0]}{${fence.length},}[ \\t]*(?=\\n|$)`,
    'g',
  );
  closes.lastIndex = at;
  return closes.exec(text) ? closes.lastIndex : text.length;
}

/** The index behind an `import` or an `export`, which ends at an empty line. */
function behindEsm(text, at) {
  for (let end = at; ;) {
    end = from(text.indexOf('\n\n', end), text.length);
    const code = text.slice(at, end);
    const count = (one) => code.split(one).length;
    const isWhole =
      count('{') === count('}') &&
      count('(') === count(')') &&
      count('`') % 2 === 1;
    if (isWhole || end === text.length) return end;
    end += 1;
  }
}

/** Whether the line at `start` is of a table: its paragraph has the delimiter. */
function isInTable(text, start, end) {
  const before = text
    .slice(0, start)
    .split(/\n[ \t>]*\n/)
    .at(-1);
  const lines = (before + text.slice(start, end)).split('\n');
  const delimiter = lines.findIndex((line, i) => i > 0 && DELIMITER.test(line));
  const line = before.split('\n').length - 1;
  return delimiter !== -1 && line >= delimiter - 1;
}

/**
 * @param {string} body - Of a page read as MDX.
 * @returns {Array<{line: number, kind: 'open'|'inline'|'tag'|'empty'}>} Each
 *   `<!--` the build stops on, by its line: one that nothing closes, one that
 *   does not close where it has to, one behind a tag, and one with nothing in
 *   it. After one that nothing closes the rest of the page is not read.
 */
function commentsMdxStopsOn(body) {
  if (!body.includes('<!--')) return [];
  const text = body.replaceAll('\r\n', '\n');
  const stops = [];
  const stop = (at, kind) =>
    stops.push({ line: text.slice(0, at).split('\n').length, kind });
  let isLineStart = true;
  let isAfterEmpty = true;
  /** Behind a comment that started its line, where a line starts anew. */
  let isBehindComment = false;
  /** Where the paragraph, the heading or the cell ends that is being read. */
  let end = 0;
  let isTable = false;
  let i = 0;
  while (i < text.length) {
    if (isLineStart) {
      isLineStart = false;
      const isBehind = isBehindComment;
      isBehindComment = false;
      const start = i;
      // No quote and no item starts behind a comment, and no `export`.
      i += matchAt(isBehind ? SPACES : MARKS, text, i)[0].length;
      const fence = matchAt(FENCE, text, i);
      if (fence) {
        i = behindFence(text, i, fence[1]);
        continue;
      }
      if (!isBehind && isAfterEmpty && i === start && matchAt(ESM, text, i)) {
        i = behindEsm(text, i);
        continue;
      }
      const definition = matchAt(DEFINITION, text, i);
      if (definition) {
        i += definition[0].length;
        continue;
      }
      const isHeading = matchAt(HEADING, text, i) !== null;
      PARAGRAPH_END.lastIndex = i;
      const paragraph = PARAGRAPH_END.exec(text)?.index ?? text.length;
      const lineEnd = from(text.indexOf('\n', i), text.length);
      isTable =
        !isBehind &&
        !isHeading &&
        text.slice(i, lineEnd).includes('|') &&
        isInTable(text, start, paragraph);
      end = isHeading || isTable ? lineEnd : paragraph;
      const behind = behindTags(text, i);
      if (behind > i && text.startsWith('<!--', behind)) {
        stop(behind, 'tag');
        i = behind + 4;
        const close = text.indexOf('-->', i);
        if (close !== -1 && close < lineEnd) i = close + 3;
        continue;
      }
      if (!isTable && text.startsWith('<!--', i)) {
        const close = text.indexOf('-->', i + (text[i + 4] === '-' ? 5 : 4));
        if (/^<!--(?:-?>|-->)/.test(text.slice(i, i + 7)) && close === -1) {
          stop(i, 'empty');
          i += 4;
        } else if (/^<!---?>/.test(text.slice(i, i + 6))) {
          stop(i, 'empty');
          i += 4;
        } else if (close === -1) {
          stop(i, 'open');
          return stops;
        } else {
          // The plugin eats the character behind such a comment, and what
          // is behind that is read as a line is: another comment there runs
          // to its `-->` too.
          i = close + 3;
          if (i < text.length && text[i] !== '\n') i += 1;
          isLineStart = true;
          isBehindComment = true;
        }
        continue;
      }
    }
    const c = text[i];
    if (c === '\n') {
      isAfterEmpty = /^[ \t]*(?:\n|$)/.test(
        text.slice(i + 1).split('\n', 1)[0],
      );
      isLineStart = true;
      i += 1;
    } else if (c === '\\') i += text[i + 1] === '\n' ? 1 : 2;
    else if (c === '`') {
      const [run] = matchAt(/`+/y, text, i);
      const closes = new RegExp(`(?<!\`)${run}(?!\`)`, 'g');
      closes.lastIndex = i + run.length;
      const close = closes.exec(text);
      i = close && close.index < end ? closes.lastIndex : i + run.length;
    } else if (c === '{') i = Math.max(behindBraces(text, i), i + 1);
    else if (c === ']' && text[i + 1] === '(') {
      i = parseTarget(text, i + 1)?.end ?? i + 1;
    } else if (text.startsWith('<!--', i)) {
      const close = text.indexOf('-->', i + (text[i + 4] === '-' ? 5 : 4));
      const bar = isTable ? text.slice(i, end).search(/(?<!\\)\|/) : -1;
      const until = bar === -1 ? end : i + bar;
      if (/^<!---?>/.test(text.slice(i, i + 6))) stop(i, 'empty');
      else if (close === -1 || close >= until) {
        stop(i, /^<!---->/.test(text.slice(i, i + 7)) ? 'empty' : 'inline');
      } else {
        i = close + 3;
        continue;
      }
      i += 4;
    } else if (c === '<') i = Math.max(behindTag(text, i), i + 1);
    else i += 1;
  }
  return stops;
}

module.exports = { commentsMdxStopsOn };
