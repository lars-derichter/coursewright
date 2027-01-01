const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const { flattenItems } = require('../convert/course-scanner');
const { getLabels } = require('../config/labels');
const { slugify } = require('../convert/slug');
const { isWebUrl } = require('../convert/web-url');
const { assetStatus } = require('../paths/contain');
const { fileRefOnDisk, fileRefUnderCourse } = require('../paths/file-ref');
const { embedImage, preprocessItem, trimBlankLines } = require('./preprocess');

/**
 * The Canvas types that carry no body of their own: the item is a reference to
 * something authored and stored in Canvas (a Classic Quiz, an LTI tool), and
 * the markdown file only records that it belongs in this module. Mirrors
 * REFERENCE_TYPES in src/plugins/remark-reference-item.js, which gives the same
 * two types a body in the preview. Each name doubles as the key of its label in
 * the `cards` label group.
 */
const REFERENCE_TYPES = new Set(['quiz', 'external_tool']);

/**
 * Image formats both export engines render: typst (PDF) and Word (DOCX).
 * webp (older Word), avif and bmp (typst) are preview-only; their file items
 * keep the attachment block alone, like video and audio.
 */
const EXPORT_IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
]);

/**
 * Deterministic anchor id for an item's relativePath. Shared by assemble (which
 * injects it into the item's chapter heading) and preprocess (which rewrites
 * cross-links to `#anchor`), so a link and its target always agree.
 *
 * A letter with an accent gives its base letter. That alone would give `café`
 * and `cafe` one anchor, and a name in another script an empty one, so a path
 * that is not plain ASCII also gets a few characters of its hash.
 *
 * @param {string} relativePath - Item path relative to course/ (posix or native).
 * @returns {string}
 */
function anchorFor(relativePath) {
  const file = relativePath
    .normalize('NFC')
    .replace(/\\/g, '/')
    .replace(/\.md$/i, '');
  const parts = [slugify(file)];
  if (/[^\0-\x7f]/.test(file)) {
    const hash = crypto.createHash('sha256').update(file).digest('hex');
    parts.push(hash.slice(0, 8));
  }
  return ['sec', ...parts.filter(Boolean)].join('-');
}

/**
 * Escape a value for a double-quoted attribute of a fenced div. The reader
 * decodes HTML entities there and takes a backslash for a backslash, and a
 * line break would end the div's opening line.
 */
function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/\s+/g, ' ');
}

/**
 * A title as the text it is, in the markdown pandoc reads.
 *
 * A title is text on the website and on Canvas: `title: "The *best* way"`
 * shows its asterisks. Written into a heading as it is, pandoc read it as
 * markdown, so the export had the word in italics, made a link of
 * `[text](address)` or of a bare web address, and dropped `<T>` as a tag. A
 * backslash before each character that can start any of that keeps it text,
 * and a title without one is written as before.
 *
 * @param {string} title
 * @returns {string} On one line.
 */
function titleText(title) {
  return String(title)
    .replace(/[\\`*_[\]<>&~#@:]/g, '\\$&')
    .replace(/\bwww\./gi, (www) => `${www.slice(0, -1)}\\.`)
    .replace(/\s+/g, ' ');
}

/** Escape a value for inclusion inside a double-quoted YAML scalar. */
function escapeYaml(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/**
 * Build the pandoc YAML metadata block for the combined document. Only fields
 * that are set are emitted. `title` drives the title page in template.typ;
 * `toc` drives the generated table of contents. `labels` (a flat map of label
 * key -> display string) is what filter.lua and template.typ read so alert
 * titles and the attachment label follow the course language.
 *
 * @param {object} meta
 * @returns {string} A `---`-delimited YAML block, or '' when nothing to emit.
 */
function buildMetaBlock(meta = {}) {
  const lines = [];
  // Pandoc reads a value here as markdown too.
  for (const key of ['title', 'subtitle', 'course', 'date']) {
    if (meta[key]) lines.push(`${key}: "${escapeYaml(titleText(meta[key]))}"`);
  }
  lines.push(`lang: ${meta.lang || 'en'}`);
  if (meta.toc) lines.push('toc: true');
  if (meta.labels && Object.keys(meta.labels).length > 0) {
    lines.push('labels:');
    for (const [key, value] of Object.entries(meta.labels)) {
      lines.push(`  ${key}: "${escapeYaml(value)}"`);
    }
  }
  return `---\n${lines.join('\n')}\n---`;
}

/**
 * Head the item body with its chapter heading, carrying the chapter anchor. The
 * heading is always built from the frontmatter title, emoji and all, because a
 * course page carries no H1 of its own: the title is the page heading in every
 * output, Canvas and the preview site included. A body that still opens with a
 * heading therefore prints its title twice, and `npx coursewright validate` reports
 * the page.
 *
 * An empty body yields the heading alone, so a scaffolded page with nothing
 * under its frontmatter does not join into a run of blank lines.
 *
 * @param {string} body - Preprocessed markdown body.
 * @param {object} item - Scanner item.
 * @param {number} level - Target heading level for this item.
 * @param {string} anchor - Anchor id to attach.
 * @returns {string}
 */
function prependTitleHeading(body, item, level, anchor) {
  const heading = `${'#'.repeat(level)} ${titleText(item.title)} {#${anchor}}`;
  const trimmed = trimBlankLines(body);
  return trimmed ? `${heading}\n\n${trimmed}` : heading;
}

/**
 * Render a reference item (quiz, external tool): a chapter heading, a card
 * naming what the item is, and the notice saying it is managed in Canvas. The
 * same two facts the preview site shows, in the export's idiom.
 *
 * A tool's launch URL is worth printing in full — a reader holding the PDF can
 * type it — so it becomes the same bordered link card an external_url item
 * gets, labelled by type rather than by title (the heading already carries the
 * title). A quiz has no address this document can print: the preview builds one
 * from the Canvas host in .canvas-sync.json, which is no part of the export, and
 * a card promising a link it cannot give is worse than none. It gets the type
 * label alone, as does a tool whose launch URL is missing or is no web address
 * (`isWebUrl`).
 *
 * @param {object} item - Scanner item of a REFERENCE_TYPES canvasType.
 * @param {string} hashes - Heading hashes for the target level.
 * @param {string} anchor - Anchor id for this item.
 * @param {object} labels - Full label set (lib/config/labels.js shape).
 * @returns {string}
 */
function renderReferenceItem(item, hashes, anchor, labels) {
  const cardLabel = labels.cards[item.canvasType] || item.canvasType;
  const url =
    item.canvasType === 'external_tool'
      ? String((item.frontmatter && item.frontmatter.external_url) || '').trim()
      : '';
  const card = isWebUrl(url)
    ? `::: {.link-card title="${escapeAttr(cardLabel)}" url="${escapeAttr(url)}"}\n:::`
    : `**${cardLabel}**`;

  return (
    `${hashes} ${titleText(item.title)} {#${anchor}}\n\n` +
    `${card}\n\n` +
    `*${labels.reference.notice}*`
  );
}

/**
 * Render one item to markdown at the given heading level. Pages and assignments
 * contribute their preprocessed body; external_url and file items become a
 * chapter heading followed by a link-card / attachment div; quiz and
 * external_tool items become a reference card (see renderReferenceItem).
 *
 * @param {object} item - Scanner item, optionally carrying `rawMd`.
 * @param {number} level - Target heading level.
 * @param {number} shift - Heading shift for the body (level - 1, plus indent).
 * @param {object} ctx - Preprocess context (courseDir, includedPaths, ...),
 *   optionally carrying `labels` (a full label set); English when absent.
 * @returns {string}
 */
function renderItem(item, level, shift, ctx) {
  const anchor = anchorFor(item.relativePath);
  const hashes = '#'.repeat(level);

  if (REFERENCE_TYPES.has(item.canvasType)) {
    return renderReferenceItem(item, hashes, anchor, ctx.labels || getLabels());
  }

  if (item.canvasType === 'external_url') {
    const url = (item.frontmatter && item.frontmatter.external_url) || '';
    // Only a web address becomes a link card. Anything else leaves the
    // heading on its own, and `validate` reports it.
    if (!isWebUrl(url))
      return `${hashes} ${titleText(item.title)} {#${anchor}}`;
    return (
      `${hashes} ${titleText(item.title)} {#${anchor}}\n\n` +
      `::: {.link-card title="${escapeAttr(item.title)}" url="${escapeAttr(url)}"}\n:::`
    );
  }

  if (item.canvasType === 'file') {
    const ref = item.frontmatter && item.frontmatter.file_ref;
    const name = ref
      ? path.posix.basename(fileRefUnderCourse(item.relativePath, ref))
      : item.file;
    // An image file item embeds above its attachment block, mirroring the
    // preview's media-above-card layout. Written by embedImage, as an image of
    // a page is; empty alt so pandoc's implicit_figures never adds a caption
    // duplicating the heading. A missing binary embeds nothing, so the export
    // can never fail on a file the preview would merely warn about.
    let embed = '';
    if (ref && EXPORT_IMAGE_EXTENSIONS.has(path.extname(name).toLowerCase())) {
      const abs = fileRefOnDisk(
        path.join(ctx.courseDir, item.relativePath),
        ref,
      );
      // Only a regular file under course/: one outside it, by `../` or a
      // symlink, embeds nothing, and `validate` reports the ref.
      if (assetStatus(ctx.courseDir, abs) === 'ok') {
        const destination = embedImage(abs, ctx.courseDir, ctx.images);
        if (destination) embed = `![](${destination})\n\n`;
      }
    }
    return (
      `${hashes} ${titleText(item.title)} {#${anchor}}\n\n` +
      embed +
      `::: {.attachment name="${escapeAttr(name)}"}\n:::`
    );
  }

  const raw =
    item.rawMd != null
      ? item.rawMd
      : fs.readFileSync(path.join(ctx.courseDir, item.relativePath), 'utf8');
  const body = preprocessItem(raw, item, { ...ctx, headingShift: shift });
  return prependTitleHeading(body, item, level, anchor);
}

/** The heading level of an item outside a subfolder; see the regimes below. */
function itemLevelOf(regime) {
  return regime === 'course' ? 2 : 1;
}

/**
 * How many heading levels the contents page lists: down to the deepest item,
 * so that every page of the document is on it, and two at least, so that a
 * module on its own, or a few pages picked from one, lists the sections of its
 * pages as well. An item in a subfolder is one level below its neighbours, and
 * in a course export those are already one below their module.
 *
 * @param {Array<{items: object[]}>} groups - As `buildCombinedMarkdown` takes.
 * @param {string} regime
 * @returns {number}
 */
function contentsDepth(groups, regime) {
  const indents = groups
    .flatMap((group) => flattenItems(group.items))
    .map((node) => node.indent || 0);
  return Math.max(2, itemLevelOf(regime) + Math.max(0, ...indents));
}

/**
 * Assemble one combined markdown string for the whole export.
 *
 * Heading regimes:
 *  - `course` — module title as H1, items as H2 (body shifted +1). Used for
 *    full-course export and for selections spanning more than one module.
 *  - `flat`   — items as H1 (no shift). Used for a single module or a
 *    single-module selection.
 *  - `bare`   — one item as H1, no title page. Used for single-item export.
 *
 * Subheaders (subfolders) become a heading at the item level; their children
 * are nested one level deeper via their `indent`.
 *
 * @param {Array<{moduleTitle: string, moduleFolder?: string, items: object[]}>} groups
 * @param {object} meta - { title?, subtitle?, course?, date?, lang?, toc?, regime }
 * @param {object} ctx - { courseDir, includedPaths, linkMap?, courseId?,
 *   labels?, images?, machineLinks? }; `images`, a PageImages, collects every local image
 *   written, which is the list the export lets pandoc open.
 * @returns {string}
 */
function buildCombinedMarkdown(groups, meta, ctx) {
  const regime = meta.regime || 'flat';
  // Reference cards are the only labels rendered into the markdown itself (the
  // rest travel as `labels:` metadata for filter.lua and template.typ). A caller
  // that has resolved the course's labels — overrides included — passes them in;
  // otherwise the document language decides.
  const labels = ctx.labels || getLabels(meta.lang);
  const fullCtx = { ...ctx, anchorFor, labels };
  const parts = [];

  const metaBlock = buildMetaBlock(meta);
  if (metaBlock) parts.push(metaBlock);

  if (regime === 'bare') {
    const item = groups[0].items[0];
    parts.push(renderItem(item, 1, 0, fullCtx));
    return parts.join('\n\n') + '\n';
  }

  const itemLevel = itemLevelOf(regime);
  const baseShift = itemLevel - 1;

  // A curated TOC can return to a module it left, and its heading then appears
  // a second time. Only the first carries the anchor: two headings with one id
  // make every link to the module ambiguous, and pandoc warns about it.
  const anchoredModules = new Set();
  for (const group of groups) {
    if (regime === 'course') {
      if (anchoredModules.has(group.moduleFolder)) {
        parts.push(`# ${titleText(group.moduleTitle)}`);
      } else {
        anchoredModules.add(group.moduleFolder);
        const manchor = anchorFor(`${group.moduleFolder}/`);
        parts.push(`# ${titleText(group.moduleTitle)} {#${manchor}}`);
      }
    }

    for (const node of flattenItems(group.items)) {
      if (node.type === 'subheader') {
        parts.push(
          `${'#'.repeat(itemLevel)} ${titleText(node.title)} {#${anchorFor(
            `${group.moduleFolder}/${node.folderName}`,
          )}}`,
        );
        continue;
      }
      const extra = node.indent || 0;
      parts.push(
        renderItem(node, itemLevel + extra, baseShift + extra, fullCtx),
      );
    }
  }

  return parts.join('\n\n') + '\n';
}

module.exports = {
  buildCombinedMarkdown,
  buildMetaBlock,
  contentsDepth,
  prependTitleHeading,
  renderItem,
  anchorFor,
  REFERENCE_TYPES,
};
