const path = require('path');
const { ALERT_KIND_MAP } = require('../convert/alert-icons');
const { parseFrontmatter } = require('../convert/frontmatter');
const { RefusalError } = require('../errors');
const { assetStatus } = require('../paths/contain');
const {
  maskCodeRegions,
  replaceOutsideCode,
  canvasItemUrl,
} = require('../convert/link-resolver');

/**
 * Convert GFM blockquote alerts (`> [!NOTE] ...`) into pandoc fenced divs
 * (`::: {.alert .note}`). Alerts inside fenced code blocks are left untouched.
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
  let inFence = false;
  let fenceMarker = '';

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = line.match(/^\s*(`{3,}|~{3,})/);

    if (inFence) {
      out.push(line);
      if (
        fence &&
        fence[1][0] === fenceMarker[0] &&
        fence[1].length >= fenceMarker.length
      ) {
        inFence = false;
        fenceMarker = '';
      }
      continue;
    }
    if (fence) {
      inFence = true;
      fenceMarker = fence[1];
      out.push(line);
      continue;
    }

    const alertMatch = line.match(/^\s*>\s*\[!(\w+)\]\s?(.*)$/i);
    if (alertMatch) {
      const kind = ALERT_KIND_MAP[alertMatch[1].toLowerCase()];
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
      out.push(...body);
      out.push(':::');
      i = j - 1;
      continue;
    }

    out.push(line);
  }

  return out.join('\n');
}

/**
 * Shift ATX heading levels by `by`, clamped to [1, 6]. Headings inside fenced
 * code blocks are left untouched.
 *
 * @param {string} md
 * @param {number} by
 * @returns {string}
 */
function shiftHeadings(md, by) {
  if (!by) return md;
  const masked = maskCodeRegions(md).split('\n');
  const lines = md.split('\n');
  return lines
    .map((line, idx) => {
      // A heading only counts when the code-masked view still shows the hashes.
      // The mask blanks inline code too, so a heading whose text is a code span
      // (## `void`) has nothing after its hashes there: the text is read from
      // the real line.
      if (!/^#{1,6}\s/.test(masked[idx])) return line;
      const m = line.match(/^(#{1,6})(\s+)(\S.*)$/);
      if (!m) return line;
      const level = Math.max(1, Math.min(6, m[1].length + by));
      return '#'.repeat(level) + m[2] + m[3];
    })
    .join('\n');
}

/** ASCII punctuation, the characters a backslash may escape in markdown. */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

/**
 * Parse the inline image that starts at `start` (on its `!`), the CommonMark
 * way: an alt text with balanced brackets, then `(`, optional whitespace, a
 * destination, an optional title and `)`. The destination is either wrapped
 * in angle brackets, where it may hold spaces, or bare, where it ends at
 * whitespace and may hold balanced parentheses. The title is `"…"`, `'…'` or
 * `(…)`. Backslash escapes are honoured in every part and removed from the
 * destination and the title.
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
  const alt = md.slice(altStart, i);
  i += 1;
  if (md[i] !== '(') return null;
  i += 1;

  const skipSpace = () => {
    while (i < md.length && /[ \t\n]/.test(md[i])) i += 1;
  };
  const unescape = (text) =>
    text.replace(/\\(.)/g, (m, ch) => (ESCAPABLE.test(ch) ? ch : m));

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
  return { end: i + 1, alt, dest, title };
}

/**
 * Write a local file path as a pandoc image destination: in angle brackets,
 * so spaces and parentheses survive, with `%` written as `%25` because pandoc
 * percent-decodes a local path before it opens the file (a literal `pct%41.png`
 * would otherwise be looked up as `pctA.png`). Forward slashes on Windows,
 * where a backslash before punctuation would read as an escape.
 *
 * @param {string} abs - Absolute filesystem path.
 * @returns {string} The destination, angle brackets included.
 */
function pandocDestination(abs) {
  const slashed = path.sep === '\\' ? abs.replace(/\\/g, '/') : abs;
  const escaped = slashed
    .replace(/%/g, '%25')
    .replace(/[\\<>]/g, (c) => `\\${c}`);
  return `<${escaped}>`;
}

/**
 * Decode `%xx` escapes for the filesystem lookup. A malformed escape is left
 * as written, so the path is looked up literally rather than failing the run.
 */
function percentDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * Rewrite relative image references to absolute filesystem paths so a single
 * combined pandoc run (in a temp dir) can still find them. External, absolute,
 * and data: URLs are left untouched, as are references inside code.
 *
 * The destination is parsed (parseImageAt), not split on whitespace: an
 * angle-bracketed path with a space, a filename with parentheses, a `%20`
 * escape and an optional title all come through, alt text and title intact.
 * The result goes out as `![alt](<abs> "title")` (pandocDestination), so a
 * project folder with a space in its name cannot break the path either.
 *
 * An image that resolves outside `course/`, by `../` or through a symlink, is
 * replaced by its alt text: the export publishes only the course, and
 * `npx coursewright validate` reports the reference as an error. Dropped rather
 * than left as written, because a relative path pandoc cannot find from its
 * temp dir can fail the whole PDF.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {string} courseDir - Absolute path to course/.
 * @returns {string}
 */
function rewriteImagePaths(md, relativePath, courseDir) {
  const currentDir = path.posix.dirname(relativePath);
  // Candidate starts come from the code-masked view, so an image inside a
  // fence or a code span is never touched; the parse reads the real text.
  const masked = maskCodeRegions(md);
  let out = '';
  let last = 0;
  let from = 0;
  for (;;) {
    const start = masked.indexOf('![', from);
    if (start === -1) break;
    const image = parseImageAt(md, start);
    if (!image) {
      from = start + 2;
      continue;
    }
    from = image.end;
    const { alt, dest, title } = image;
    if (
      dest === '' ||
      /^(https?:\/\/|\/\/|#|mailto:|data:)/i.test(dest) ||
      dest.startsWith('/')
    )
      continue;
    const decoded = percentDecode(dest).replace(/^\.\//, '');
    const abs = path.resolve(courseDir, currentDir, decoded);
    out += md.slice(last, start);
    if (assetStatus(courseDir, abs) === 'outside') {
      out += alt;
    } else {
      const titlePart =
        title == null ? '' : ` "${title.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
      out += `![${alt}](${pandocDestination(abs)}${titlePart})`;
    }
    last = image.end;
  }
  return out + md.slice(last);
}

/**
 * Rewrite cross-item markdown links. Links whose target is included in the
 * export become internal anchors; links to items outside the export are
 * unlinked to plain text, with an inline footnote pointing at the Canvas URL
 * when one is known.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {object} ctx
 * @param {Set<string>} ctx.includedPaths - relativePaths in this export.
 * @param {(relPath: string) => string} ctx.anchorFor - anchor id for a path.
 * @param {Map<string, {canvasType: string, canvasId: string|number}>} [ctx.linkMap]
 * @param {string|number} [ctx.courseId]
 * @param {string} [ctx.onlineLabel] - Footnote prefix for out-of-export links.
 * @returns {string}
 */
function rewriteCrossLinks(md, relativePath, ctx) {
  const currentDir = path.posix.dirname(relativePath);
  const { includedPaths, anchorFor, linkMap, courseId } = ctx;
  const onlineLabel = ctx.onlineLabel || 'Online:';

  return replaceOutsideCode(md, /\[([^\]]+)\]\(([^)]+)\)/g, (real) => {
    const m = real.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (!m) return real;
    const text = m[1];
    const href = m[2];
    if (/^(https?:\/\/|\/\/|mailto:)/.test(href)) return real;
    // Same-page fragment links (`#`, `#some-heading`) reference anchors from the
    // original page that do not survive the merge, so unlink them to plain text.
    // Our own generated internal links use `#sec-...` and are produced below.
    if (href.startsWith('#')) return text;

    const hashIndex = href.indexOf('#');
    const pathPart = hashIndex >= 0 ? href.slice(0, hashIndex) : href;
    if (!pathPart.endsWith('.md')) return real;

    const target = path.posix.normalize(path.posix.join(currentDir, pathPart));

    if (includedPaths.has(target)) {
      return `[${text}](#${anchorFor(target)})`;
    }

    // Target not in the export: drop the link, optionally footnote the Canvas URL.
    if (linkMap && courseId != null) {
      const entry = linkMap.get(target);
      const url =
        entry && canvasItemUrl(courseId, entry.canvasType, entry.canvasId);
      if (url) return `${text}^[${onlineLabel} ${url}]`;
    }
    return text;
  });
}

/**
 * An item's markdown without its frontmatter.
 *
 * A block that cannot be read stops the export with a refusal that names the
 * file. Every command scans the course before it gets here, and the scanner only
 * warns about such a file, so this is where an export first has to do something
 * with it: left to the parser's own error, the run ended in a stack trace that
 * named no file.
 *
 * @param {string} rawMd
 * @param {object} [item] - Scanner item, for its path.
 * @returns {string}
 * @throws {RefusalError}
 */
function itemBody(rawMd, item) {
  const file = item?.relativePath ? `course/${item.relativePath}` : 'An item';
  try {
    return parseFrontmatter(rawMd, file).content;
  } catch (err) {
    throw err instanceof RefusalError ? err : new RefusalError(err.message);
  }
}

/**
 * Full per-item preprocessing pipeline: strip frontmatter, normalize alerts,
 * rewrite image paths and cross-links, and shift headings for the target
 * heading level.
 *
 * @param {string} rawMd - Raw file content (may include frontmatter).
 * @param {object} item - Scanner item ({ relativePath, ... }).
 * @param {object} ctx
 * @param {string} ctx.courseDir - Absolute path to course/.
 * @param {Set<string>} ctx.includedPaths
 * @param {(relPath: string) => string} ctx.anchorFor
 * @param {number} [ctx.headingShift]
 * @param {Map} [ctx.linkMap]
 * @param {string|number} [ctx.courseId]
 * @returns {string} Processed markdown body.
 */
function preprocessItem(rawMd, item, ctx) {
  let md = itemBody(rawMd, item);
  md = alertsToDivs(md);
  md = rewriteImagePaths(md, item.relativePath, ctx.courseDir);
  md = rewriteCrossLinks(md, item.relativePath, ctx);
  md = shiftHeadings(md, ctx.headingShift || 0);
  return md.trim();
}

module.exports = {
  alertsToDivs,
  pandocDestination,
  parseImageAt,
  shiftHeadings,
  rewriteImagePaths,
  rewriteCrossLinks,
  itemBody,
  preprocessItem,
};
