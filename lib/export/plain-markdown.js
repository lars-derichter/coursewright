const fs = require('fs');
const path = require('path');

const { flattenItems } = require('../convert/course-scanner');
const { getLabels } = require('../config/labels');
const { PLAYED } = require('../convert/html-addresses');
const { isWebUrl } = require('../convert/web-url');
const { replaceInView } = require('../convert/link-resolver');
const { NOT_LOCAL } = require('../paths/address');
const { fileRefUnderCourse } = require('../paths/file-ref');
const { REFERENCE_TYPES } = require('./assemble');
const { unlinkMachinePaths } = require('./machine-links');
const { closeOpenBlock, commentsIn, maskCode } = require('./mask');
const {
  itemBody,
  noteLabels,
  scopeNotes,
  shiftHeadings,
  trimBlankLines,
} = require('./preprocess');
const {
  inlineReferences,
  replaceInlineLinks,
  unlinkTags,
} = require('./references');

/**
 * The plain-markdown flavour of the export: one file a student can attach to a
 * chatbot as a study pack. It is the twin of ./assemble.js and ./preprocess.js,
 * which build the same document for pandoc.
 *
 * It is a separate module because the two documents share no output. Every
 * string emitted here differs: no fenced divs, no `{#sec-...}` anchors, no YAML
 * block, no absolute image paths, no footnotes. The pandoc pair is pinned line
 * by line by test/export/assemble.test.js and test/export/preprocess.test.js,
 * so branching it on a format flag would put those assertions at risk for a
 * format that reuses none of them. What is format-neutral is imported instead:
 * shiftHeadings, REFERENCE_TYPES, flattenItems.
 */

/**
 * Stands in for a span that was taken out, so the line pass below can tell a
 * removal from whitespace the author typed. U+FFFC (object replacement
 * character) rather than a control character: it never occurs in course prose
 * and it keeps the regexes clear of ESLint's no-control-regex.
 */
const REMOVED = '￼';

/**
 * The same for a comment in a quote, and for a list item, a quote or a footnote
 * that went with its marker: U+FFFA and U+FFFB, which no page has either.
 */
const QUOTED = '\uFFFA';
const EMPTIED = '\uFFFB';

/** Matches one removal together with the horizontal space around it. */
const REMOVED_PATTERN = new RegExp(
  `([ \\t]*)[${REMOVED}${QUOTED}${EMPTIED}]([ \\t]*)`,
  'g',
);

/** What stands before the text of a line of a quote, blanks aside. */
const quoteOf = (line) => /^[ \t>]*/.exec(line)[0].replace(/[ \t]/g, '');

/** Whether a line has nothing on it but the marker of its quote. */
const isBare = (line) => /^[ \t>]*$/.test(line);

/** Whether a line starts a list item in that quote, right under any line. */
const isItemIn = (quote, line) =>
  /^[ \t>]*(?:[-*+]|1[.)])(?:[ \t]|$)/.test(line) && quoteOf(line) === quote;

/**
 * Resolve the removals left by replaceAndTidy. A removal between words closes
 * up to a single space; a removal that was the whole line takes the line with
 * it, and with it the blank line it would otherwise have doubled, so a stripped
 * comment or image leaves no gap where it stood. A line of a quote goes with its
 * `>` in the same way. Where that, or a list item that went, kept two texts
 * apart, an empty line does so.
 *
 * @param {string} text - Markdown carrying REMOVED markers.
 * @returns {string}
 */
function collapseRemovals(text) {
  const lines = text.split('\n');
  const out = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    REMOVED_PATTERN.lastIndex = 0;
    if (!REMOVED_PATTERN.test(line)) {
      out.push(line);
      continue;
    }

    const cleaned = line
      .replace(REMOVED_PATTERN, (match, before, after) =>
        before || after ? ' ' : '',
      )
      .replace(/[ \t]+$/, '');

    const isBlock = line.includes(EMPTIED);
    const quote = isBlock || line.includes(QUOTED) ? quoteOf(cleaned) : '';
    if ((quote ? cleaned.replace(/>/g, '') : cleaned).trim() !== '') {
      out.push(cleaned);
      continue;
    }

    const above = out.at(-1) ?? '';
    const below = lines[i + 1] ?? '';
    const keepsApart = isBlock ? !isItemIn(quote, below) : Boolean(quote);
    if (keepsApart && !isBare(above) && !isBare(below)) {
      out.push(quoteOf(above) && quoteOf(below) ? cleaned : '');
    } else if (!quote) {
      // Nothing survives on this line. Drop it, and swallow the blank lines that
      // now sit against a blank line (or against the top of the document).
      if (above.trim() === '') {
        while (i + 1 < lines.length && lines[i + 1].trim() === '') i += 1;
      }
    } else if (!quoteOf(below)) {
      // The quote ends here, and no longer with an empty line.
      while (quoteOf(out.at(-1) ?? '') && isBare(out.at(-1))) out.pop();
      if (!isBare(below)) out.push('');
    } else if (isBare(above)) {
      while (quoteOf(lines[i + 1] ?? '') && isBare(lines[i + 1])) i += 1;
    }
  }

  return out.join('\n');
}

/**
 * Replace every match of `regex` outside code, an empty answer from `replacer`
 * meaning "take this out", then tidy the whitespace the removals left.
 *
 * @param {string} md
 * @param {RegExp} regex - Must have the global flag.
 * @param {(realMatch: string) => string} replacer
 * @returns {string}
 */
function replaceAndTidy(md, regex, replacer) {
  return tidy(
    replaceInView(md, maskCode(md), regex, (real) => replacer(real) || REMOVED),
  );
}

/** Tidy the whitespace that the removals in a text left. */
const tidy = (marked) =>
  marked.search(REMOVED_PATTERN) === -1 ? marked : collapseRemovals(marked);

/**
 * Strip HTML comments, single-line and multi-line alike. Comments inside code
 * survive: there they are the example, not a note.
 *
 * Authors leave notes to themselves in comments, and /lesson-module-build
 * leaves image-TODO blocks. Both are invisible in the preview and in the PDF,
 * and both are plainly visible in a raw markdown file a student uploads.
 *
 * What is one is for `commentsIn` to say, and no pattern: it ends with the quote
 * or the list item it is in, closed or not, and a `<!--` typed in a line of text
 * opens none, so nothing after it goes with it.
 *
 * @param {string} md
 * @returns {string}
 */
function stripHtmlComments(md) {
  let out = '';
  let last = 0;
  for (const { from, to, isBlock, isQuoted } of commentsIn(md)) {
    const mark = isBlock ? EMPTIED : isQuoted ? QUOTED : REMOVED;
    out += md.slice(last, from) + mark;
    last = to;
  }
  return tidy(out + md.slice(last));
}

/**
 * Replace every image, markdown or raw `<img>`, by its alt text in italics, and
 * remove the ones that have none. Images inside code are left alone.
 *
 * Every source is dropped, remote ones included: the pack is text for a
 * chatbot, not a document to render, so a path or a URL it cannot follow would
 * be noise. The alt text is the part that carries meaning into the conversation.
 *
 * A markdown image is read as markdown reads one (`replaceInlineLinks`): a
 * pattern ended `![Alt](a(b).png)` and `![Alt](a.png "a (b) c")` at the first
 * `)` and left the rest in the text.
 *
 * @param {string} md
 * @returns {string}
 */
function stripImages(md) {
  const withoutMarkdown = tidy(
    replaceInlineLinks(md, ({ image, text }) => {
      if (!image) return undefined;
      return text.trim() ? `*${text.trim()}*` : REMOVED;
    }),
  );

  return replaceAndTidy(withoutMarkdown, /<img\b[^>]*>/gi, (real) => {
    const m = real.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const alt = ((m && (m[1] ?? m[2])) || '').trim();
    return alt ? `*${alt}*` : '';
  });
}

/** A place in the page, a file on a disk, and Docusaurus's own `pathname://`. */
const NOT_FROM_A_PACK = /^(?:#|file:|pathname:)/i;

/** Whether a link can be followed from a file that left the course. */
const leadsOut = (address) =>
  NOT_LOCAL.test(address) && !NOT_FROM_A_PACK.test(address);

/**
 * Unlink every link the reader cannot follow from the pack: a `.md` target, a
 * `#fragment`, a `_files/` download, an absolute path, a file on the author's
 * own computer. They become their link text. A link with any other scheme, to
 * the web, a mail or a call, keeps its href. One written as `<a href>` has the
 * same rule: its address has the name of a page, an unpublished one too.
 *
 * No `#heading` anchors are generated in their place: a chatbot does not
 * resolve them, and GFM slugs differ per renderer, so an anchor would promise a
 * jump that nothing performs.
 *
 * @param {string} md
 * @returns {string}
 */
function unlinkLocalLinks(md) {
  // An image is no link, so this is safe to call on markdown stripImages has
  // not seen. A link with brackets in its text or a parenthesis in its target
  // is one all the same, which a pattern did not see.
  const unlinked = replaceInlineLinks(md, ({ image, text, dest }) =>
    image || leadsOut(dest) ? undefined : text,
  );
  return unlinkTags(unlinked, (address) => !leadsOut(address.trim()));
}

/**
 * Full per-item pipeline for the plain flavour: strip frontmatter, comments and
 * images, write reference-style links inline, unlink local links, those written
 * as a tag among them, and shift headings for the target level. GFM alerts are left verbatim, being readable
 * markdown already.
 *
 * Order is the point. Comments go first, so a commented-out image never becomes
 * an alt line, and before them the block a page leaves open is closed, so a
 * comment without its end goes as well; references are written inline next, so that the two passes after
 * it see every image and every link; images go before links, so an image
 * wrapped in a link does not leave `[*alt*]` behind.
 *
 * @param {string} rawMd - Raw file content (may include frontmatter).
 * @param {object} item - Scanner item, for its path.
 * @param {object} ctx
 * @param {{ page: string, address: string }[]} [ctx.machineLinks] - Collects
 *   the links that lost their target (./machine-links.js).
 * @param {number} [ctx.headingShift]
 * @returns {string} Processed markdown body.
 */
function preprocessPlainItem(rawMd, item, ctx) {
  let md = itemBody(rawMd, item);
  // Closed first: a comment the page leaves open at its end is one to the
  // website all the same, down to the last line, and no pattern sees its end.
  md = stripHtmlComments(closeOpenBlock(md));
  md = inlineReferences(md);
  md = stripImages(md);
  // The other tags stay as they are in this format, those of a player too.
  md = unlinkMachinePaths(
    md,
    item?.relativePath,
    ctx?.machineLinks,
    { a: 'href', ...PLAYED },
    { everyTag: true },
  );
  md = unlinkLocalLinks(md);
  md = shiftHeadings(md, (ctx && ctx.headingShift) || 0);
  return closeOpenBlock(trimBlankLines(md));
}

/**
 * Head the item body with its heading. The heading is always built from the
 * frontmatter title, emoji and all, because a course page carries no H1 of its
 * own: the title is the page heading in every output, Canvas and the preview
 * site included. A body that still opens with a heading therefore prints its
 * title twice, and `npx coursewright validate` reports the page. No anchor is
 * attached, unlike the pandoc flavour's prependTitleHeading.
 *
 * An empty body yields the heading alone, so a scaffolded page with nothing
 * under its frontmatter does not join into a run of blank lines.
 *
 * @param {string} body - Preprocessed markdown body.
 * @param {object} item - Scanner item.
 * @param {number} level - Target heading level for this item.
 * @returns {string}
 */
function prependTitleHeading(body, item, level) {
  const heading = `${'#'.repeat(level)} ${item.title}`;
  const trimmed = trimBlankLines(body);
  return trimmed ? `${heading}\n\n${trimmed}` : heading;
}

/**
 * Render one item at the given heading level. Pages, assignments and
 * discussions contribute their preprocessed body; the types that carry no body
 * become a heading plus the one line worth saying about them.
 *
 * @param {object} item - Scanner item, optionally carrying `rawMd`.
 * @param {number} level - Target heading level.
 * @param {number} shift - Heading shift for the body (level - 1, plus indent).
 * @param {object} ctx - { courseDir, labels? }; English labels when absent.
 * @returns {string}
 */
function renderPlainItem(item, level, shift, ctx) {
  const hashes = '#'.repeat(level);
  const labels = ctx.labels || getLabels();

  if (REFERENCE_TYPES.has(item.canvasType)) {
    return `${hashes} ${item.title}\n\n*${labels.reference.notice}*`;
  }

  if (item.canvasType === 'external_url') {
    const url = String(
      (item.frontmatter && item.frontmatter.external_url) || '',
    ).trim();
    // Bare, on its own line: a chatbot reads a URL as a URL, and there is no
    // card to put it in. A web address only, as everywhere (`isWebUrl`).
    return isWebUrl(url)
      ? `${hashes} ${item.title}\n\n${url}`
      : `${hashes} ${item.title}`;
  }

  if (item.canvasType === 'file') {
    const ref = item.frontmatter && item.frontmatter.file_ref;
    const name = ref
      ? path.posix.basename(fileRefUnderCourse(item.relativePath, ref))
      : item.file;
    // The name alone: the binary is not in the pack, and no path in it would
    // resolve from where the pack is read.
    return `${hashes} ${item.title}\n\n${labels.export.attachment} ${name}`;
  }

  const raw =
    item.rawMd != null
      ? item.rawMd
      : fs.readFileSync(path.join(ctx.courseDir, item.relativePath), 'utf8');
  const body = preprocessPlainItem(raw, item, { ...ctx, headingShift: shift });
  return prependTitleHeading(body, item, level);
}

/**
 * Build the document header: the title as H1, then the subtitle and course name
 * as one italic line, then the date. A single-item export has no title, and
 * gets no header at all, the way the pandoc path gives it no title page.
 *
 * @param {object} meta - { title?, subtitle?, course?, date? }
 * @returns {string} The header, or '' when there is no title.
 */
function buildPlainHeader(meta = {}) {
  if (!meta.title) return '';

  const parts = [`# ${meta.title}`];
  const line = [meta.subtitle, meta.course].filter(Boolean).join(' · ');
  if (line) parts.push(`*${line}*`);
  if (meta.date) parts.push(meta.date);
  return parts.join('\n\n');
}

/**
 * Assemble one plain markdown string for the whole export.
 *
 * Heading regimes are the ones buildCombinedMarkdown uses:
 *  - `course`: module title as H1, items as H2 (body shifted +1).
 *  - `flat`: items as H1 (no shift).
 *  - `bare`: one item as H1, no header.
 *
 * Subheaders (subfolders) become a heading at the item level; their children
 * are nested one level deeper via their `indent`.
 *
 * @param {Array<{moduleTitle: string, moduleFolder?: string, items: object[]}>} groups
 * @param {object} meta - { title?, subtitle?, course?, date?, lang?, regime }
 * @param {object} ctx - { courseDir, labels?, machineLinks? }
 * @returns {string}
 */
function buildPlainMarkdown(groups, meta, ctx) {
  const regime = meta.regime || 'flat';
  // A caller that has resolved the course's labels, overrides included, passes
  // them in; otherwise the document language decides.
  const labels = ctx.labels || getLabels(meta.lang);
  const fullCtx = { ...ctx, labels };
  const parts = [];

  const header = buildPlainHeader(meta);
  if (header) parts.push(header);

  if (regime === 'bare') {
    parts.push(renderPlainItem(groups[0].items[0], 1, 0, fullCtx));
    return parts.join('\n\n') + '\n';
  }

  const itemLevel = regime === 'course' ? 2 : 1;
  const baseShift = itemLevel - 1;
  const pages = [];

  for (const group of groups) {
    if (regime === 'course') parts.push(`# ${group.moduleTitle}`);

    for (const node of flattenItems(group.items)) {
      if (node.type === 'subheader') {
        parts.push(`${'#'.repeat(itemLevel)} ${node.title}`);
        continue;
      }
      const extra = node.indent || 0;
      parts.push(
        renderPlainItem(node, itemLevel + extra, baseShift + extra, fullCtx),
      );
      pages.push({ at: parts.length - 1, path: node.relativePath });
    }
  }
  scopeSharedNotes(parts, pages);

  return parts.join('\n\n') + '\n';
}

/**
 * Give a footnote that more than one page defines a label of its own in each
 * of them. The pages are joined into one file, where a label counts for the
 * whole of it: with `[^1]` defined in two pages, a reader, or the chatbot the
 * pack is for, has the note of the first page under both.
 *
 * Only those. A label one page alone defines stays as written, so a pack
 * without the clash is the pack it was.
 *
 * @param {string[]} parts - The document in pieces; changed in place.
 * @param {{ at: number, path: string }[]} pages - Which of them are items, and
 *   the path of each under `course/`, its scope (`scopeNotes`).
 */
function scopeSharedNotes(parts, pages) {
  const defined = pages.map(({ at }) => noteLabels(parts[at]));
  const count = new Map();
  for (const label of defined.flatMap((labels) => [...labels])) {
    count.set(label, (count.get(label) ?? 0) + 1);
  }
  pages.forEach(({ at, path: scope }, i) => {
    const shared = new Set([...defined[i]].filter((l) => count.get(l) > 1));
    if (shared.size > 0) parts[at] = scopeNotes(parts[at], scope, shared);
  });
}

module.exports = {
  buildPlainMarkdown,
  preprocessPlainItem,
  buildPlainHeader,
  renderPlainItem,
  prependTitleHeading,
  stripImages,
  stripHtmlComments,
  unlinkLocalLinks,
};
