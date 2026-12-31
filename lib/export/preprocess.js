const fs = require('fs');
const path = require('path');
const { ALERT_KIND_MAP } = require('../convert/alert-icons');
const { isSitePage } = require('../convert/course-scanner');
const { decodeSourceEntities, escapeHtml } = require('../convert/entities');
const { parseFrontmatter } = require('../convert/frontmatter');
const { htmlAddressTag } = require('../convert/html-addresses');
const { siteOnlyKind } = require('../convert/site-only-links');
const { NOT_LOCAL, diskPathOf, pathOf } = require('../paths/address');
const { assetStatus } = require('../paths/contain');
const { openable } = require('../paths/disk-names');
const { isSiteAddress } = require('../paths/site-address');
const { nameIn } = require('../paths/unicode-form');
const { normaliseText } = require('../project/hash');
const { canvasItemUrl, replaceInView } = require('../convert/link-resolver');
const { unlinkMachinePaths } = require('./machine-links');
const {
  closeOpenBlock,
  endRunOnComments,
  headingsIn,
  maskCode,
  maskLiteral,
  tablesIn,
} = require('./mask');
const {
  inlineReferences,
  parseTarget,
  replaceInlineLinks,
  unlinkTags,
} = require('./references');

/**
 * A `|` at both ends of each line of a table that has none. The website reads
 * `a` over `|---|` as the head of a table of one column, and a line of text
 * right under a table as a row of it; pandoc's reader takes a line without a
 * `|` for text, which ends the table or leaves none. One the author escaped,
 * `\\|`, is a letter of a cell to both.
 *
 * Only a table that pandoc can read as one: its head is the first line of its
 * paragraph, with an empty line or the marker of its list item before it.
 * pandoc starts no table inside a paragraph, and marked takes a line that runs
 * on from a quote for a head where the website does not.
 *
 * @param {string} md
 * @returns {string}
 */
function pipeTableLines(md) {
  let out = '';
  let last = 0;
  for (const table of tablesIn(md)) {
    const { from: head } = table[0];
    const start = md.lastIndexOf('\n', head - 1) + 1;
    const above = md.slice(md.lastIndexOf('\n', start - 2) + 1, start);
    const startsItem = /(?:[-*+]|\d{1,9}[.)])[ \t]+$/.test(
      md.slice(start, head),
    );
    if (!startsItem && /[^\s>]/.test(above)) continue;
    for (const { from, to } of table) {
      const line = md.slice(from, to);
      if (line.replace(/\\[\s\S]/g, '').includes('|')) continue;
      out += `${md.slice(last, from)}| ${line.trim()} |`;
      last = to;
    }
  }
  return out + md.slice(last);
}

/** What each marker is a kind of, by the marker in the capitals it takes. */
const ALERT_KINDS = new Map(
  Object.entries(ALERT_KIND_MAP).map(([word, kind]) => [
    word.toUpperCase(),
    kind,
  ]),
);

/**
 * Convert GFM blockquote alerts (`> [!NOTE] ...`) into pandoc fenced divs
 * (`::: {.alert .note}`). One in code or in a block of HTML is no alert, nor is
 * one whose marker is text of a heading: a line of `=` or `-` right under the
 * first text of the quote makes it all a heading, `[!NOTE]` included, and one
 * like `|---|` the head of a table, whose lines leave here with a `|` in each:
 * pandoc sees no table without. Nor is one with text of its quote above it: an
 * alert is a quote that starts with the marker, to the website and to Canvas.
 * A marker in lower case, `[!note]`, is text to both, so it is text here.
 *
 * Which markers count is not this module's answer: the table is ALERT_KIND_MAP
 * in lib/convert/alert-icons.js, where the preview site reads it too, so an
 * export and a preview of the same page recognise the same set. It lived here
 * once, which left the preview site's remark plugin importing its vocabulary
 * from the PDF export preprocessor.
 *
 * @param {string} md
 * @returns {string}
 */
function alertsToDivs(md) {
  const lines = md.split('\n');
  const out = [];
  const masked = maskLiteral(md).split('\n');
  /** Where the line starts that a block does, to how many lines that has. */
  const heights = (blocks) =>
    new Map(
      blocks.map((block) => [
        md.lastIndexOf('\n', block[0].from - 1) + 1,
        block.length,
      ]),
    );
  const headings = heights(headingsIn(md));
  const tables = heights(tablesIn(md));
  const starts = [0];
  for (const line of lines) starts.push(starts.at(-1) + line.length + 1);
  /** Whether a line of the same quote, with text in it, stands above this one. */
  const hasTextAbove = (i) => {
    for (let k = i - 1; k >= 0 && /^\s*>/.test(lines[k]); k -= 1) {
      if (lines[k].replace(/^\s*>/, '').trim() !== '') return true;
    }
    return false;
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const alertMatch =
      masked[i].includes('[!') &&
      !headings.has(starts[i]) &&
      !hasTextAbove(i) &&
      line.match(/^\s*>\s*\[!(\w+)\]\s?(.*)$/);
    if (alertMatch && tables.has(starts[i])) {
      const end = i + tables.get(starts[i]);
      for (const row of lines.slice(i, end)) {
        out.push(row.replace(/^(\s*>\s*)([^|]*?)\s*$/, '$1| $2 |'));
      }
      i = end - 1;
      continue;
    }
    if (alertMatch) {
      const kind = ALERT_KINDS.get(alertMatch[1]);
      if (!kind) {
        out.push(line);
        continue;
      }
      const body = [];
      const firstInline = alertMatch[2].trim();
      if (firstInline) body.push(firstInline);

      let j = i + 1;
      while (j < lines.length && /^\s*>/.test(lines[j])) {
        body.push(lines[j].replace(/^\s*>\s?/, ''));
        j += 1;
      }
      while (body.length && body[0].trim() === '') body.shift();
      while (body.length && body[body.length - 1].trim() === '') body.pop();

      out.push(`::: {.alert .${kind}}`);
      // A block the quote ended would take the end of the div in.
      if (body.length > 0) {
        out.push(...closeOpenBlock(body.join('\n')).split('\n'));
      }
      out.push(':::');
      i = j - 1;
      continue;
    }

    out.push(line);
  }

  return out.join('\n');
}

/** The line under the text of a heading, of `=` for the first level. */
const UNDERLINE = /^(=+|-+)[ \t]*$/;

/**
 * The text of a heading that has a line under it, on the one line that `#`
 * takes: a line break in it is a space there, or `<br>` where it shows as one.
 *
 * @param {{from: number, to: number}[]} lines - Without the underline.
 * @param {string} md
 * @param {string} masked - The page without its code and HTML, where a
 *   backslash at the end of a line is one that breaks it.
 */
function onOneLine(lines, md, masked) {
  const text = lines
    .map(({ from, to }, i) => {
      const line = md.slice(from, to).trimEnd();
      if (i === lines.length - 1) return line;
      const [, slashes] = /(\\*)$/.exec(masked.slice(from, to));
      if (slashes.length % 2 === 1) return `${line.slice(0, -1)}<br>`;
      return /\S {2,}$/.test(masked.slice(from, to))
        ? `${line}<br>`
        : `${line} `;
    })
    .join('');
  // A run of `#` at the end would close the heading and not show.
  return text.replace(/(?<=\s)#+$/, '\\$&');
}

/**
 * Shift heading levels by `by`, clamped to [1, 6]: of a line that starts with
 * `#`, and of text with a line of `=` or `-` under it, which becomes the same
 * heading with `#`, since only two levels have an underline. A line in code or
 * in a block of HTML that looks like a heading is left untouched, and so is one
 * the website reads as text.
 *
 * @param {string} md
 * @param {number} by
 * @returns {string}
 */
function shiftHeadings(md, by) {
  if (!by) return md;
  const masked = maskLiteral(md);
  const hashes = (level) => '#'.repeat(Math.max(1, Math.min(6, level + by)));
  /** Where a heading starts, to where it ends and what comes there. */
  const shifted = new Map();
  const shiftLine = (from) => {
    // The mask blanks inline code too, so a heading whose text is a code span
    // (## `void`) has nothing after its hashes there: the text is read from
    // the real line.
    const [, own] =
      /^(#{1,6})\s+\S/.exec(md.slice(from).split('\n', 1)[0]) ?? [];
    if (own) shifted.set(from, [from + own.length, hashes(own.length)]);
  };
  // At the margin nothing but code and HTML keeps such a line from being one.
  for (const { index } of masked.matchAll(/^#{1,6}\s/gm)) shiftLine(index);
  for (const lines of headingsIn(md)) {
    const [{ from }] = lines;
    const { from: under, to } = lines.at(-1);
    const [, line] = UNDERLINE.exec(md.slice(under, to)) ?? [];
    if (lines.length === 1 || !line) {
      shiftLine(from);
      continue;
    }
    const text = onOneLine(lines.slice(0, -1), md, masked);
    shifted.set(from, [to, `${hashes(line[0] === '=' ? 1 : 2)} ${text}`]);
  }
  let out = '';
  let last = 0;
  for (const [from, [to, text]] of [...shifted].sort(([a], [b]) => a - b)) {
    out += md.slice(last, from) + text;
    last = to;
  }
  return out + md.slice(last);
}

/**
 * Parse the inline image that starts at `start` (on its `!`), the CommonMark
 * way: an alt text with balanced brackets, then the target (parseTarget).
 *
 * A small parser rather than a markdown library: the exporter works on the
 * text and splices the result back, and only the image's own span may change.
 *
 * @param {string} md
 * @param {number} start - Index of the `!`.
 * @returns {{end: number, alt: string, dest: string, title: string|null}|null}
 *   `end` is the index after the closing `)`; null when no image starts here.
 */
function parseImageAt(md, start) {
  if (md[start] !== '!' || md[start + 1] !== '[') return null;
  let i = start + 2;

  // Alt text: brackets nest, a backslash escapes, a blank line ends it.
  let depth = 0;
  const altStart = i;
  for (; i < md.length; i += 1) {
    const c = md[i];
    if (c === '\\') {
      i += 1;
    } else if (c === '[') {
      depth += 1;
    } else if (c === ']') {
      if (depth === 0) break;
      depth -= 1;
    } else if (c === '\n' && md[i + 1] === '\n') {
      return null;
    }
  }
  if (i >= md.length) return null;
  const target = parseTarget(md, i + 1);
  return target && { ...target, alt: md.slice(altStart, i) };
}

/**
 * Let the export embed an image file of the course, and give the address to
 * write for it: its path in the project, `course/01-intro/_files/a.png`.
 *
 * Not the path pandoc opens, which starts with the author's own folders. What a
 * page's markdown holds can end up in the document, as the address pandoc's
 * Word writer puts beside every picture or, where a page breaks the image's
 * markup, as text; only page-content.lua gets the real path, through `images`.
 * With the mark of that list before it (`PageImages`), so that the filter knows
 * it from the same path written by a page.
 *
 * With `%` written as `%25`, because an address is percent-decoded when it is
 * read; a tab as `%09`, because pandoc makes spaces of every tab in its input
 * before it reads any of it; and `&` as `%26`, because `&amp;` in an address
 * is read as the `&` it stands for, also in the name of a file that has those
 * five characters in it.
 *
 * @param {string} abs - Absolute path of a file under `courseDir`.
 * @param {string} courseDir - Absolute path to course/.
 * @param {PageImages} [images] - Collects path in the project to absolute path.
 * @returns {string|null} Null for a path with a line break, which no
 *   destination can hold and which would add a line of its own to the list
 *   page-content.lua reads.
 */
function imageAddress(abs, courseDir, images) {
  if (/[\r\n]/.test(abs)) return null;
  const relative = path.relative(courseDir, abs).split(path.sep).join('/');
  const name = `course/${relative}`;
  images?.set(name, abs);
  const address = name
    .replace(/%/g, '%25')
    .replace(/\t/g, '%09')
    .replace(/&/g, '%26');
  return `${images?.mark ?? ''}${address}`;
}

/**
 * `imageAddress` as the destination of a markdown image: in angle brackets, so
 * spaces and parentheses survive.
 *
 * @returns {string|null}
 */
function embedImage(abs, courseDir, images) {
  const address = imageAddress(abs, courseDir, images);
  return address && `<${address.replace(/[\\<>]/g, (c) => `\\${c}`)}>`;
}

/**
 * Whether an image destination names a place of its own rather than one
 * relative to the page: a path from the root of a disk, in the spelling of any
 * system, or an address with a scheme (`file:`; every other is taken out
 * before). Inside `course/` or not, no other output finds a file by one.
 */
function isAbsolutePath(dest) {
  return (
    path.posix.isAbsolute(dest) ||
    path.win32.isAbsolute(dest) ||
    /^[a-z][a-z0-9+.-]*:/i.test(dest)
  );
}

/**
 * The file a page's image names by a path relative to the page.
 *
 * @param {string} dest - The address as the page has it, unescaped.
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {string} courseDir - Absolute path to course/.
 * @returns {string|null|undefined} Its absolute path; null when the export has
 *   to leave the image out, because it resolves outside `course/`, by `../` or
 *   through a symlink, or is given by an absolute path (isAbsolutePath);
 *   undefined for an address with a host or a scheme other than `file:`, and
 *   for one of nothing, which are not this pass's: page-content.lua says which
 *   of those an export takes.
 */
function imageFile(dest, relativePath, courseDir) {
  if (dest === '' || /^(\/\/[^/?]|#|(?!file:)[a-z][a-z0-9+.-]+:)/i.test(dest)) {
    return undefined;
  }
  if (isAbsolutePath(pathOf(dest).replace(/^\.\//, ''))) return null;
  // As the website reads it: Windows opens a folder for a backslash, and the
  // picture it finds there is one the website does not have (`diskPathOf`).
  const abs = path.resolve(
    courseDir,
    path.posix.dirname(relativePath),
    diskPathOf(dest),
  );
  if (assetStatus(courseDir, abs) === 'outside') return null;
  return openable(courseDir, abs);
}

/**
 * Whether an image is an unpublished item itself, a file without a wrapper,
 * which Canvas keeps closed and the website leaves out, so an export does too.
 *
 * @param {string|null|undefined} abs - From `imageFile`.
 * @param {string} courseDir
 * @param {object} [unpublished]
 * @param {(file: string) => boolean} [unpublished.hidesFile]
 * @param {Set<string>} [unpublished.hiddenImages] - Collects those it finds.
 * @returns {boolean}
 */
function hiddenImage(abs, courseDir, { hidesFile, hiddenImages } = {}) {
  if (!abs || !hidesFile) return false;
  const file = path.relative(courseDir, abs).split(path.sep).join('/');
  if (!hidesFile(file)) return false;
  hiddenImages?.add(file);
  return true;
}

/**
 * Rewrite relative image references, which each start from the page's own
 * folder, to paths from the project's, so that they still name one file when
 * the pages are joined (embedImage). An address with a host or a scheme is left
 * to page-content.lua (imageFile), and one in code or in a block of HTML, which
 * the website prints as typed, is untouched.
 *
 * The destination is parsed (parseImageAt), not split on whitespace: an
 * angle-bracketed path with a space, a filename with parentheses, a `%20`
 * escape and an optional title all come through, alt text and title intact.
 * The result goes out as `![alt](<course/…> "title")`.
 *
 * An image that is not to be embedded (imageFile) is replaced by its alt text:
 * the export publishes only the course, and `npx coursewright validate` reports
 * the reference as an error. Dropped rather than left as written, because
 * pandoc opens whatever file a path names, and noted in `images.leftOut`, for
 * the line the export says about it.
 *
 * And so is one that is an unpublished item itself, a file without a wrapper
 * (`hidesFile`): Canvas keeps it closed and the website leaves it out.
 *
 * This pass works on the text, so an image written in a way it does not parse
 * keeps its path. `images` closes that: page-content.lua takes a local image
 * only when its path is one collected there and has the list's mark, which no
 * page can write.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {string} courseDir - Absolute path to course/.
 * @param {PageImages} [images] - Collects the images written, path in the
 *   project to absolute path.
 * @param {object} [unpublished]
 * @param {(file: string) => boolean} [unpublished.hidesFile] - From
 *   lib/project/visibility.js. Without it every image of the course is taken.
 * @param {Set<string>} [unpublished.hiddenImages] - Collects what it left out,
 *   by its path under `course/`.
 * @returns {string}
 */
function rewriteImagePaths(md, relativePath, courseDir, images, unpublished) {
  // Candidate starts come from the masked view, so an image inside a
  // fence or a code span is never touched; the parse reads the real text.
  const masked = maskLiteral(md);
  let out = '';
  let last = 0;
  let from = 0;
  for (;;) {
    const start = masked.indexOf('![', from);
    if (start === -1) break;
    // `\!` is text, and the brackets after it are a link.
    const escaped = /\\+$/.exec(md.slice(0, start))?.[0].length % 2 === 1;
    const image = escaped ? null : parseImageAt(md, start);
    if (!image) {
      from = start + 2;
      continue;
    }
    from = image.end;
    const { alt, dest, title } = image;
    const abs = imageFile(dest, relativePath, courseDir);
    if (abs === undefined) continue;
    out += md.slice(last, start);
    const hidden = hiddenImage(abs, courseDir, unpublished);
    const destination = hidden
      ? null
      : abs && embedImage(abs, courseDir, images);
    if (destination === null) {
      // An unpublished image has a line of its own (`hiddenImages`).
      if (!hidden) images?.leftOut?.push({ page: relativePath, address: dest });
      out += alt;
    } else {
      // The title is read once more, by pandoc: an `&` in it is written as
      // the entity, or `&lt;` typed as `&amp;lt;` would come out as `<`.
      const titlePart =
        title == null
          ? ''
          : ` "${title.replace(/&/g, '&amp;').replace(/[\\"]/g, (c) => `\\${c}`)}"`;
      out += `![${alt}](${destination}${titlePart})`;
    }
    last = image.end;
  }
  return out + md.slice(last);
}

/** What `rewriteHtmlImages` keeps of an `<img>` besides its address. */
const IMAGE_ATTRIBUTES = ['alt', 'title', 'width', 'height'];

/**
 * Do for an image written as `<img src>` what `rewriteImagePaths` does for one
 * in markdown, and write the tag in the one form page-content.lua reads: the
 * attributes it has a use for, in double quotes, their values escaped. One that
 * is not to be embedded loses its `src`, and the filter prints its alt text.
 *
 * Runs before the passes that read brackets, which are text in an attribute
 * and so leave here as entities.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {string} courseDir - Absolute path to course/.
 * @param {PageImages} [images] - As for `rewriteImagePaths`.
 * @param {object} [unpublished] - As for `rewriteImagePaths`.
 * @returns {string}
 */
function rewriteHtmlImages(md, relativePath, courseDir, images, unpublished) {
  return replaceInView(md, maskCode(md), htmlAddressTag(), (tag) => {
    if (!/^<img(?=[\s/>])/i.test(tag)) return tag;
    const found = new Map();
    for (const [, name, double, single, bare] of tag
      .slice('<img'.length)
      .matchAll(
        /([A-Za-z_:][\w.:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g,
      )) {
      const key = name.toLowerCase();
      const value = decodeSourceEntities(double ?? single ?? bare ?? '').trim();
      // The first one counts, as in a browser.
      if (found.has(key)) continue;
      found.set(key, key === 'src' ? value : value.replace(/\s+/g, ' '));
    }
    const src = found.get('src') ?? '';
    const abs = imageFile(src, relativePath, courseDir);
    const hidden = hiddenImage(abs, courseDir, unpublished);
    const address =
      abs === undefined
        ? src
        : hidden
          ? null
          : abs && imageAddress(abs, courseDir, images);
    if (address === null && !hidden) {
      images?.leftOut?.push({ page: relativePath, address: src });
    }
    const attributes = [
      ['src', address],
      ...IMAGE_ATTRIBUTES.map((name) => [name, found.get(name)]),
    ];
    return `<img${attributes
      .filter(([, value]) => value)
      .map(([name, value]) => ` ${name}="${escapeAttribute(value)}"`)
      .join('')}>`;
  });
}

/** Escape a value of an attribute, its brackets included. */
function escapeAttribute(value) {
  return escapeHtml(value).replace(/\[/g, '&#91;').replace(/\]/g, '&#93;');
}

/**
 * Whether the path of a link, as a page in `fromDir` writes it, is a folder of
 * the course: `../`, `../02-loops/`. False without a course to look in.
 */
function isCourseFolder(courseDir, fromDir, written) {
  // An address from the root of the website is no path from the page.
  if (!courseDir || !written || isSiteAddress(written)) return false;
  const target = path.posix.normalize(path.posix.join(fromDir, written));
  if (target === '..' || target.startsWith('../')) return false;
  try {
    return (
      fs
        .statSync(openable(courseDir, path.join(courseDir, target)), {
          throwIfNoEntry: false,
        })
        ?.isDirectory() ?? false
    );
  } catch {
    // A name longer than a disk holds, for one: no folder either.
    return false;
  }
}

/**
 * Rewrite cross-item markdown links. Links whose target is included in the
 * export become internal anchors; links to items outside the export are
 * unlinked to plain text, with a footnote pointing at the Canvas URL when one
 * is known. A link to the home page of the website (`/`) or to a folder of the
 * course is unlinked too, as is one in HTML to anything only the website has.
 *
 * The footnotes are GitHub Flavored Markdown's, a marker in the text and the
 * notes at the end of the item, because the reader has no inline notes. The
 * label is the URL itself: two pages of one export that link the same item
 * then write the same note twice, and never two notes under one label.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {object} ctx
 * @param {Set<string>} ctx.includedPaths - relativePaths in this export.
 * @param {(relPath: string) => string} ctx.anchorFor - anchor id for a path.
 * @param {Map<string, {canvasType: string, canvasId: string|number}>} [ctx.linkMap]
 * @param {string|number} [ctx.courseId]
 * @param {string} [ctx.onlineLabel] - Footnote prefix for out-of-export links.
 * @param {string} [ctx.courseDir] - Where a link to a folder is looked up.
 * @returns {string}
 */
function rewriteCrossLinks(md, relativePath, ctx) {
  const currentDir = path.posix.dirname(relativePath);
  const { includedPaths, anchorFor, linkMap, courseId } = ctx;
  const onlineLabel = ctx.onlineLabel || 'Online:';
  const notes = new Map();

  // To what only the website has a page for.
  const markdown = ctx.courseDir
    ? unlinkTags(md, (address) =>
        siteOnlyKind(ctx.courseDir, relativePath, address),
      )
    : md;
  const body = replaceInlineLinks(markdown, ({ image, text, dest: href }) => {
    if (image) return undefined;
    // Same-page fragment links (`#`, `#some-heading`) reference anchors from the
    // original page that do not survive the merge, so unlink them to plain text.
    // Our own generated internal links use `#sec-...` and are produced below.
    if (href.startsWith('#')) return text;
    if (NOT_LOCAL.test(href)) return undefined;

    const pathPart = pathOf(href);
    // An `.mdx` page and the root of the website are in no export.
    if (isSitePage(pathPart) || pathPart === '/') return text;
    const target = path.posix.normalize(path.posix.join(currentDir, pathPart));
    if (!pathPart.endsWith('.md')) {
      // Nor is the page the website has for a folder of the course, and a file
      // outside `course/`, or behind a symbolic link there, is published nowhere.
      const isLost =
        isCourseFolder(ctx.courseDir, currentDir, pathPart) ||
        (ctx.courseDir &&
          assetStatus(ctx.courseDir, path.join(ctx.courseDir, target)) ===
            'outside');
      return isLost ? text : undefined;
    }

    const included = nameIn(includedPaths, target);
    if (included) return `[${text}](#${anchorFor(included)})`;

    // Target not in the export: drop the link, optionally footnote the Canvas URL.
    if (linkMap && courseId != null) {
      const entry = linkMap.get(nameIn(linkMap, target));
      const url =
        entry && canvasItemUrl(courseId, entry.canvasType, entry.canvasId);
      if (url) {
        const label = `[^online:${url}]`;
        notes.set(label, `${label}: ${onlineLabel} ${url}`);
        return `${text}${label}`;
      }
    }
    return text;
  });
  if (notes.size === 0) return body;
  // The notes are no part of a block the page leaves open.
  const own = closeOpenBlock(body).trimEnd();
  return `${own}\n\n${[...notes.values()].join('\n\n')}`;
}

/**
 * A tilde that is text in markdown, `\~` or as an entity, and what can hold one
 * that is none of that: another escape, the target of a link, a tag.
 */
const TILDE_AS_TEXT =
  /\\~|&#(?:0*126|[xX]0*7[eE]);|\\[^\n]|\]\((?:<[^>\n]*>|[^)\n]*)\)|<[A-Za-z/!][^<>\n]*>/g;

/**
 * Put an empty comment behind each tilde that is text, for the filter.
 *
 * On the website and on Canvas `~one~` is struck through as `~~two~~` is, and
 * pandoc's reader knows the second only. page-content.lua reads the first in
 * what pandoc has read, where a link, code and a paragraph are what they are,
 * and where `\~` is a `~` like any other. The comment tells it which.
 *
 * @param {string} md
 * @returns {string}
 */
function markTildes(md) {
  if (!md.includes('~') && !md.includes('&#')) return md;
  return replaceInView(md, maskLiteral(md), TILDE_AS_TEXT, (real) =>
    real === '\\~' || real.startsWith('&#') ? `${real}<!---->` : real,
  );
}

/** The start of a footnote definition. */
const NOTE_DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:/;

/**
 * The labels of the footnotes a page defines, in lower case.
 *
 * @param {string} md
 * @returns {Set<string>}
 */
function noteLabels(md) {
  // The mask blanks a code fence, so an example in one defines nothing.
  return new Set(
    maskLiteral(md)
      .split('\n')
      .map((line) => NOTE_DEFINITION.exec(line)?.[1].toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Give the footnotes of one page labels that no other page of the export has.
 *
 * The pages of an export are joined into one document, and markdown resolves a
 * label over the whole of it: with `[^1]` defined in two pages, every page got
 * the note of the first one. Nothing warns, and the document reads well, so the
 * wrong note is found by a student if at all. The labels of reference-style
 * links have the same reach, and `inlineReferences` leaves none.
 *
 * Renamed are the marker and the definition, which is safe because the label
 * is never printed, and only for a note the page itself defines.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix), the
 *   scope: no two items share one.
 * @param {Set<string>} [only] - The labels to rename, of those the page
 *   defines; all of them when left out.
 * @returns {string}
 */
function scopeNotes(md, relativePath, only) {
  const notes = noteLabels(md);
  if (only)
    for (const label of notes) if (!only.has(label)) notes.delete(label);
  if (notes.size === 0) return md;
  // Not a label in itself: no whitespace, no bracket and no backslash.
  const scope = `${relativePath.replace(
    /[\s[\]\\]/g,
    (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`,
  )}:`;
  return replaceInView(md, maskLiteral(md), /\[\^([^\]\s]+)\]/g, (real) => {
    const label = real.slice(2, -1).toLowerCase();
    return notes.has(label) ? `[^${scope}${label}]` : real;
  });
}

/**
 * An item's markdown without its frontmatter, and without a byte order mark and
 * with `\n` line endings whatever the file has.
 *
 * Every step below, and those of ./plain-markdown.js, works line by line, and
 * in JavaScript a `.` stops at a carriage return and a `$` does not match before
 * one: a heading of a CRLF page was not shifted and an alert with text on its
 * marker line was not seen. Both exports read a page through here and nowhere
 * else, so this is the one place that settles it.
 *
 * A block that cannot be read stops the export with a refusal that names the
 * file, for a file that changed after the scan: the export checks the selection
 * itself (`refuseUnreadable` in `cli/export.js`).
 *
 * @param {string} rawMd
 * @param {object} [item] - Scanner item, for its path.
 * @returns {string}
 * @throws {RefusalError}
 */
function itemBody(rawMd, item) {
  const file = item?.relativePath ? `course/${item.relativePath}` : 'An item';
  return parseFrontmatter(normaliseText(rawMd), file).content;
}

/**
 * A body without the blank lines before it and the white space after it. Not
 * `trim()`, which also takes the indentation of the first line, and four
 * spaces there are what makes a page's opening lines a code block.
 *
 * @param {string} md
 * @returns {string}
 */
function trimBlankLines(md) {
  return md.replace(/^(?:[ \t]*\n)+/, '').trimEnd();
}

/**
 * Full per-item preprocessing pipeline: strip frontmatter, scope the labels
 * of notes to the item, normalize alerts, rewrite images in HTML, write
 * reference-style links and images inline, rewrite image paths, unlink what
 * leads to a path of the machine, rewrite cross-links,
 * mark the tildes that are text, and shift headings for the target heading level.
 *
 * @param {string} rawMd - Raw file content (may include frontmatter).
 * @param {object} item - Scanner item ({ relativePath, ... }).
 * @param {object} ctx
 * @param {string} ctx.courseDir - Absolute path to course/.
 * @param {Set<string>} ctx.includedPaths
 * @param {(relPath: string) => string} ctx.anchorFor
 * @param {number} [ctx.headingShift]
 * @param {PageImages} [ctx.images] - Collects the local images the item
 *   embeds, path in the project to absolute path.
 * @param {(file: string) => boolean} [ctx.hidesFile] - Which images are left
 *   out, for being unpublished items themselves.
 * @param {Set<string>} [ctx.hiddenImages] - Collects those.
 * @param {{ page: string, address: string }[]} [ctx.machineLinks] - Collects
 *   the links that lost their target (./machine-links.js).
 * @param {Map} [ctx.linkMap]
 * @param {string|number} [ctx.courseId]
 * @returns {string} Processed markdown body.
 */
function preprocessItem(rawMd, item, ctx) {
  // A comment ends where the website ends it, before anything reads the page:
  // an image in the rest of it is no image of the document.
  let md = endRunOnComments(itemBody(rawMd, item));
  // First, on the page's own labels: the notes `rewriteCrossLinks` adds are
  // the same in every page and stay as they are.
  md = scopeNotes(md, item.relativePath);
  md = alertsToDivs(pipeTableLines(md));
  md = rewriteHtmlImages(md, item.relativePath, ctx.courseDir, ctx.images, ctx);
  md = inlineReferences(md);
  md = rewriteImagePaths(md, item.relativePath, ctx.courseDir, ctx.images, ctx);
  md = unlinkMachinePaths(md, item.relativePath, ctx.machineLinks);
  md = rewriteCrossLinks(md, item.relativePath, ctx);
  md = markTildes(md);
  md = shiftHeadings(md, ctx.headingShift || 0);
  return closeOpenBlock(trimBlankLines(md));
}

module.exports = {
  alertsToDivs,
  pipeTableLines,
  embedImage,
  parseImageAt,
  shiftHeadings,
  rewriteHtmlImages,
  rewriteImagePaths,
  rewriteCrossLinks,
  noteLabels,
  scopeNotes,
  itemBody,
  preprocessItem,
  trimBlankLines,
};
