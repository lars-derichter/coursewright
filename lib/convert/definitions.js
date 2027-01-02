const { maskCodeRegions } = require('./link-resolver');
const { FOOTNOTE_LABEL, markdownTokens } = require('./markdown-tokens');

/**
 * What a page defines once for the whole of it: the address behind a label,
 * `[r]: _files/p.png` for `![p][r]`, and the text of a footnote, `[^1]: …`. For
 * the two commands that make other pages of a page, `merge-items` and
 * `split-item`: two pages can each have a definition under one label, and the
 * half of a page can use one that went to the other half.
 *
 * Read with the parser that `validate` reads a page with (`markdownTokens`), so
 * a definition is one here where it is one there. That parser has no footnotes,
 * so those are read by their lines.
 */

const lf = (body) => body.replace(/\r\n?/g, '\n');

/** The label of a definition as it is typed, in its first line. */
const TYPED_LABEL = /^ {0,3}\[((?:\\.|[^[\]\\])+)\]:/;

const eachToken = (tokens, visit) => {
  for (const token of tokens || []) {
    visit(token);
    eachToken(token.tokens, visit);
    eachToken(token.items, visit);
    if (token.type === 'table') {
      for (const cells of [token.header, ...token.rows]) {
        eachToken(cells, visit);
      }
    }
  }
};

/**
 * The definitions of links and images in a body, in the order of the page. Of
 * two with one label the first is the one a page uses.
 *
 * @param {string} body - Markdown without its frontmatter.
 * @returns {Array<{label: string, href: string, title: string|null,
 *   raw: string, line: number}>} `label` as the parser compares it (lower case,
 *   one space for any white space), `raw` as it is typed, without what a quote
 *   or a list puts before it, and `line` counted from 1 in the body.
 */
function linkDefinitions(body) {
  if (!body.includes(']:')) return [];
  const text = lf(body);
  const found = [];
  let offset = 0;
  for (const block of markdownTokens(text)) {
    eachToken([block], (token) => {
      if (token.type !== 'def') return;
      const raw = token.raw.replace(/\n+$/, '');
      const at = text.indexOf(raw.split('\n')[0], offset);
      found.push({
        label: token.tag,
        href: token.href,
        title: token.title ?? null,
        raw,
        line: text.slice(0, at < 0 ? offset : at).split('\n').length,
      });
    });
    offset += block.raw.length;
  }
  return found;
}

/**
 * Which of these definitions a body uses, when they stand behind it, or before
 * it with `first`: a definition of its own with the same label then wins or
 * loses as it would in one page.
 *
 * Each is given an address that no page has, and the parser says which of those
 * a link or an image came out with.
 *
 * @param {string} body
 * @param {ReturnType<typeof linkDefinitions>} definitions
 * @param {object} [options]
 * @param {boolean} [options.first]
 * @returns {ReturnType<typeof linkDefinitions>}
 */
function usedDefinitions(body, definitions, { first = false } = {}) {
  if (definitions.length === 0) return [];
  const mark = (index) => `cw-definition-${index}`;
  const lines = definitions
    .map(({ raw }, index) => {
      const typed = TYPED_LABEL.exec(raw)?.[1];
      return typed ? `[${typed}]: <${mark(index)}>` : '';
    })
    .join('\n');
  const text = first ? `${lines}\n\n${lf(body)}` : `${lf(body)}\n\n${lines}\n`;
  const used = new Set();
  eachToken(markdownTokens(text), (token) => {
    if (/^(?:link|image)$/.test(token.type) && token.raw.endsWith(']')) {
      used.add(token.href);
    }
  });
  return definitions.filter((_, index) => used.has(mark(index)));
}

const NOTE = new RegExp(`^ {0,3}(${FOOTNOTE_LABEL})`);
const INDENTED = /^(?: {4}|\t)/;

/**
 * The footnotes a body defines, each with every line of it: the ones right
 * under its first, and after a blank line the ones that are indented.
 *
 * @param {string} body
 * @returns {Array<{label: string, raw: string, line: number}>} `label` with
 *   its `^`, in lower case, and `line` counted from 1 in the body.
 */
function footnoteDefinitions(body) {
  if (!body.includes('[^')) return [];
  const lines = lf(body).split('\n');
  const masked = maskCodeRegions(lf(body)).split('\n');
  const isBlank = (line) => line !== undefined && line.trim() === '';
  const found = [];
  for (let at = 0; at < lines.length; at += 1) {
    const opening = NOTE.exec(masked[at] ?? '');
    if (!opening) continue;
    let end = at + 1;
    for (;;) {
      while (
        end < lines.length &&
        !isBlank(lines[end]) &&
        !NOTE.test(masked[end])
      ) {
        end += 1;
      }
      let next = end;
      while (next < lines.length && isBlank(lines[next])) next += 1;
      if (next === end || next >= lines.length || !INDENTED.test(lines[next])) {
        break;
      }
      end = next + 1;
    }
    found.push({
      label: opening[1].slice(1, -2).toLowerCase(),
      raw: lines.slice(at, end).join('\n'),
      line: at + 1,
    });
    at = end - 1;
  }
  return found;
}

/**
 * Which of these footnotes a body refers to and does not define itself.
 *
 * @param {string} body
 * @param {ReturnType<typeof footnoteDefinitions>} notes
 * @returns {ReturnType<typeof footnoteDefinitions>}
 */
function usedFootnotes(body, notes) {
  if (notes.length === 0) return [];
  const own = new Set(footnoteDefinitions(body).map(({ label }) => label));
  const masked = maskCodeRegions(lf(body));
  const referred = new Set(
    [...masked.matchAll(/\[(\^[^\]\s]+)\](?!:)/g)].map(([, label]) =>
      label.toLowerCase(),
    ),
  );
  const seen = new Set();
  return notes.filter(({ label }) => {
    if (own.has(label) || seen.has(label) || !referred.has(label)) return false;
    seen.add(label);
    return true;
  });
}

module.exports = {
  footnoteDefinitions,
  linkDefinitions,
  usedDefinitions,
  usedFootnotes,
};
