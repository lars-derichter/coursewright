const { Marked } = require('marked');
const markedAlert = require('marked-alert');
const { closeComments } = require('../export/mask');
const { parseFrontmatter } = require('./frontmatter');
const { LABEL_SETS } = require('../config/labels');
const { loadTheme } = require('../config/theme');
const { ICON_FILES, alertKindOf } = require('./alert-icons');
const {
  decodeReferences,
  decodeSourceEntities,
  escapeHtml,
} = require('./entities');
const { SENT, mapHtmlAddresses } = require('./html-addresses');
const { inlineAddresses } = require('./link-target');
const { footnoteTokenizer } = require('./markdown-tokens');

/**
 * Alert styling: GFM type -> color, background. Colours come from the active
 * theme (lib/config/theme.js), so Canvas, the preview site and PDF exports all
 * read one source. Titles come from the course language (lib/config/labels.js)
 * via options.alertTitles.
 *
 * No icon filename. The renderer below emits `alt=""` for a decorative icon and
 * takes the `src` from `options.iconUrls`, which the caller fills from the
 * Canvas file ids in the sync state — so nothing here ever needed the name of
 * the file on disk. `ICON_FILES` is read only for its keys, which are the alert
 * kinds this tool supports; the icons themselves are uploaded by
 * `lib/canvas/icons.js`.
 *
 * @param {string} [rootDir] - Project root, forwarded to loadTheme().
 * @returns {object} Alert type -> `{ color, background, titleColor }`.
 */
function getAlertConfig(rootDir) {
  const { alerts } = loadTheme(rootDir);
  const config = {};
  for (const type of Object.keys(ICON_FILES)) {
    config[type] = {
      color: alerts[type].fg,
      background: alerts[type].bg,
      titleColor: alerts[type].title,
    };
  }
  return config;
}

/**
 * Table styling: the four inline `style` values a pipe table needs. The two
 * colours come from the active theme (lib/config/theme.js), the source the
 * alerts and the site already read.
 *
 * Inline because Canvas keeps no stylesheet. It strips a `<style>` block and
 * links none of its own, so a bare `<table>` arrives with no border and no
 * padding and every cell runs into the next. The `style` attribute is the
 * channel its sanitiser leaves open, which is how the alert renderer above
 * works too.
 *
 * Two tokens rather than a palette of this renderer's own. `--cw-border` draws
 * the cell borders on the preview site (`--ifm-color-emphasis-300` in
 * src/css/custom.css) and rules the grid in the generic PDF template;
 * `--cw-surface-subtle` fills the header row in both, and stripes every second
 * row on the site (`--ifm-table-stripe-background`). One token per job, so a
 * table cannot look like three different tables across the three surfaces.
 *
 * The padding is the one measurement written here rather than read from
 * somewhere: GitHub's proportions for a markdown table, tighter above and below
 * the text than beside it. The site is set to the same figures by hand
 * (`--ifm-table-cell-padding` in src/css/custom.css), so change the two
 * together or a pushed table stops matching its preview.
 *
 * `text-align` must never appear in any of these values. A pull reads a
 * column's alignment off the cell as
 * `node.getAttribute('align') || node.style.textAlign`
 * (@joplin/turndown-plugin-gfm), so a `text-align` in the style would come back
 * as `:---` in every column of every separator row, in tables the author never
 * aligned. Alignment stays the `align` attribute marked already emits.
 *
 * @param {string} [rootDir] - Project root, forwarded to loadTheme().
 * @returns {object} `{ table, head, cell, stripe }`, each an attribute value.
 */
function getTableStyles(rootDir) {
  const { tokens } = loadTheme(rootDir);
  // Read out of a theme's CSS as written, like the alert colours, so they are
  // outside data and take the same escape.
  const border = escapeHtml(tokens.border);
  const stripe = escapeHtml(tokens['surface-subtle']);
  return {
    table: 'border-collapse: collapse; margin-bottom: 1em;',
    head:
      `border: 1px solid ${border}; border-bottom: 2px solid ${border}; ` +
      `padding: .4em .8em; background: ${stripe};`,
    cell: `border: 1px solid ${border}; padding: .4em .8em;`,
    stripe: `background: ${stripe};`,
  };
}

/**
 * The address of a link or an image as the website reads it, from what marked
 * hands the renderer: `a&amp;b.png` is the file `a&b.png`, and `caf&eacute;.png`
 * is `café.png`. Marked took the backslashes out and left the entities, so where
 * it changed the address a backslash may have made text of one, and it is read
 * again from what is typed.
 *
 * A bare address (`<https://…>`) has no entities on the website. The five of
 * `decodeSourceEntities` are still read in one here, as they always were.
 */
function addressAsRead(href, raw) {
  if (!href.includes('&')) return href;
  if (!/^!?\[/.test(raw)) return decodeSourceEntities(href);
  const typed = raw.includes(href) ? null : [...inlineAddresses(raw)].at(-1);
  return typed ? typed.dest : decodeReferences(href);
}

/** Text that starts with an alert marker, with the marker marked-alert knows. */
function withKnownMarker(text) {
  return text.replace(/^\[!(\w+)\]/, (marker, word) => {
    const kind = alertKindOf(word);
    return kind ? `[!${kind.toUpperCase()}]` : marker;
  });
}

/**
 * Convert a markdown string to Canvas-compatible HTML.
 *
 * Frontmatter is automatically stripped before conversion.
 *
 * @param {string} markdownContent - Raw markdown (may include frontmatter).
 * @param {object} [options] - Conversion options.
 * @param {object} [options.iconUrls] - Map of alert type to Canvas icon preview URL.
 * @param {object} [options.alertTitles] - Map of alert type to displayed title,
 *   merged over the built-in English titles. Pass the course language's
 *   `labels.alerts` from lib/config/course-config.js.
 * @param {Function} [options.linkResolver] - Callback `(href) => string|null` to resolve internal .md links.
 * @param {Function} [options.fileResolver] - Callback `(href) => string|null` to resolve file/image references.
 * @param {string} [options.rootDir] - Project root, forwarded to loadTheme()
 *   for the alert and table colours. Defaults to the CLI's PROJECT_ROOT.
 * @returns {string} HTML string suitable for Canvas.
 */
function markdownToHtml(markdownContent, options = {}) {
  const alertTitles = { ...LABEL_SETS.en.alerts, ...options.alertTitles };
  // Strip frontmatter so it does not appear in the HTML output
  const { content: rawContent } = parseFrontmatter(markdownContent);
  const content = closeComments(rawContent);

  const marked = new Marked();

  // Keep output simple for Canvas compatibility
  marked.setOptions({
    gfm: true,
    breaks: false,
  });
  marked.use({ tokenizer: footnoteTokenizer });

  // Register GFM alert tokenisation via marked-alert, adding CHECK as a custom variant
  const alerts = markedAlert({
    variants: [{ type: 'check', icon: '', title: alertTitles.check }],
  });
  marked.use({
    ...alerts,
    // Only for a quote that starts with a paragraph, which is what the website
    // asks (`src/plugins/remark-gfm-alerts.js`). marked-alert looks at the text
    // of the quote alone: with a line of `=` or `-` under the marker it took
    // the marker out of the heading that makes, and with a table's line there
    // it threw, since a table has no text of its own to take it out of. And it
    // looks for the marker at the very start of that text, where the website
    // passes over an empty line of the quote and over blanks: those go first.
    // It knows a marker by its kind in capitals, so `[!note]` and `[!ATTENTION]`
    // are handed to it as `[!NOTE]` and `[!CAUTION]`. In the tokens and never in
    // the page: a fence that teaches how to write an alert keeps what it says.
    walkTokens(token) {
      if (token.type !== 'blockquote' || !/^\s*\[!/.test(token.text)) {
        return undefined;
      }
      const { tokens } = token;
      while (tokens[0]?.type === 'space') tokens.shift();
      const [first] = tokens;
      if (first?.type !== 'paragraph') return undefined;
      for (const part of [token, first, first.tokens[0]]) {
        part.raw = withKnownMarker(part.raw.trimStart());
        part.text = withKnownMarker(part.text.trimStart());
      }
      return alerts.walkTokens.call(this, token);
    },
  });

  // Override the alert renderer with Canvas-compatible inline-styled HTML
  const iconUrls = options.iconUrls || {};
  const alertConfig = getAlertConfig(options.rootDir);
  marked.use({
    extensions: [
      {
        name: 'alert',
        level: 'block',
        renderer({ meta, tokens = [] }) {
          const type = meta.variant;
          const cfg = alertConfig[type] || alertConfig.note;

          // The title is the one value here that lands in element content
          // rather than an attribute, and it is outside data all the same: a
          // `labels:` override in course.config.yml is whatever the author
          // wrote. Raw, an override reading `Let <b>op</b>` opened a bold run
          // in the Canvas page — markup the author never asked for, which the
          // next pull dropped again without a word. Same escaper, because the
          // attribute set is a superset of what content needs.
          const title = escapeHtml(alertTitles[type] || alertTitles.note);

          // The colours are read out of a theme's CSS as written, with no
          // validation of the value, so they are as much outside data as a URL
          // is. Every real one is a hex triplet and comes through untouched.
          const cls = escapeHtml(`markdown-alert markdown-alert-${type}`);
          const color = escapeHtml(cfg.color);
          const background = escapeHtml(cfg.background);
          const titleColor = escapeHtml(cfg.titleColor || cfg.color);

          let imgHtml = '';
          const url = iconUrls[type];
          if (url) {
            // alt="" because the icon is decorative: the title it sits against
            // says the same thing in words, immediately after it and in the
            // same paragraph. Naming the file instead had a screenreader
            // announce "info.svg Note". The Docusaurus preview has emitted an
            // empty alt for this icon all along (src/plugins/remark-gfm-alerts.js).
            imgHtml = `<img style="height: 0.8em; vertical-align: baseline;" src="${escapeHtml(url)}" alt="" /> `;
          }

          let html = `<div class="${cls}" style="border-left: .25em solid ${color}; background: ${background}; padding: .75em 1em;">\n`;
          html += `    <p class="markdown-alert-title" style="color: ${titleColor}; font-size: 1.2em;">${imgHtml}${title}</p>\n`;
          html += `    ${this.parser.parse(tokens)}`;
          html += `</div>\n<p>&nbsp;</p>\n`;
          return html;
        },
      },
    ],
  });

  // Override the table renderers with inline-styled HTML, unconditionally:
  // the styling is the part Canvas cannot supply itself. Element order,
  // attribute order and whitespace are marked's own, so what a page's HTML
  // gains over the previous release is the style attributes and nothing else.
  const tableStyles = getTableStyles(options.rootDir);
  marked.use({
    renderer: {
      // marked's default `table` is re-implemented rather than wrapped because
      // it hands `tablerow` a row's cells and nothing else, and the stripe
      // needs to know which row this is. `tablerow` is therefore left alone;
      // the `<tr>` is built here.
      table(token) {
        let header = '';
        for (const cell of token.header) header += this.tablecell(cell);

        let body = '';
        for (const [index, row] of token.rows.entries()) {
          let cells = '';
          for (const cell of row) cells += this.tablecell(cell);
          // Infima stripes `table tr:nth-child(2n)`, which inside `<tbody>` is
          // the second body row and every other one after it.
          const open =
            index % 2 === 1 ? `<tr style="${tableStyles.stripe}">` : '<tr>';
          body += `${open}\n${cells}</tr>\n`;
        }
        // No `<tbody>` at all for a header-only table, as marked does it.
        if (body) body = `<tbody>${body}</tbody>`;

        return (
          `<table style="${tableStyles.table}">\n<thead>\n` +
          `<tr>\n${header}</tr>\n` +
          `</thead>\n${body}</table>\n`
        );
      },
      tablecell(token) {
        const content = this.parser.parseInline(token.tokens);
        const tag = token.header ? 'th' : 'td';
        const align = token.align ? ` align="${escapeHtml(token.align)}"` : '';
        const style = token.header ? tableStyles.head : tableStyles.cell;
        return `<${tag}${align} style="${style}">${content}</${tag}>\n`;
      },
    },
  });

  // Rewrite internal links: .md links via linkResolver, file links via fileResolver
  if (options.linkResolver || options.fileResolver) {
    const rendererOverrides = {};

    // For a non-.md link, fileResolver is the fallback.
    const linkAddress = (href) =>
      (options.linkResolver && options.linkResolver(href)) ||
      (options.fileResolver && options.fileResolver(href)) ||
      null;
    const imageAddress = (src) =>
      src &&
      options.fileResolver &&
      !/^https?:\/\//.test(src) &&
      !src.startsWith('//')
        ? options.fileResolver(src)
        : null;

    // A link or an image written as HTML in the page, by an author or by a
    // pull, resolved like the rest, the versions of a `<picture>` among them.
    // The tag stays as it is where it names nothing the state knows.
    rendererOverrides.html = ({ text }) =>
      mapHtmlAddresses(
        text,
        ({ element, address }) =>
          element === 'a' ? linkAddress(address) : imageAddress(address),
        SENT,
      );

    rendererOverrides.link = function ({ href, title, tokens, raw }) {
      const written = addressAsRead(href, raw);
      const finalHref = linkAddress(written) || written;
      const titleAttr = title
        ? ` title="${escapeHtml(decodeSourceEntities(title))}"`
        : '';
      const text = this.parser.parseInline(tokens);
      return `<a href="${escapeHtml(finalHref)}"${titleAttr}>${text}</a>`;
    };

    if (options.fileResolver) {
      rendererOverrides.image = function ({ href, title, text, raw }) {
        const written = addressAsRead(href, raw);
        const src = imageAddress(written) || written;
        // Alt and title are source text like the destination, never resolver
        // output, so they are decoded every time.
        const titleAttr = title
          ? ` title="${escapeHtml(decodeSourceEntities(title))}"`
          : '';
        const alt = text ? escapeHtml(decodeSourceEntities(text)) : '';
        return `<img src="${escapeHtml(src)}" alt="${alt}"${titleAttr}>`;
      };
    }

    marked.use({ renderer: rendererOverrides });
  }

  const html = marked.parse(content);
  return html;
}

module.exports = {
  markdownToHtml,
  getAlertConfig,
  getTableStyles,
};
