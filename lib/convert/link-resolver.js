const path = require('path');

const {
  SENT,
  carriedAddresses,
  htmlAddresses,
  isRelativeAddress,
} = require('./html-addresses');
const { decodeReferences, decodeSourceEntities } = require('./entities');
const { inlineAddresses, linkDestination } = require('./link-target');
const {
  NOT_LOCAL,
  addressOf,
  diskPathOf,
  fragmentOf,
  pathOf,
} = require('../paths/address');
const { isSiteAddress } = require('../paths/site-address');
const { nameIn } = require('../paths/unicode-form');

/**
 * Canvas URL path segment per content type that has a page of its own. The
 * other kinds are addressed differently, and `canvasItemUrl` says how; none
 * of them falls back to the page shape any more. That fallback turned a link
 * to a file item into `/pages/<file id>` and a link to an external URL or
 * tool into `/pages/<module item id>`: dead links on Canvas, or worse, a link
 * to whichever page happened to have that numeric id.
 */
const CANVAS_URL_SEGMENTS = {
  page: 'pages',
  assignment: 'assignments',
  discussion: 'discussion_topics',
  quiz: 'quizzes',
};

/** The kinds that exist only as a module item, linked through that item. */
const MODULE_ITEM_KINDS = new Set(['external_url', 'external_tool']);

/**
 * Where a stored file is addressed from inside a course, as a site-root-relative
 * path: `/courses/42/files/7/preview`.
 *
 * The one place this shape is written down. It is not just how a link is built:
 * it is also the string `state.files[].canvas_url` holds and the needle pull
 * matches a Canvas HTML `<img src>` against, so a link written one way and
 * looked up another would quietly stop recognising files it had already
 * downloaded. `lib/canvas/icons.js` puts the course's base URL in front of it to
 * get an absolute one; the sync engine keeps it relative. Defined here, in the
 * conversion layer, because a link to a file item is built from it too;
 * `lib/canvas/files.js` re-exports it.
 *
 * @param {string|number} courseId
 * @param {string|number} fileId
 * @returns {string}
 */
function filePreviewPath(courseId, fileId) {
  return `/courses/${courseId}/files/${fileId}/preview`;
}

/**
 * Build the Canvas URL path a link to a synced item points at, by its kind.
 *
 * - A page, an assignment, a discussion or a quiz: its own page.
 * - A file item: the file's preview, `filePreviewPath`.
 * - An external URL or an external tool: the module item, because that is the
 *   whole of what Canvas holds for one; the id passed is its module item id.
 * - Anything else: null. There is no address to guess, and a guessed one is
 *   the dead link this used to produce.
 *
 * @param {string|number} courseId - The Canvas course ID.
 * @param {string} canvasType - The item's canvas_type.
 * @param {string|number} canvasId - Page slug for a page, module item id for
 *   the module-item kinds, the content id otherwise.
 * @returns {string|null} Canvas URL path, e.g. "/courses/42/discussion_topics/77".
 */
function canvasItemUrl(courseId, canvasType, canvasId) {
  if (canvasId == null || canvasId === '') return null;
  if (CANVAS_URL_SEGMENTS[canvasType]) {
    return `/courses/${courseId}/${CANVAS_URL_SEGMENTS[canvasType]}/${canvasId}`;
  }
  if (canvasType === 'file') return filePreviewPath(courseId, canvasId);
  if (MODULE_ITEM_KINDS.has(canvasType)) {
    return `/courses/${courseId}/modules/items/${canvasId}`;
  }
  return null;
}

/**
 * Matches the Canvas URL paths that can resolve back to a course item: the
 * content pages in CANVAS_URL_SEGMENTS, and a module item, which is how a
 * link to an external URL or tool is addressed. A file URL is matched
 * separately (`FILE_URL_PATTERN`), because most of them are embedded assets
 * rather than links to an item.
 */
const CANVAS_ITEM_URL_PATTERN = new RegExp(
  `/courses/\\d+/(?:${[...Object.values(CANVAS_URL_SEGMENTS), 'modules/items'].join('|')})/`,
);

/** A Canvas file URL in any of its forms, capturing the course and file ids. */
const FILE_URL_PATTERN = /\/courses\/(\d+)\/files\/(\d+)/;

/**
 * Build bidirectional link maps from sync data.
 *
 * The forward map keeps every row with an id, as `{canvasType, canvasId}`,
 * where `canvasId` is what `canvasItemUrl` needs for that kind. The reverse map
 * holds each item's URL, and also its module item URL, so a link someone wrote
 * in Canvas to `/modules/items/<id>` comes back as a link to the file as well.
 *
 * @param {object} syncData - The .canvas-sync.json data.
 * @returns {{ relativeToCanvas: Map<string, {canvasType: string, canvasId: string|number}>, canvasToRelative: Map<string, string> }}
 */
function buildLinkMap(syncData) {
  const courseId = syncData.course_id;
  const modules = syncData.modules || {};

  // relativePath -> { canvasType, canvasId }
  const relativeToCanvas = new Map();
  // Canvas URL path -> relativePath
  const canvasToRelative = new Map();

  for (const modData of Object.values(modules)) {
    const items = modData.items || {};
    // The path under `course/` is the key of a sync row, not a field on it.
    for (const [relativePath, itemData] of Object.entries(items)) {
      const { canvas_id, canvas_type, page_url, module_item_id } = itemData;
      if (!canvas_id || !relativePath) continue;

      // For pages, prefer the page_url slug for Canvas URLs, fall back to canvas_id
      // (Canvas accepts both slugs and numeric IDs in page URLs). The kinds
      // that are only a module item are addressed by it.
      const identifier =
        canvas_type === 'page'
          ? page_url || canvas_id
          : MODULE_ITEM_KINDS.has(canvas_type)
            ? (module_item_id ?? canvas_id)
            : canvas_id;

      relativeToCanvas.set(relativePath, {
        canvasType: canvas_type,
        canvasId: identifier,
      });

      const url = canvasItemUrl(courseId, canvas_type, identifier);
      if (url) canvasToRelative.set(url, relativePath);
      // An address with an id the file had before is one of the item as well.
      for (const id of itemData.earlier_ids ?? []) {
        const earlier = canvasItemUrl(courseId, canvas_type, id);
        if (!canvasToRelative.has(earlier)) {
          canvasToRelative.set(earlier, relativePath);
        }
      }
      if (module_item_id != null) {
        const itemUrl = `/courses/${courseId}/modules/items/${module_item_id}`;
        if (!canvasToRelative.has(itemUrl)) {
          canvasToRelative.set(itemUrl, relativePath);
        }
      }
    }
  }

  return { relativeToCanvas, canvasToRelative };
}

/**
 * Resolve a relative markdown link to a Canvas internal URL.
 *
 * @param {string} href - The href from the markdown link.
 * @param {string} currentFilePath - Relative path of the file being processed (e.g. "01-intro/01-welcome.md").
 * @param {Map} linkMap - The relativeToCanvas map.
 * @param {string|number} courseId - The Canvas course ID.
 * @returns {{ resolved: string|null, wasInternal: boolean, unlinkable?: string }} resolved URL or null if unchanged; wasInternal true if this looked like an internal .md link. An `.mdx` page is none: Canvas never has it.
 */
function resolveRelativeLink(href, currentFilePath, linkMap, courseId) {
  if (!href || NOT_LOCAL.test(href) || isSiteAddress(href)) {
    return { resolved: null, wasInternal: false };
  }

  // The place in the page goes along. A query does not: Canvas has its own.
  const pathPart = pathOf(href);
  const fragment = fragmentOf(href);

  // Only resolve links to markdown files
  if (!pathPart.endsWith('.md')) {
    return { resolved: null, wasInternal: false };
  }

  // Resolve relative to the current file's directory
  const currentDir = path.posix.dirname(currentFilePath);
  const resolved = path.posix.normalize(path.posix.join(currentDir, pathPart));

  const entry = linkMap.get(nameIn(linkMap, resolved));
  if (!entry) {
    return { resolved: null, wasInternal: true };
  }

  const canvasUrl = canvasItemUrl(courseId, entry.canvasType, entry.canvasId);
  if (!canvasUrl) {
    // Synced, and of a kind with no address a link can point at. Said apart
    // from "not created yet", so the caller can name the kind instead of
    // waiting for a second pass that cannot help.
    return {
      resolved: null,
      wasInternal: false,
      unlinkable: entry.canvasType ?? 'unknown',
    };
  }

  return { resolved: canvasUrl + fragment, wasInternal: false };
}

/**
 * Whether an href points at another site than the Canvas instance, and so is
 * not this course's to resolve. A relative href is on the instance by
 * definition. Without an `origin` to compare with, nothing is foreign, which
 * is how a caller that knows no instance has always been answered.
 *
 * @param {string} href
 * @param {string|null} [origin] - The instance's origin, e.g.
 *   `https://school.instructure.com`.
 * @returns {boolean}
 */
function isForeignHref(href, origin) {
  if (!origin || !/^(?:[a-z][a-z0-9+.-]*:)?\/\//i.test(href)) return false;
  try {
    return new URL(href, origin).origin !== origin;
  } catch {
    return true;
  }
}

/**
 * Resolve a Canvas internal URL back to a relative markdown link.
 *
 * Only the path decides which item a link means, so the host has to be
 * checked first: `/courses/42/pages/welcome` on another Canvas instance is a
 * different course's page that happens to share the numbers, and rewriting it
 * into a link to this course's file pointed the student somewhere else
 * entirely. With `origin` given, an absolute link on any other host is left as
 * Canvas has it.
 *
 * A file URL resolves too, in any of its forms (`/files/7`, `/files/7/download`,
 * `/files/7/preview`), when it is a file item's: that is how a link to a file
 * item goes up (`canvasItemUrl`), and how it has to come back.
 *
 * @param {string} href - The href from Canvas HTML.
 * @param {string} currentFilePath - Relative path of the file being written.
 * @param {Map} reverseMap - The canvasToRelative map.
 * @param {object} [options]
 * @param {string|null} [options.origin] - The Canvas instance's origin.
 * @returns {string|null} Relative markdown path or null if not an internal link.
 */
function resolveCanvasLink(href, currentFilePath, reverseMap, options = {}) {
  if (!href) return null;
  if (isForeignHref(href, options.origin)) return null;

  // Strip the domain if present (Canvas may use absolute URLs)
  let urlPath = href;
  let fragment = '';
  try {
    const url = new URL(href, 'https://placeholder.com');
    urlPath = url.pathname;
    fragment = url.hash || '';
  } catch {
    // href might already be a path — split fragment manually
    const hashIndex = urlPath.indexOf('#');
    if (hashIndex >= 0) {
      fragment = urlPath.slice(hashIndex);
      urlPath = urlPath.slice(0, hashIndex);
    }
  }

  let pathPart = urlPath;
  const fileMatch = pathPart.match(FILE_URL_PATTERN);
  if (fileMatch) {
    pathPart = filePreviewPath(fileMatch[1], fileMatch[2]);
  } else if (!CANVAS_ITEM_URL_PATTERN.test(pathPart)) {
    // Only process Canvas internal links
    return null;
  }

  const targetRelativePath = reverseMap.get(pathPart);
  if (!targetRelativePath) return null;

  // Compute relative path from current file to target
  const currentDir = path.posix.dirname(currentFilePath);
  let relative = addressOf(path.posix.relative(currentDir, targetRelativePath));

  // Ensure the path starts with ./ for same-directory or child references
  if (!relative.startsWith('.') && !relative.startsWith('/')) {
    relative = './' + relative;
  }

  return relative + fragment;
}

/**
 * A fence that opens on the line of a list marker, `- ```js` or `1. ~~~`: the
 * markers with the space after each, then the fence. Backticks further on in
 * the line make it a span of code in the item, as markdown has it.
 */
const FENCE_IN_ITEM =
  /^(\s*(?:(?:[-*+]|\d{1,9}[.)])[ \t]{1,4})+)(`{3,}(?!.*`)|~{3,})/;

/**
 * A comment that starts a line, or the text of a quote or a list item on its
 * first line: `<!--`, `> <!--`, `- <!--`.
 */
const COMMENT_OPENS = /^[ \t]*(?:>[ \t]?|(?:[-*+]|\d{1,9}[.)])[ \t]{1,4})*<!--/;

/**
 * Blank out the contents of markdown code regions so link-detection regexes
 * can't match example syntax (e.g. `[text](url)`) inside them. Both fenced code
 * blocks and inline code spans are masked. Characters are replaced with spaces
 * so the string length and line structure are preserved.
 *
 * A fence may open behind the marker of a list item (FENCE_IN_ITEM). Taken for
 * text, its closing line opened a block of its own, and the rest of the page
 * was code: no image of it was uploaded and no link in it checked or rewritten.
 * Such a fence ends where it is closed, or where its item ends, at the first
 * line that starts left of the item's text.
 *
 * A comment that starts a line outside a fence (COMMENT_OPENS) is a block of
 * HTML up to the line with its `-->`, and no block of code outlives it: a fence
 * that opens in the comment and is not closed there ends with it, where it
 * used to run on to the end of the page and take every link below the comment
 * along. One that is closed in the comment stays code, so an example that was
 * put aside keeps its links unread. A comment that nothing closes changes
 * nothing. The comment runs to its `-->` as on the website, also below the
 * quote or the item it starts in.
 *
 * @param {string} markdown - Raw markdown content.
 * @returns {string} Markdown with code-region contents replaced by spaces.
 */
function maskCodeRegions(markdown) {
  let inFence = false;
  let fenceMarker = '';
  /** Where the text of the item starts whose fence is open, or null. */
  let itemIndent = null;
  /**
   * Whether a comment that started a line is open. None starts in a fence, so
   * a fence that is open while this is true opened in the comment.
   */
  let inComment = false;
  const closeFence = () => {
    inFence = false;
    fenceMarker = '';
    itemIndent = null;
  };
  /** Spans of code in a line of text: a run of N backticks closed by a run of N. */
  const withoutSpans = (line) =>
    line.replace(/(`+)(?:.+?)\1/g, (span) => ' '.repeat(span.length));

  return markdown
    .split('\n')
    .map((line) => {
      if (!inComment && !inFence && COMMENT_OPENS.test(line)) inComment = true;
      if (inComment && line.includes('-->')) {
        // The last line of the comment: it ends a fence the comment opened,
        // and opens none.
        inComment = false;
        closeFence();
        return withoutSpans(line);
      }

      const fence = line.match(/^\s*(`{3,}|~{3,})/);

      if (
        inFence &&
        itemIndent !== null &&
        line.trim() !== '' &&
        line.search(/\S/) < itemIndent
      ) {
        closeFence();
      }

      if (inFence) {
        // Closing fence must use the same character, at least as long.
        if (
          fence &&
          fence[1][0] === fenceMarker[0] &&
          fence[1].length >= fenceMarker.length
        ) {
          closeFence();
        }
        return ' '.repeat(line.length);
      }

      if (fence) {
        inFence = true;
        fenceMarker = fence[1];
        return ' '.repeat(line.length);
      }

      const inItem = FENCE_IN_ITEM.exec(line);
      if (inItem) {
        inFence = true;
        fenceMarker = inItem[2];
        itemIndent = inItem[1].length;
        return ' '.repeat(line.length);
      }

      return withoutSpans(line);
    })
    .join('\n');
}

/**
 * Run a regex over the code-masked view of the markdown and rebuild the real
 * string, applying `replacer` only to matches that fall outside code regions.
 *
 * The rename rewrites links with it (./relink.js), and the Canvas converter the
 * `[!ATTENTION]` marker (./markdown-to-html.js). It is `maskCodeRegions` with
 * the answer put back, so it belongs next to it.
 *
 * The mask decides what counts as code, so this inherits its reach exactly:
 * fenced blocks and inline spans are protected; an indented code block is not,
 * and neither is a fence nested inside a blockquote, whose backticks the
 * detector never sees behind the `>`. A caller's pattern also has to be written
 * knowing that a masked region keeps its newlines and loses only its
 * characters, so a `\s*` in it can still walk across one and match on the far
 * side.
 *
 * @param {string} md
 * @param {RegExp} regex - Must have the global flag.
 * @param {(realMatch: string) => string} replacer
 * @returns {string}
 */
function replaceOutsideCode(md, regex, replacer) {
  return replaceInView(md, maskCodeRegions(md), regex, replacer);
}

/**
 * `replaceOutsideCode` over a masked view of the caller's own, of the same
 * length as the markdown. The exports have one that knows blocks as the website
 * does (lib/export/mask.js).
 */
function replaceInView(md, masked, regex, replacer) {
  let result = '';
  let last = 0;
  let m;
  regex.lastIndex = 0;
  while ((m = regex.exec(masked)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    result += md.slice(last, start);
    result += replacer(md.slice(start, end));
    last = end;
    if (m[0].length === 0) regex.lastIndex += 1;
  }
  result += md.slice(last);
  return result;
}

/**
 * The addresses that the images of a page take from a definition: `![plan][p]`,
 * `![p][]` and `![p]` with `[p]: _files/plan.png`. Only the parser that a push
 * makes the page with knows which label has one, and reading the page with it
 * takes far longer than looking for a definition.
 */
function imagesByReference(markdownContent) {
  if (!markdownContent.includes(']:') || !markdownContent.includes('![')) {
    return [];
  }
  // Asked for here: that file is made with this one.
  const { linksIn } = require('./site-links');
  return linksIn(markdownContent)
    .filter(({ form, image }) => form === 'reference' && image)
    .map(({ address }) => address);
}

/**
 * Scan markdown content for relative file references (images, and links to
 * anything but a page, `.md` or `.mdx`), in markdown or as an `<img src>`, a
 * `<source srcset>` or an `<a href>`.
 *
 * A pure text scan: it reads no file and decides nothing about what may be
 * published. A reference that leaves `course/` is still returned, normalised
 * to a path starting with `../` (`../../sources/x.pdf` from a module page
 * comes back as `../sources/x.pdf`), so `validate` can name it. Anything that
 * reads or uploads the file asks `assetStatus` in `lib/paths/contain.js`
 * first, which also catches a reference that stays inside on paper and leaves
 * through a symlink.
 *
 * @param {string} markdownContent - Raw markdown content.
 * @param {string} currentFilePath - Relative path of the file being processed (e.g. "01-intro/01-welcome.md").
 * @param {object} [options]
 * @param {boolean} [options.images] - Only the files the content shows as an
 *   image, and none it links to.
 * @param {boolean} [options.sources] - False leaves out a file that only a
 *   `<source srcset>` names: what a page was sent with before a push resolved
 *   those. For who asks whether a page that did not change has a file Canvas
 *   lacks.
 * @param {boolean} [options.references] - Also the file of a definition that an
 *   image uses (`![plan][p]`), which a push sends as it sends an inline one. Not
 *   of one that only links use: the website follows such a link to a page alone.
 *   `validate` has messages of its own for definitions, and does not ask.
 * @param {boolean} [options.named] - False leaves out an address that holds a
 *   named character reference other than the five an escaper writes
 *   (`caf&eacute;.png`): what a page was sent with before a push read every
 *   such name. For the same asker as `sources`.
 * @param {boolean} [options.imageSets] - False leaves out a file that only the
 *   `srcset` of an `<img>` names: what a page was sent with before a push read
 *   that attribute. For the same asker again.
 * @returns {string[]} Array of resolved relative paths (from course/) for
 *   referenced files, as the disk spells them: `my%20plan.pdf?x` on the page is
 *   `my plan.pdf` here. An address that does not start from the page
 *   (`/img/a.png`, `@site/…`) names no file of the course: `siteLinksAmong` in
 *   `site-links.js` finds those.
 */
function extractFileReferences(
  markdownContent,
  currentFilePath,
  {
    images = false,
    sources = true,
    references = false,
    named = true,
    imageSets = true,
  } = {},
) {
  const currentDir = path.posix.dirname(currentFilePath);
  const refs = new Set();
  // Up to 2.0.0-beta.1 an address was read with `decodeSourceEntities`, so one
  // that reads otherwise with every name named another file then, or none.
  const isReadLate = (typed) =>
    !named && decodeReferences(typed) !== decodeSourceEntities(typed);

  // Ignore links/images that only appear inside code blocks or inline code —
  // those are documentation examples, not real references.
  const scannable = maskCodeRegions(markdownContent);

  const add = (href) => {
    const pathPart = diskPathOf(href);
    if (!pathPart || /\.mdx?$/.test(pathPart)) return;
    refs.add(path.posix.normalize(path.posix.join(currentDir, pathPart)));
  };

  // `![alt](href)` and `[text](href)`, the address as the website reads it.
  const inMarkdown = [...inlineAddresses(scannable, markdownContent)]
    .filter(({ image }) => image || !images)
    .filter(
      ({ open, end, from = open + 1, to = end - 1 }) =>
        !isReadLate(markdownContent.slice(from, to)),
    )
    .map(({ dest }) => dest);
  if (references) inMarkdown.push(...imagesByReference(markdownContent));
  for (const href of inMarkdown) {
    if (!href || NOT_LOCAL.test(href) || isSiteAddress(href)) continue;
    add(href);
  }

  // In HTML an address can also be a route of the website, `../other-page`,
  // so there only one with an extension names a file.
  for (const found of htmlAddresses(scannable, SENT)) {
    const { element, attribute, address, typed } = found;
    if (images && element === 'a') continue;
    if (!sources && element === 'source') continue;
    if (!imageSets && element === 'img' && attribute === 'srcset') continue;
    if (isReadLate(typed)) continue;
    if (isRelativeAddress(address) && path.posix.extname(pathOf(address))) {
      add(address);
    }
  }

  return [...refs];
}

/**
 * The files a page shows or plays beside those: what the website takes along
 * and a push does not send (`carriedAddresses`), by the same rule for what in
 * HTML names a file. For who moves the files of a page with it.
 *
 * @param {string} markdownContent
 * @param {string} currentFilePath - Its path under `course/`.
 * @returns {string[]} Paths under `course/`, as `extractFileReferences` gives
 *   them.
 */
function carriedFileReferences(markdownContent, currentFilePath) {
  const currentDir = path.posix.dirname(currentFilePath);
  const refs = new Set();
  for (const { address } of carriedAddresses(
    maskCodeRegions(markdownContent),
  )) {
    const file = diskPathOf(address);
    if (!file || !isRelativeAddress(address) || !path.posix.extname(file)) {
      continue;
    }
    refs.add(path.posix.normalize(path.posix.join(currentDir, file)));
  }
  return [...refs];
}

/**
 * A run of text an address can be part of: no space, quote or bracket, and no
 * second address, which has a site of its own.
 */
const ADDRESS_TEXT =
  /[^\s"'<>()](?:(?!https?:\/\/|[,;=]\/\/|,\/)[^\s"'<>()])*/gi;

/** The characters an address is written with, by their names in HTML. */
const NAMED_REFERENCES = {
  amp: '&',
  colon: ':',
  comma: ',',
  equals: '=',
  num: '#',
  period: '.',
  quest: '?',
  semi: ';',
  sol: '/',
};

/**
 * A text with the ways undone in which an address can be spelled inside another
 * notation: escaped for JSON, as character references of HTML, or
 * percent-encoded in the query of another address. Only for characters an
 * address is made of, so that a run stays the run it was: `%20` ends none.
 */
function addressesSpelledOut(text) {
  const plain = (written, code) => {
    const character = String.fromCharCode(code);
    return /[\w/:?=&#.,;%~-]/.test(character) ? character : written;
  };
  return text
    .replace(/\\\//g, '/')
    .replace(/\\u00([0-7][0-9a-f])/gi, (all, hex) => plain(all, `0x${hex}`))
    .replace(/&#x0*([0-7]?[0-9a-f]);/gi, (all, hex) => plain(all, `0x${hex}`))
    .replace(/&#0*(\d{1,3});/g, plain)
    .replace(/&([a-z]+);/g, (all, name) => NAMED_REFERENCES[name] ?? all)
    .replace(/%([2-7][0-9a-f])/gi, (all, hex) => plain(all, `0x${hex}`));
}

/** The host name of an address with or without a scheme, or null. */
function hostNameOf(address) {
  if (!address) return null;
  try {
    return new URL(address, 'https://placeholder.invalid').hostname;
  } catch {
    return null;
  }
}

/** Where a Canvas address names a file, and the id it names it by. */
const NAMED_FILE =
  /\/files\/(\d+)(?![\w-])|\/media_attachments_iframe\/(\d+)(?![\w-])|\/files\b[^?#]*\?(?:[^#]*[&;])?preview=(\d+)/g;

/**
 * The ids of the Canvas files a text names by address, in any spelling Canvas
 * writes: with or without the course, `/preview`, `/download`, a `verifier` or
 * another query, the API address beside a link the editor made, the frame a
 * recording plays in, and a file selected in the Files area. Also where the
 * address is written inside another notation (`addressesSpelledOut`), a second
 * time over included.
 *
 * It reads the text and not the page, code examples and frontmatter included,
 * because of what it is for: a file a page may still show is one no prune
 * deletes, so an id too many costs a file that is left on Canvas and one too
 * few an image students see.
 *
 * For the same reason the site is known by its host name alone: an address
 * with `http:` or a port names the same file as far as anyone here can tell.
 *
 * @param {string} text
 * @param {object} [options]
 * @param {string|null} [options.origin] - The Canvas instance's origin. An id
 *   in an address on another host names another file, and is left out.
 * @returns {string[]}
 */
function canvasFileIdsIn(text, { origin = null } = {}) {
  const ids = new Set();
  const own = hostNameOf(origin);
  const once = addressesSpelledOut(text);
  for (const reading of new Set([text, once, addressesSpelledOut(once)])) {
    for (const [run] of reading.matchAll(ADDRESS_TEXT)) {
      if (!mayNameFile(run, own)) continue;
      for (const [, id, media, selected] of run.matchAll(NAMED_FILE)) {
        ids.add(id ?? media ?? selected);
      }
    }
  }
  return [...ids];
}

/** Whether a run of text can name a file on the Canvas instance `own`. */
function mayNameFile(run, own) {
  if (!run.includes('/files') && !run.includes('/media_attachments')) {
    return false;
  }
  const site = /(?:^|[=,;])((?:https?:)?\/\/[^/,]+)/i.exec(run);
  return !(site && own && hostNameOf(site[1]) !== own);
}

/**
 * A text with every address of a Canvas file in it as no replacement of the file
 * changes it: with the first id the file had (`firstIds` in
 * `lib/project/earlier-ids.js`) and without its `verifier`, which Canvas adds
 * and which belongs to one id. For comparing two bodies, never for writing one.
 *
 * @param {string} text
 * @param {object} options
 * @param {string|null} options.origin - As for `canvasFileIdsIn`.
 * @param {Map<string, string>} options.firstIds
 * @returns {string}
 */
function settleFileAddresses(text, { origin = null, firstIds }) {
  const own = hostNameOf(origin);
  return text.replace(ADDRESS_TEXT, (run) => {
    if (!mayNameFile(run, own)) return run;
    let named = false;
    const settled = run.replace(NAMED_FILE, (address, ...groups) => {
      const id = groups.slice(0, 3).find((each) => each !== undefined);
      named = true;
      return address.replace(/\d+$/, firstIds.get(id) ?? id);
    });
    if (!named) return run;
    return settled.replace(
      /([?&]|&amp;)verifier=[^&#]*(&amp;|&)?/g,
      (_, before, after) => (after ? before : ''),
    );
  });
}

/**
 * Build bidirectional file maps from sync data.
 *
 * @param {object} syncData - The .canvas-sync.json data.
 * @returns {{ localToCanvas: Map<string, {canvas_file_id: number, canvas_url: string}>, canvasToLocal: Map<string, string> }}
 */
function buildFileMap(syncData) {
  const files = syncData.files || {};
  const localToCanvas = new Map();
  const canvasToLocal = new Map();

  for (const [localPath, data] of Object.entries(files)) {
    localToCanvas.set(localPath, data);
    if (data.canvas_url) {
      canvasToLocal.set(data.canvas_url, localPath);
    }
    for (const id of data.earlier_ids ?? []) {
      const earlier = filePreviewPath(syncData.course_id, id);
      if (!canvasToLocal.has(earlier)) canvasToLocal.set(earlier, localPath);
    }
  }

  return { localToCanvas, canvasToLocal };
}

module.exports = {
  CANVAS_URL_SEGMENTS,
  CANVAS_ITEM_URL_PATTERN,
  FILE_URL_PATTERN,
  canvasFileIdsIn,
  canvasItemUrl,
  filePreviewPath,
  isForeignHref,
  settleFileAddresses,
  buildLinkMap,
  resolveRelativeLink,
  resolveCanvasLink,
  carriedFileReferences,
  extractFileReferences,
  linkDestination,
  maskCodeRegions,
  replaceOutsideCode,
  replaceInView,
  buildFileMap,
};
