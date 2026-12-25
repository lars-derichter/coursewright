const path = require('path');
const { ALERT_KIND_MAP } = require('../convert/alert-icons');
const { parseFrontmatter } = require('../convert/frontmatter');
const { RefusalError } = require('../errors');
const { assetStatus } = require('../paths/contain');
const { normaliseText } = require('../project/hash');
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
 * Let the export embed an image file of the course, and give the destination to
 * write for it: its path in the project, `course/01-intro/_files/a.png`.
 *
 * Not the path pandoc opens, which starts with the author's own folders. What a
 * page's markdown holds can end up in the document, as the address pandoc's
 * Word writer puts beside every picture or, where a page breaks the image's
 * markup, as text; only page-content.lua gets the real path, through `images`.
 *
 * In angle brackets, so spaces and parentheses survive, with `%` written as
 * `%25`, because an address is percent-decoded when it is read.
 *
 * @param {string} abs - Absolute path of a file under `courseDir`.
 * @param {string} courseDir - Absolute path to course/.
 * @param {Map<string, string>} [images] - Collects path in the project to
 *   absolute path.
 * @returns {string|null} The destination, angle brackets included, or null for
 *   a path with a line break, which no destination can hold and which would
 *   add a line of its own to the list page-content.lua reads.
 */
function embedImage(abs, courseDir, images) {
  if (/[\r\n]/.test(abs)) return null;
  const relative = path.relative(courseDir, abs).split(path.sep).join('/');
  const name = `course/${relative}`;
  images?.set(name, abs);
  const escaped = name.replace(/%/g, '%25').replace(/[\\<>]/g, (c) => `\\${c}`);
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
 * Whether an image destination names a place of its own rather than one
 * relative to the page: a path from the root of a disk, in the spelling of any
 * system, or an address with a scheme (`file:`; the web's are taken out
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
 * Rewrite relative image references, which each start from the page's own
 * folder, to paths from the project's, so that they still name one file when
 * the pages are joined (embedImage). Web addresses and data: URLs are left
 * untouched, as are references inside code.
 *
 * The destination is parsed (parseImageAt), not split on whitespace: an
 * angle-bracketed path with a space, a filename with parentheses, a `%20`
 * escape and an optional title all come through, alt text and title intact.
 * The result goes out as `![alt](<course/…> "title")`.
 *
 * An image that resolves outside `course/`, by `../` or through a symlink, is
 * replaced by its alt text: the export publishes only the course, and
 * `npx coursewright validate` reports the reference as an error. So is one
 * given by an absolute path (isAbsolutePath). Dropped rather than left as
 * written, because pandoc opens whatever file a path names.
 *
 * This pass works on the text, so an image written in a way it does not parse
 * keeps its path. `images` closes that: page-content.lua takes a local image
 * only when its path is one collected there.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix).
 * @param {string} courseDir - Absolute path to course/.
 * @param {Map<string, string>} [images] - Collects the images written, path in
 *   the project to absolute path.
 * @returns {string}
 */
function rewriteImagePaths(md, relativePath, courseDir, images) {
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
    if (dest === '' || /^(https?:\/\/|\/\/[^/?]|#|data:)/i.test(dest)) continue;
    const decoded = percentDecode(dest).replace(/^\.\//, '');
    const abs = path.resolve(courseDir, currentDir, decoded);
    out += md.slice(last, start);
    const outside =
      isAbsolutePath(decoded) || assetStatus(courseDir, abs) === 'outside';
    const destination = outside ? null : embedImage(abs, courseDir, images);
    if (destination === null) {
      out += alt;
    } else {
      const titlePart =
        title == null ? '' : ` "${title.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
      out += `![${alt}](${destination}${titlePart})`;
    }
    last = image.end;
  }
  return out + md.slice(last);
}

/**
 * Rewrite cross-item markdown links. Links whose target is included in the
 * export become internal anchors; links to items outside the export are
 * unlinked to plain text, with a footnote pointing at the Canvas URL when one
 * is known.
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
 * @returns {string}
 */
function rewriteCrossLinks(md, relativePath, ctx) {
  const currentDir = path.posix.dirname(relativePath);
  const { includedPaths, anchorFor, linkMap, courseId } = ctx;
  const onlineLabel = ctx.onlineLabel || 'Online:';
  const notes = new Map();

  const body = replaceOutsideCode(md, /\[([^\]]+)\]\(([^)]+)\)/g, (real) => {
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
      if (url) {
        const label = `[^online:${url}]`;
        notes.set(label, `${label}: ${onlineLabel} ${url}`);
        return `${text}${label}`;
      }
    }
    return text;
  });
  if (notes.size === 0) return body;
  return `${body.trimEnd()}\n\n${[...notes.values()].join('\n\n')}`;
}

/** A link reference definition on one line: label, destination, title. */
const LINK_DEFINITION =
  /^ {0,3}\[((?:[^[\]\\\n]|\\.)+)\](:[ \t]*(<(?:[^<>\\\n]|\\.)*>|[^\s<]\S*)(?:[ \t]+(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\((?:[^()\\\n]|\\.)*\)))?[ \t]*)$/;

/** The start of a footnote definition. */
const NOTE_DEFINITION = /^ {0,3}\[\^([^\]\s]+)\]:/;

/** A label as markdown compares it: case and the width of its spaces aside. */
const normaliseLabel = (label) =>
  label.trim().replace(/\s+/g, ' ').toLowerCase();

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
 * Give the footnotes and the link references of one page labels that no other
 * page of the export has.
 *
 * The pages of an export are joined into one document, and markdown resolves a
 * label over the whole of it: with `[^1]` or `[docs]` defined in two pages,
 * every page got the note and the address of the first one. Nothing warns, and
 * the document reads well, so the wrong note is found by a student if at all.
 *
 * A footnote is renamed, marker and definition, which is safe because its
 * label is never printed. A link reference is pointed at a copy of its
 * definition, written under the original: `[docs]` becomes `[docs][scope:docs]`
 * and its text stays what it was. The original stays as well, for a reference
 * this pass does not read (brackets inside the text, a definition in a quote or
 * over several lines), which so resolves as it did before and never worse.
 *
 * Only a label the page itself defines is touched, so a page without a
 * definition comes back as it was.
 *
 * @param {string} md
 * @param {string} relativePath - Item path relative to course/ (posix), the
 *   scope: no two items share one.
 * @returns {string}
 */
function scopeLabels(md, relativePath) {
  const lines = md.split('\n');
  const masked = maskCodeRegions(md).split('\n');
  // Not a label in itself: no whitespace, no bracket and no backslash.
  const scope = `${relativePath.replace(
    /[\s[\]\\]/g,
    (c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`,
  )}:`;

  const notes = new Set();
  const references = new Set();
  /** Line index to label and tail, for the lines that hold a definition. */
  const definitions = new Map();
  for (let i = 0; i < lines.length; i += 1) {
    // A line of a code fence is blank in the masked view.
    if (masked[i].trim() === '') continue;
    const note = NOTE_DEFINITION.exec(lines[i]);
    if (note) {
      notes.add(note[1].toLowerCase());
      continue;
    }
    // A definition cannot interrupt a paragraph: it opens a block, or follows
    // another definition.
    const opensBlock = i === 0 || lines[i - 1].trim() === '';
    if (!opensBlock && !definitions.has(i - 1)) continue;
    const link = LINK_DEFINITION.exec(lines[i]);
    if (!link || link[1].trim() === '' || link[1].startsWith('^')) continue;
    if (!link[3].startsWith('<') && !hasBalancedParentheses(link[3])) continue;
    const label = normaliseLabel(link[1]);
    references.add(label);
    definitions.set(i, { label, tail: link[2] });
  }
  if (notes.size === 0 && references.size === 0) return md;

  let text = md;
  if (notes.size > 0) {
    text = replaceOutsideCode(text, /\[\^([^\]\s]+)\]/g, (real) => {
      const label = real.slice(2, -1).toLowerCase();
      return notes.has(label) ? `[^${scope}${label}]` : real;
    });
  }
  if (references.size === 0) return text;

  // The spans of the definition lines, which the pass over the text skips.
  const spans = [];
  let offset = 0;
  text.split('\n').forEach((line, i) => {
    if (definitions.has(i)) spans.push([offset, offset + line.length]);
    offset += line.length + 1;
  });
  const inDefinition = (index) =>
    spans.some(([start, end]) => index >= start && index < end);

  // Matched on the code-masked view, so a bracket in a code span is not one;
  // read from the real text, where that span still has its code.
  const bracket = String.raw`\[((?:[^[\]\\]|\\.)*)\]`;
  const use = new RegExp(`${bracket}(${bracket})?`, 'g');
  let result = '';
  let last = 0;
  for (const m of maskCodeRegions(text).matchAll(use)) {
    const start = m.index;
    const end = start + m[0].length;
    const first = text.slice(start + 1, start + 1 + m[1].length);
    const second =
      m[2] === undefined
        ? undefined
        : text.slice(end - 1 - m[3].length, end - 1);
    // A blank line ends a paragraph, and with it any reference.
    if (/\n[ \t]*\n/.test(m[0]) || inDefinition(start)) continue;
    if (first.startsWith('^')) continue;
    // An escaped bracket, or the label of a reference this pass cannot read.
    if (text[start - 1] === '\\' || text[start - 1] === ']') continue;
    let label;
    if (second !== undefined) {
      label = normaliseLabel(second.trim() === '' ? first : second);
    } else {
      // An inline link or a label this pass cannot read.
      if (text[end] === '(' || text[end] === '[') continue;
      const before = text.slice(text.lastIndexOf('\n', start - 1) + 1, start);
      // A definition this pass did not take for one, in a quote for instance.
      if (text[end] === ':' && /^[\s>]*$/.test(before)) continue;
      // The box of a task.
      if (/^[ xX]$/.test(first) && /^\s*(?:[-*+]|\d+[.)])\s+$/.test(before)) {
        continue;
      }
      label = normaliseLabel(first);
    }
    if (!references.has(label)) continue;
    result += `${text.slice(last, start)}[${first}][${scope}${label}]`;
    last = end;
  }
  result += text.slice(last);

  return result
    .split('\n')
    .flatMap((line, i) => {
      const definition = definitions.get(i);
      return definition
        ? [line, `[${scope}${definition.label}]${definition.tail}`]
        : [line];
    })
    .join('\n');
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
    return parseFrontmatter(normaliseText(rawMd), file).content;
  } catch (err) {
    throw err instanceof RefusalError ? err : new RefusalError(err.message);
  }
}

/**
 * Full per-item preprocessing pipeline: strip frontmatter, scope the labels
 * of notes and link references to the item, normalize alerts, rewrite image
 * paths and cross-links, and shift headings for the target heading level.
 *
 * @param {string} rawMd - Raw file content (may include frontmatter).
 * @param {object} item - Scanner item ({ relativePath, ... }).
 * @param {object} ctx
 * @param {string} ctx.courseDir - Absolute path to course/.
 * @param {Set<string>} ctx.includedPaths
 * @param {(relPath: string) => string} ctx.anchorFor
 * @param {number} [ctx.headingShift]
 * @param {Map<string, string>} [ctx.images] - Collects the local images the item
 *   embeds, path in the project to absolute path.
 * @param {Map} [ctx.linkMap]
 * @param {string|number} [ctx.courseId]
 * @returns {string} Processed markdown body.
 */
function preprocessItem(rawMd, item, ctx) {
  let md = itemBody(rawMd, item);
  // First, on the page's own labels: the notes `rewriteCrossLinks` adds are
  // the same in every page and stay as they are.
  md = scopeLabels(md, item.relativePath);
  md = alertsToDivs(md);
  md = rewriteImagePaths(md, item.relativePath, ctx.courseDir, ctx.images);
  md = rewriteCrossLinks(md, item.relativePath, ctx);
  md = shiftHeadings(md, ctx.headingShift || 0);
  return md.trim();
}

module.exports = {
  alertsToDivs,
  embedImage,
  parseImageAt,
  shiftHeadings,
  rewriteImagePaths,
  rewriteCrossLinks,
  scopeLabels,
  itemBody,
  preprocessItem,
};
