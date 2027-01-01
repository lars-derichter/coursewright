const TurndownService = require('turndown');
const {
  strikethrough,
  tables,
  taskListItems,
} = require('@joplin/turndown-plugin-gfm');
const { alertKindOf } = require('./alert-icons');
const { serializeFrontmatter } = require('./frontmatter');
const { CANVAS_ITEM_URL_PATTERN } = require('./link-resolver');
const { markFootnotes, writeMarks } = require('./pulled-footnotes');
const {
  EMBEDS,
  HTML_ELEMENTS,
  innerHtml,
  openTag,
  tableHtml,
} = require('./raw-html');

/**
 * The marker of a kind of alert: `[!ATTENTION]` for `caution`, because this
 * project writes that and not `[!CAUTION]`.
 */
const markerOf = (kind) =>
  `[!${kind === 'caution' ? 'ATTENTION' : kind.toUpperCase()}]`;

/**
 * A letter or a digit in any script, which is what CommonMark's flanking rules
 * for `_` count as a word character.
 */
const WORD_CHARACTER = /[\p{L}\p{N}]/u;

/**
 * An underscore CommonMark can only read as a literal character: one with a
 * word character on both sides. Built out of WORD_CHARACTER so this and the
 * emphasis rule below cannot drift apart — they are two halves of the same
 * flanking rule.
 */
const INTRAWORD_UNDERSCORE = new RegExp(
  `(?<=${WORD_CHARACTER.source})_(?=${WORD_CHARACTER.source})`,
  'gu',
);

/**
 * The stand-in an intraword underscore wears while turndown escapes the text
 * around it. See escapeKeepingIntrawordUnderscores below for why it is U+0000.
 */
const HIDDEN_UNDERSCORE = '\u0000';

/**
 * Escape markdown syntax in a text node the way turndown does, minus the
 * backslash it puts in front of an underscore markdown reads literally anyway.
 *
 * Turndown escapes every `_` it sees, so a pull brings `snake_case` back as
 * `snake\_case`. In a course about programming that noise is on most lines of a
 * pull diff and none of it means anything: an underscore with a word character
 * on both sides is preceded by an alphanumeric rather than by punctuation or
 * whitespace, so under CommonMark it can neither open nor close emphasis.
 * `snake_case` is literal text escaped or not.
 *
 * The invariant that makes this safe: every `_` that *could* delimit emphasis —
 * at either end of a word, against punctuation, alone between spaces, doubled
 * as in `__init__` — is still escaped, so no pair can form across the change.
 * Only `_` is let through. `*` stays escaped because CommonMark lets it delimit
 * emphasis intraword too; a backtick always opens a code span; `[` and `]` need
 * a parser to judge, because turndown escapes the text inside a link as well,
 * so an unescaped `]` there would cut the link in half.
 *
 * Rather than copy turndown's escape table into this repo minus its `_` row —
 * a dependency's internals to keep in step by hand — the intraword underscores
 * are swapped for a placeholder, turndown's own `escape` does all the work, and
 * the placeholder is swapped back. Turndown keeps owning what gets escaped, and
 * the restore pass can only touch the character this function put there itself.
 *
 * Two conditions hold that up, and it needs both of them (turndown 7.2.4,
 * escape table at `lib/turndown.cjs.js:52`):
 *
 *   1. No rule in that table matches U+0000, so the placeholder is neither
 *      escaped nor rewritten.
 *   2. No rule in it matches `_` either, bar the `_` rule being worked around.
 *      The swap is one character for one character at the same index, so to the
 *      other twelve rules the hidden string is the original string.
 *
 * The second is the easy one to leave out, and matching no rule is not enough
 * without it. Six of the thirteen rules are anchored to the start of the string
 * and read a prefix rather than a single character, so a swap those rules could
 * see — one that changed the length, or that took away a character their
 * prefixes match — would carry an escape off with it, and `-lead` that has lost
 * its backslash is a bullet on the next push rather than noise. Neither `_` nor
 * U+0000 appears in any of those prefixes, and the length never moves, so all
 * six fire or stay silent exactly as they would have. It is also why the trick
 * does not generalise: hiding a `-` or a `#` this way would suppress the very
 * rule it was hiding from.
 *
 * The test suite pins both conditions, so a turndown upgrade cannot break
 * either quietly.
 *
 * HTML parsing drops U+0000 before it can reach a text node, so the guard below
 * is belt and braces. If one ever did arrive, the text falls back to being
 * escaped in full, which is only noisy.
 *
 * @param {string} text - A text node's value.
 * @param {Function} escapeAll - Turndown's own `escape`.
 * @returns {string} The text with markdown syntax escaped.
 */
function escapeKeepingIntrawordUnderscores(text, escapeAll) {
  if (text.includes(HIDDEN_UNDERSCORE)) return escapeAll(text);
  const hidden = text.replace(INTRAWORD_UNDERSCORE, HIDDEN_UNDERSCORE);
  return escapeAll(hidden).split(HIDDEN_UNDERSCORE).join('_');
}

/**
 * A `<` that opens something rather than standing for itself: one with a
 * non-space character behind it, or one at the end of a text node, where the
 * character behind it belongs to a sibling this function cannot see.
 *
 * The negative lookahead is the whole rule, and it is drawn where MDX draws it
 * — see escapeOpeningAngleBrackets. `a < b` and `As a < type of user >` are
 * left alone, which is most of what a `<` is doing in course prose; `<tel nr>`,
 * `<3` and `x<y` are not.
 */
const OPENING_ANGLE_BRACKET = /<(?!\s)/g;

/**
 * Escape a `<` turndown hands back raw.
 *
 * Turndown's escape table has thirteen rules and no `<` among them, which is
 * defensible for CommonMark — `<div>` there is raw HTML, and passing it through
 * is the point. It is wrong for this project twice over.
 *
 * A course that opts into MDX for `.md` files (`markdown.mdx: true`) has a
 * preview that reads `<` as the start of a JSX element whenever the next
 * character is not whitespace. A Canvas page saying "text us on
 * `&lt;tel nr&gt;`" comes back through turndown as a bare `<tel nr>`, and
 * `npm run build` then fails with "Expected a closing tag for `<tel>`" — a
 * page the author never wrote in markdown, breaking a build they cannot
 * obviously fix. Read as GitHub Flavored Markdown, as a `.md` page is by
 * default, the same `<tel nr>` is a tag and the words vanish from the page. `<[label](url)>` is the same fault with a different
 * message.
 *
 * The round trip is the second one, and it is the quieter of the two. Unescaped,
 * that `<tel nr>` goes back to Canvas on the next push as an HTML tag rather
 * than as the text it was, so the words disappear from the page. Escaped, marked
 * reads `\<` as the literal it is and writes `&lt;` — exactly what Canvas sent.
 *
 * Applied after turndown's own escape, never before: turndown's first rule
 * doubles every backslash it finds, so a `\<` inserted ahead of it would come
 * out as `\\<` — a literal backslash followed by an unescaped `<`, which is
 * both bugs at once.
 *
 * Only text nodes reach here. Real markup was parsed into elements long before
 * this, so a `<` at this point was `&lt;` in the Canvas HTML: content, not tags.
 *
 * @param {string} escaped - Text with turndown's escaping already applied.
 * @returns {string} The same, with opening angle brackets escaped.
 */
function escapeOpeningAngleBrackets(escaped) {
  return escaped.replace(OPENING_ANGLE_BRACKET, '\\<');
}

/**
 * Escape every brace in a text node, for a course that reads `.md` as MDX
 * (`markdown.mdx: true` in course.config.yml).
 *
 * Canvas holds a paragraph as text, so a `{alert(1)}` or a `public class A {
 * int x; }` typed there reaches a pull as text too, and MDX reads a brace as
 * the start of a JavaScript expression: the first runs during the build, the
 * second stops it. `\{` is a literal brace to MDX, and to marked as well,
 * which is what makes it round-trip: the next push renders `\{` as `{`,
 * exactly the HTML Canvas sent.
 *
 * Only text nodes reach here, so a brace in a code span or a code block,
 * where MDX reads none, stays as it is. A course on GitHub Flavored Markdown,
 * the default, gets no escape at all, since there a brace is only text.
 * Applied after turndown's own escape, for the reason the `<` above is.
 *
 * @param {string} escaped - Text with turndown's escaping already applied.
 * @returns {string} The same, with every brace escaped.
 */
function escapeBraces(escaped) {
  return escaped
    .replace(/[{}]/g, '\\$&')
    .replace(ADDRESS_WITH_ESCAPED_BRACE, '$1\\$2');
}

/**
 * A web address written as text, with an escaped brace in it: the scheme or
 * the `www` in the first group, the rest up to and including that brace in the
 * second. Both parsers link such an address by themselves, and both take the
 * backslash of `\{` into the link while they do: the next push would send an
 * address with `%5C` in it, where Canvas held `https://example.org/{id}` as
 * plain text. A backslash between the two groups (`https\://`, `www\.`) is
 * an escape that leaves the character as it is and the address unlinked, so
 * the push sends the text Canvas sent.
 */
const ADDRESS_WITH_ESCAPED_BRACE =
  /\b((?:ftp|https?)(?=:\/\/)|www(?=\.))([^\s<]*?\\[{}])/gi;

/**
 * The same for text turndown never escaped: an image's alt text and a table's
 * caption, which reach the markdown as attribute or `textContent`, past
 * `turndown.escape`. A backslash that sits against a brace is doubled first,
 * so the `\{1, 2\}` of a LaTeX alt text stays a backslash and a brace rather
 * than becoming an escaped backslash and a brace MDX reads as code.
 *
 * @param {string} raw - Text with no escaping applied.
 * @returns {string} The same, with every brace escaped.
 */
function escapeBracesInRawText(raw) {
  return raw.replace(/(\\*)([{}])/g, '$1$1\\$2');
}

/** A Canvas file URL, wherever in an address it is. */
const CANVAS_FILE_URL_PATTERN = /\/courses\/\d+\/files\/\d+/;

/** What the tables plugin opens a table it keeps as HTML with. */
const KEPT_TABLE = '<div class="joplin-table-wrapper">';

/**
 * Whether the tables plugin wrote a table as its own HTML: one with a list, a
 * heading, a code block or a quotation in a cell, which no pipe table holds.
 * What it wrote is every attribute and script of it, so `tableHtml` writes such
 * a table instead.
 */
function isKeptTable(table, written) {
  return (
    written.trimStart().startsWith(KEPT_TABLE) || written === table.outerHTML
  );
}

/**
 * A table of one cell as markdown, or null for any other. The tables plugin
 * writes the cell of one as plain paragraphs, which takes the box off the page.
 *
 * A heading cell alone is the head of a pipe table without rows, which is what
 * a push sends one as. A pipe table has no form for a cell that is no heading,
 * nor for a heading of more lines: that table stays HTML.
 *
 * @param {Element} table
 * @param {string} content - The markdown of what is in it.
 * @param {string} written - What the plugin's rule returned for it.
 * @param {object} copy - What `tableHtml` takes.
 * @returns {string|null}
 */
function oneCellTable(table, content, written, copy) {
  const [cell, ...others] = table.querySelectorAll('td, th');
  if (written !== content || others.length > 0) return null;
  const text = content.trim();
  const isHead = cell?.nodeName === 'TH' && !table.querySelector('caption');
  if (!isHead || text === '' || text.includes('\n')) {
    return `\n\n${tableHtml(table, copy)}\n\n`;
  }
  const align = cell.getAttribute('align') || cell.style.textAlign;
  const rule = { left: ':---', center: ':---:', right: '---:' }[align] ?? '---';
  return `\n\n| ${text.replace(/\|/g, '\\|')} |\n| ${rule} |\n\n`;
}

/**
 * Escape the braces the tables plugin writes past `turndown.escape`: those in
 * the caption of a pipe table, which it reads as `textContent`. The cells are
 * text nodes and were escaped on the way.
 *
 * @param {string} written - What the plugin's rule returned for the table.
 * @param {Element} table
 * @returns {string}
 */
function escapeBracesOfTable(written, table) {
  const captionNode = table.querySelector('caption');
  const caption = (captionNode && captionNode.textContent) || '';
  const at = caption ? written.indexOf(caption) : -1;
  if (at === -1 || written.slice(0, at).trim() !== '') return written;
  return (
    written.slice(0, at) +
    escapeBracesInRawText(caption) +
    written.slice(at + caption.length)
  );
}

/**
 * An empty element put before the page that turndown converts. Turndown reads a
 * text before it asks which rule an element takes, and that question is where
 * the page gets the marks of its footnotes (`rules.forNode` below): a page that
 * starts with a text outside any element had that text read without them. An
 * empty element of no known name is written as nothing and sits against no
 * text, so the page is written as it was without it.
 */
const FIRST_ELEMENT = '<cw-first></cw-first>';

/**
 * The character of a sibling that sits against the node beside it: the last
 * character of the one before, the first character of the one after. A node at
 * the edge of its parent has no sibling on that side and gets an empty string,
 * which no rule below treats as a word character.
 *
 * @param {Node|null} sibling - `previousSibling` or `nextSibling`.
 * @param {'end'|'start'} edge - Which end of the sibling's text to read.
 * @returns {string} A single character, or `''`.
 */
function adjacentCharacter(sibling, edge) {
  const text = (sibling && sibling.textContent) || '';
  if (!text) return '';
  return edge === 'end' ? text[text.length - 1] : text[0];
}

/** Whether a node sits inside one of the named elements. */
function isInside(node, names) {
  for (let up = node.parentNode; up; up = up.parentNode) {
    if (names.includes(up.nodeName)) return up;
  }
  return null;
}

/**
 * Whether a node ends up in a cell of a pipe table, where everything is on one
 * line. The tables plugin writes a table of one cell as plain paragraphs.
 */
function isInPipeCell(node) {
  const cell = isInside(node, ['TD', 'TH']);
  const table = cell && isInside(cell, ['TABLE']);
  return Boolean(
    table && (table.rows.length > 1 || cell.parentNode.childNodes.length > 1),
  );
}

/**
 * The rules for what markdown cannot express and Canvas keeps. Turndown's
 * fallback for a tag it has no rule for is to write the text and drop the tag,
 * so without these a pull takes an embedded video out of the page, and the next
 * push takes it out of Canvas. A push sends HTML in a page as it is.
 *
 * Turndown's own `keep` is not used, because it writes an element's HTML with
 * everything in it. A blank line in that ends the block, what a `<details>`
 * holds would no longer be markdown, with its images and links resolved, and
 * HTML is not always JSX, which a course on MDX reads it as.
 *
 * An embed is a block of its own even in the middle of a line: a line that
 * starts with one is HTML to its end, whatever markdown follows it.
 *
 * @param {TurndownService} turndown
 * @param {object} copy - What `openTag` in `lib/convert/raw-html.js` takes.
 * @param {object} lost - The conversion's `createLossRecord`.
 */
function keptHtmlRules(turndown, copy, lost) {
  // Turndown takes an element it does not list as a block for an inline one,
  // and writes the white space its text begins and ends with around it.
  const asBlock = (names) => (node) => {
    if (!names.includes(node.nodeName.toLowerCase())) return false;
    node.flankingWhitespace = { leading: '', trailing: '' };
    return true;
  };

  turndown.addRule('keptEmbed', {
    filter: asBlock(EMBEDS),
    replacement(content, node) {
      lost.dropInside(node);
      const name = node.nodeName.toLowerCase();
      const open = openTag(node, copy);
      const inner = innerHtml(node, copy);
      if (isInPipeCell(node)) return `${open}${inner}</${name}>`;
      if (name === 'iframe') return `\n\n${open}${inner}</${name}>\n\n`;
      // The tag alone on its line is what makes the rest of it HTML too.
      const lines = [open, inner, `</${name}>`].filter(Boolean);
      return `\n\n${lines.join('\n')}\n\n`;
    },
  });

  turndown.addRule('keptDetails', {
    filter: asBlock(['details']),
    replacement(content, node) {
      const open = openTag(node, copy);
      const summary = Array.from(node.childNodes).find(
        (child) => child.nodeName === 'SUMMARY',
      );
      const title = summary
        ? `${openTag(summary, copy)}${innerHtml(summary, copy)}</summary>`
        : '';
      if (summary) lost.dropInside(summary);
      const body = content.trim();
      if (isInPipeCell(node)) return `${open}${title}${body}</details>`;
      const head = [open, title].filter(Boolean).join('\n');
      return `\n\n${[head, body, '</details>'].filter(Boolean).join('\n\n')}\n\n`;
    },
  });
  // Written by the rule above, which needs it apart from the rest.
  turndown.addRule('keptSummary', {
    filter: asBlock(['summary']),
    replacement: (content, node) =>
      node.parentNode.nodeName === 'DETAILS' ? '' : `\n\n${content}\n\n`,
  });

  // What marks a few words and has no markdown of its own. Canvas keeps all
  // five and its editor writes none of them by itself, so one in a page is
  // there because somebody typed it.
  turndown.addRule('keptInline', {
    // A code span shows a tag as the text of one.
    filter: (node) =>
      ['SUB', 'SUP', 'KBD', 'MARK', 'ABBR'].includes(node.nodeName) &&
      !isInside(node, ['CODE', 'PRE']),
    replacement: (content, node) =>
      content.trim() &&
      `${openTag(node, copy)}${content}</${node.nodeName.toLowerCase()}>`,
  });
}

/**
 * Elements whose tag a pull drops without a word: what only says how something
 * looks or where it sits, and what Canvas adds to a page by itself (the
 * stylesheet and script of a course theme). The limitations page tells the
 * author about looks once; a loss is about content.
 */
const DROPPED_QUIETLY = new Set(
  (
    'a p div span section article aside header footer main nav hgroup address ' +
    'center figure figcaption font big small link meta script style noscript ' +
    'wbr source track caption colgroup col thead tbody tfoot tr td th'
  ).split(' '),
);

/** Lost although there is no text in it, which is when turndown asks no rule. */
const LOST_WHEN_BLANK = new Set(['object', 'embed', 'svg', 'math', 'canvas']);

/** Elements whose content is part of them rather than of the page. */
const DRAWN = ['SVG', 'MATH', 'OBJECT', 'svg', 'math'];

/**
 * Collects what a conversion drops, for the sync to ask about before it writes
 * the page (`guardLosses` in `lib/sync/plan.js`). Turndown is what decides that
 * no rule takes an element, so it is recorded where turndown says so rather
 * than worked out beside it from a list that could drift.
 */
function createLossRecord() {
  let found = [];
  return {
    /** An element no rule took, or a table that loses its shape as `what`. */
    add(node, what) {
      const name = node.nodeName.toLowerCase();
      if (!what && (DROPPED_QUIETLY.has(name) || !HTML_ELEMENTS.has(name))) {
        return;
      }
      if (isInside(node, DRAWN)) return;
      // The `<code>` of a code block, which the rule for its `<pre>` writes.
      if (name === 'code' && isInside(node, ['PRE'])) return;
      found.push({ node, what: what ?? `<${name}>` });
    },
    /** Forget what was in a node: it was kept whole, or is converted again. */
    dropInside(container) {
      found = found.filter(({ node }) => !container.contains(node));
    },
    /** @returns {Array<{what: string, count: number}>} */
    list() {
      const counts = new Map();
      for (const { what } of found)
        counts.set(what, (counts.get(what) || 0) + 1);
      return [...counts]
        .map(([what, count]) => ({ what, count }))
        .sort((a, b) => (a.what < b.what ? -1 : 1));
    },
  };
}

/**
 * What writing one table as markdown loses of it, or all that was kept: a table
 * of one cell (`oneCellTable`) never comes here.
 */
function recordTable(lost, table, content, written) {
  if (isKeptTable(table, written)) {
    lost.dropInside(table);
  } else if (written === content) {
    // A table around other tables: its cells become paragraphs.
    lost.add(table);
  } else {
    for (const cell of table.querySelectorAll('[colspan], [rowspan]')) {
      const spans = ['colspan', 'rowspan'].some(
        (name) => Number(cell.getAttribute(name)) > 1,
      );
      if (spans) lost.add(cell, 'merged table cell');
    }
  }
}

/**
 * Convert an HTML string to markdown using Turndown.
 * @param {string} html - HTML content.
 * @param {object} [options] - Conversion options.
 * @param {Function} [options.linkResolver] - Callback `(href) => string|null` to resolve Canvas internal links back to relative paths.
 * @param {Function} [options.fileResolver] - Callback `(href) => string|null` to resolve Canvas file URLs back to relative paths.
 * @param {Function} [options.rootResolver] - Callback `(address) => string|null`
 *   for every other address, of a link, an image or a player: what the page has
 *   in its place, for one from the root of the website (`rootAddressesOf`).
 * @param {boolean} [options.escapeBraces] - Escape `{` and `}` in text, for a
 *   course that reads `.md` as MDX.
 * @returns {{markdown: string, losses: Array<{what: string, count: number}>}}
 *   The markdown, and what of the HTML is not in it (`createLossRecord`).
 */
function convertHtml(html, options = {}) {
  const lost = createLossRecord();
  const turndown = new TurndownService({
    headingStyle: 'atx',
    codeBlockStyle: 'fenced',
    bulletListMarker: '-',

    // An empty list item reaches turndown as `<li></li>`, which is blank by its
    // own test (`/^\s*$/` over textContent), so `rules.forNode` hands the node
    // to `blankRule` and the built-in `listItem` rule never runs. Turndown's
    // default blank replacement returns `''` for it and the item is gone: the
    // author's `- One`, `-`, `- Three` pulls back as a two-item list.
    //
    // The lost bullet is the visible half. The half that matters is that the
    // gap it leaves behind reads as a blank line, so `marked` re-reads the list
    // as loose on the next push and Canvas receives `<li><p>One</p></li>` where
    // it last received `<li>One</li>`. Push and pull then disagree about what
    // the page says, which is the round-trip invariant the converter suite
    // exists to hold.
    //
    // The item is handed to turndown's own `listItem` rule with empty content
    // instead. Delegating rather than rebuilding the prefix here keeps the
    // bullet marker, the `<ol start=…>` numbering offset and the trailing
    // newline in the one place that already owns them, so an empty item cannot
    // drift from a filled one across a turndown upgrade. The test suite pins
    // that `options.rules.listItem` is still where that rule lives.
    //
    // Every other blank node keeps turndown's default, byte for byte — the
    // `<p>&nbsp;</p>` spacer markdownToHtml emits after each alert included,
    // which is blank for the same reason and still collapses to nothing.
    blankReplacement(content, node, options) {
      if (node.nodeName === 'LI') {
        return options.rules.listItem.replacement('', node, options);
      }
      if (LOST_WHEN_BLANK.has(node.nodeName.toLowerCase())) lost.add(node);
      return node.isBlock ? '\n\n' : '';
    },

    // Turndown's own, for an element no rule takes, with a note of it.
    defaultReplacement(content, node) {
      lost.add(node);
      return node.isBlock ? `\n\n${content}\n\n` : content;
    },
  });

  // Three of the five plugins @joplin/turndown-plugin-gfm exports, named one by
  // one rather than pulled in through its `gfm` bundle. Turndown's fallback for
  // a tag it has no rule for is to keep the text and drop the tag, so each of
  // these is content that a pull would otherwise silently lose:
  //
  //   tables         pipe tables (headerless Canvas RCE tables included)
  //   strikethrough  <del>, <s>, <strike> — the shape Canvas's editor emits
  //   taskListItems  <input type="checkbox"> in a list item, i.e. `- [ ]`
  //
  // The two left out: `highlightedCodeBlock` matches only GitHub's
  // `<div class="highlight-source-x"><pre>` wrapper, which nothing here or in
  // Canvas produces — the `<pre><code class="language-x">` that markdownToHtml
  // does emit is turndown's own built-in rule and round-trips unchanged. `gfm`
  // is the bundle of all four, so using it would drag that rule in as a side
  // effect.
  // The plugin keeps a table with a code block in a cell as HTML only when the
  // service says what a code block is, as Joplin's own turndown does and the
  // stock one does not. Without it the lines of a `<pre>` became `<br>` between
  // two fences in a pipe table, which no pull read back the same.
  turndown.isCodeBlock = (node) => node.nodeName === 'PRE';
  turndown.use(tables);
  turndown.use(strikethrough);
  turndown.use(taskListItems);
  // A link can mean a file item rather than the bytes: that is how a markdown
  // link to one goes up (`canvasItemUrl`), so the item is asked first and the
  // downloaded binary second.
  const isFile = (address) => CANVAS_FILE_URL_PATTERN.test(address);
  const isItem = (address) => CANVAS_ITEM_URL_PATTERN.test(address);
  const linkAddress = (href) =>
    ((isItem(href) || isFile(href)) && options.linkResolver?.(href)) ||
    (isFile(href) && options.fileResolver?.(href)) ||
    null;
  const imageAddress = (src) =>
    (isFile(src) && options.fileResolver?.(src)) || null;
  const rootAddress = (address) => options.rootResolver?.(address) || null;
  const copy = {
    mdx: Boolean(options.escapeBraces),
    // A player keeps the address of a file on Canvas, which no pull brings in.
    resolve: ({ element, address }) =>
      (element === 'a' && linkAddress(address)) ||
      (element === 'img' && imageAddress(address)) ||
      rootAddress(address),
  };
  keptHtmlRules(turndown, copy, lost);

  // Text-node escaping, in three corrections to turndown's own. Minus its
  // blanket backslash in front of an underscore markdown reads literally
  // anyway — see escapeKeepingIntrawordUnderscores above — and plus the `<`
  // its table has no rule for, which MDX would read as a tag; see
  // escapeOpeningAngleBrackets, and note that it has to run after the other. And
  // the brackets of a footnote are its own, not text: lib/convert/pulled-footnotes.js
  // finds each in the page before turndown reads its text. `escape` is
  // a prototype method turndown calls as `self.escape(...)`, so an own
  // property here shadows it for this instance, the recursive
  // turndown.turndown() the alert rule makes included.
  const escapeAll = turndown.escape.bind(turndown);
  turndown.escape = (text) => {
    const escaped = escapeOpeningAngleBrackets(
      escapeKeepingIntrawordUnderscores(text, escapeAll),
    );
    return writeMarks(options.escapeBraces ? escapeBraces(escaped) : escaped);
  };

  // Emphasis, with the delimiter chosen per node instead of fixed once by
  // turndown's `emDelimiter` option. `_` is the default because Prettier writes
  // `_` and because an unconditional `*` collapses `**_both_**` into
  // `***both***`, which CommonMark re-reads with the nesting inverted. `*` is
  // used against a word character because an underscore flanked by
  // alphanumerics can neither open nor close emphasis there, so a `<em>` inside
  // a word would come back as the literal text `2_3_4`.
  turndown.addRule('emphasis', {
    filter: ['em', 'i'],
    replacement(content, node) {
      // Turndown's own guard, kept: an empty <em> has nothing to wrap, and a
      // bare pair of delimiters would read as literal characters.
      if (!content.trim()) return '';
      const before = adjacentCharacter(node.previousSibling, 'end');
      const after = adjacentCharacter(node.nextSibling, 'start');
      const againstWord =
        WORD_CHARACTER.test(before) || WORD_CHARACTER.test(after);
      const delimiter = againstWord ? '*' : '_';
      return delimiter + content + delimiter;
    },
  });

  // An image's alt text is an attribute, not a text node, so it never passes
  // turndown.escape, and MDX reads a brace in it as it does in a paragraph:
  // the `\text{if }` of an equation image's alt text stops the build.
  const altOf = (node) => {
    const alt = node.getAttribute('alt') || '';
    return options.escapeBraces ? escapeBracesInRawText(alt) : alt;
  };

  if (options.escapeBraces) {
    // Turndown's own image rule, asked twice: for the image, and for the same
    // image without its alt text. What the two answers share is everything
    // after the alt text, which leaves the alt text as turndown escaped it,
    // backslashes doubled, for the braces to be escaped in. Added before the
    // Canvas file image rule below, which therefore still takes the images it
    // matches.
    const imageRule = turndown.options.rules.image;
    turndown.addRule('imageWithEscapedAlt', {
      filter: 'img',
      replacement(content, node, ruleOptions) {
        const written = imageRule.replacement(content, node, ruleOptions);
        if (!written) return written;
        const withoutAlt = imageRule.replacement(
          content,
          {
            getAttribute: (name) =>
              name === 'alt' ? '' : node.getAttribute(name),
          },
          ruleOptions,
        );
        const tail = withoutAlt.slice('!['.length);
        if (!written.endsWith(tail)) return written;
        const alt = written.slice('!['.length, written.length - tail.length);
        return `![${escapeBraces(alt)}${tail}`;
      },
    });
  }

  // The tables plugin's rule is not ours to edit, so what it returns for a
  // table is looked at on the way out: for what the table lost, for one it keeps
  // as HTML, and for the braces MDX would read. `rules.forNode` is where turndown picks the rule
  // for a node; the test suite pins that a table still passes it.
  const { rules } = turndown;
  const forNode = rules.forNode.bind(rules);
  let isMarked = false;
  rules.forNode = (node) => {
    // The first element is asked about before its text is read, and before any
    // other text of the page, which `FIRST_ELEMENT` sees to. Once a page: an
    // alert is converted by itself below, with the marks that are in it.
    if (!isMarked) markFootnotes(node.parentNode);
    isMarked = true;
    // In the node, before any rule sees it, so each writes it as its own.
    const attribute = { A: 'href', IMG: 'src' }[node.nodeName];
    if (attribute && options.rootResolver) {
      const answer = rootAddress(node.getAttribute(attribute) || '');
      if (answer) node.setAttribute(attribute, answer);
    }
    const rule = forNode(node);
    if (node.nodeName !== 'TABLE') return rule;
    return {
      ...rule,
      replacement(content, table, ruleOptions) {
        const written = rule.replacement(content, table, ruleOptions);
        const ofOneCell = oneCellTable(table, content, written, copy);
        if (ofOneCell !== null) {
          // What HTML holds is all there still; a heading cell is markdown.
          if (ofOneCell.startsWith('\n\n<')) lost.dropInside(table);
          return ofOneCell;
        }
        recordTable(lost, table, content, written);
        if (isKeptTable(table, written)) {
          return `\n\n${tableHtml(table, copy)}\n\n`;
        }
        return options.escapeBraces
          ? escapeBracesOfTable(written, table)
          : written;
      },
    };
  };

  // Convert Canvas internal links back to relative markdown links
  if (options.linkResolver) {
    turndown.addRule('canvasInternalLink', {
      filter(node) {
        if (node.nodeName !== 'A') return false;
        const href = node.getAttribute('href') || '';
        return CANVAS_ITEM_URL_PATTERN.test(href);
      },
      replacement(content, node) {
        const href = node.getAttribute('href') || '';
        const finalHref = linkAddress(href) || href;
        const title = node.getAttribute('title');
        const titlePart = title ? ` "${title}"` : '';
        return `[${content}](${finalHref}${titlePart})`;
      },
    });
  }

  // Convert Canvas file URLs in images back to relative paths
  if (options.fileResolver) {
    turndown.addRule('canvasFileImage', {
      filter(node) {
        if (node.nodeName !== 'IMG') return false;
        const src = node.getAttribute('src') || '';
        return isFile(src);
      },
      replacement(content, node) {
        const src = node.getAttribute('src') || '';
        const title = node.getAttribute('title');
        const titlePart = title ? ` "${title}"` : '';
        return `![${altOf(node)}](${imageAddress(src) || src}${titlePart})`;
      },
    });

    turndown.addRule('canvasFileLink', {
      filter(node) {
        if (node.nodeName !== 'A') return false;
        const href = node.getAttribute('href') || '';
        // Match Canvas file URLs but not page/assignment/discussion URLs
        return isFile(href) && !isItem(href);
      },
      replacement(content, node) {
        const href = node.getAttribute('href') || '';
        const title = node.getAttribute('title');
        const titlePart = title ? ` "${title}"` : '';
        return `[${content}](${linkAddress(href) || href}${titlePart})`;
      },
    });
  }

  // Convert alert divs back to GFM blockquote alert syntax
  turndown.addRule('gfmAlert', {
    filter(node) {
      return (
        node.nodeName === 'DIV' &&
        (node.getAttribute('class') || '').includes('markdown-alert')
      );
    },
    replacement(content, node) {
      // Its paragraphs are converted one by one below, a second time.
      lost.dropInside(node);
      // The kind from the class: "markdown-alert markdown-alert-note" -> "note".
      // The first class that names one says it, whatever stands before it.
      const named = (node.getAttribute('class') || '')
        .split(/\s+/)
        .filter((c) => c.startsWith('markdown-alert-'))
        .map((c) => c.slice('markdown-alert-'.length));
      // A kind there is no alert of, from HTML made by hand on Canvas, makes a
      // plain quote.
      const kind = named.length ? named.map(alertKindOf).find(Boolean) : 'note';

      // Collect body content, skipping the title paragraph: the marker says it,
      // and in a plain quote nothing does.
      const bodyParts = [];
      const childNodes = node.childNodes;
      for (let i = 0; i < childNodes.length; i++) {
        const child = childNodes[i];
        // Text straight in the alert, outside any paragraph. It is text like
        // any other, so it takes the same escape: unescaped, its `*`, `<` and,
        // in an MDX course, `{` would be read as markdown, a tag or code.
        if (child.nodeType === 3) {
          const text = child.textContent.trim();
          if (text) bodyParts.push(turndown.escape(text));
          continue;
        }
        if (child.nodeType !== 1) continue; // skip comment nodes
        const cls = child.getAttribute('class') || '';
        if (kind && cls.includes('markdown-alert-title')) continue;
        const childMd = turndown.turndown(child.outerHTML).trim();
        if (childMd) {
          bodyParts.push(childMd);
        }
      }

      const body = bodyParts.join('\n\n');
      // Prefix each line with > for blockquote
      const quoted = body
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n');
      return kind ? `> ${markerOf(kind)}\n>\n${quoted}\n` : `${quoted}\n`;
    },
  });

  const markdown = turndown.turndown(FIRST_ELEMENT + (html || ''));
  return { markdown, losses: lost.list() };
}

/** `convertHtml` for a caller that wants the markdown and nothing else. */
function htmlToMarkdown(html, options) {
  return convertHtml(html, options).markdown;
}

/**
 * Convert a Canvas API response object into a full markdown file string with
 * YAML frontmatter.
 *
 * @param {object} canvasItem - A Canvas API response object (page, assignment, etc.).
 * @param {'page'|'assignment'|'discussion'|'quiz'|'external_url'|'external_tool'} canvasType - The Canvas item type.
 * @param {object} [options] - Conversion options (forwarded to htmlToMarkdown).
 * @param {Function} [options.linkResolver] - Callback to resolve Canvas internal links.
 * @param {Function} [options.fileResolver] - Callback to resolve Canvas file URLs.
 * @param {Function} [options.rootResolver] - Callback for an address from the
 *   root of the website.
 * @param {object} [options.existingFrontmatter] - Frontmatter of the local file
 *   being overwritten. Keys Canvas owns are taken from the Canvas item; every
 *   other key is carried over, so local-only fields such as `export` or
 *   `lesson` survive a pull.
 * @param {boolean} [options.published] - The publish state of the item, for a
 *   file that is new here and has none of its own.
 * @returns {string} Complete markdown file content with frontmatter.
 */
function canvasItemToMarkdown(canvasItem, canvasType, options = {}) {
  const frontmatter = buildFrontmatter(
    canvasItem,
    canvasType,
    options.existingFrontmatter,
    options.published,
  );
  const html = getBodyHtml(canvasItem, canvasType);
  const body = html ? htmlToMarkdown(html, options) : '';

  return serializeFrontmatter(frontmatter, body);
}

/**
 * Frontmatter keys Canvas is authoritative for, per type. A key listed here is
 * always taken from the Canvas item — including when Canvas has no value for
 * it, so clearing a due date in Canvas clears it locally too. Anything not
 * listed belongs to the author and is preserved verbatim.
 *
 * `canvas_id` is listed and never given a value, which is how the key gets
 * cleared: it is owned, so it is not carried over from the local file, and
 * nothing below writes one back. It is not part of the frontmatter format at
 * all — which Canvas object a file is belongs to `.canvas-sync.json`, keyed by
 * the file's path — so one written into a file by hand is a second answer to a
 * question that has one, and leaving it in place would let it drift from the
 * row for good. `canvas_type` stays and keeps its value: that one is the
 * author's declaration of what the file should become, which Canvas confirms
 * rather than decides. A page that declares none is not given one, because a
 * page is what a file without the key is.
 *
 * `published` is not listed, though Canvas has a say in it: it is merged on its
 * own (`planPublishState` in `lib/sync/plan.js`), so a pull of the content
 * leaves the key as it is.
 */
const CANVAS_OWNED_KEYS = {
  common: ['title', 'canvas_type', 'canvas_id'],
  page: [],
  assignment: [
    'points_possible',
    'submission_types',
    'due_at',
    'lock_at',
    'unlock_at',
  ],
  discussion: [
    'discussion_type',
    'require_initial_post',
    'delayed_post_at',
    'lock_at',
  ],
  // Canvas owns nothing on a quiz beyond the common keys. `quiz_ref` names the
  // QTI package the quiz was imported from, which Canvas has never heard of, so
  // it has to survive every pull.
  quiz: [],
  external_url: ['external_url'],
  external_tool: ['external_url', 'new_tab'],
};

/**
 * Build frontmatter data from a Canvas API item based on its type.
 *
 * @param {object} item - Canvas API response object.
 * @param {'page'|'assignment'|'discussion'|'quiz'|'external_url'|'external_tool'} canvasType
 * @param {object} [existingFrontmatter] - Local frontmatter to carry forward.
 * @param {boolean} [published] - The state of a file that is new here.
 */
function buildFrontmatter(item, canvasType, existingFrontmatter, published) {
  const data = { title: item.title || item.name || '' };
  if (canvasType !== 'page' || existingFrontmatter?.canvas_type != null) {
    data.canvas_type = canvasType;
  }

  // Type-specific fields
  if (canvasType === 'assignment') {
    if (item.points_possible != null) {
      data.points_possible = item.points_possible;
    }
    if (item.submission_types) {
      data.submission_types = item.submission_types;
    }
    if (item.due_at) {
      data.due_at = item.due_at;
    }
    if (item.lock_at) {
      data.lock_at = item.lock_at;
    }
    if (item.unlock_at) {
      data.unlock_at = item.unlock_at;
    }
  }

  if (canvasType === 'discussion') {
    if (item.discussion_type) {
      data.discussion_type = item.discussion_type;
    }
    if (item.require_initial_post != null) {
      data.require_initial_post = item.require_initial_post;
    }
    if (item.delayed_post_at) {
      data.delayed_post_at = item.delayed_post_at;
    }
    if (item.lock_at) {
      data.lock_at = item.lock_at;
    }
  }

  if (canvasType === 'external_url') {
    if (item.external_url) {
      data.external_url = item.external_url;
    }
  }

  // The launch URL is the whole identity of an LTI link: Canvas resolves which
  // tool answers it from the URL, so this is what has to come back down.
  if (canvasType === 'external_tool') {
    if (item.external_url) {
      data.external_url = item.external_url;
    }
    if (item.new_tab != null) {
      data.new_tab = item.new_tab;
    }
  }

  if (published != null) data.published = published;

  // Carry over the author's own keys. Canvas-owned keys are skipped so a value
  // Canvas no longer has does not linger locally.
  if (existingFrontmatter) {
    const owned = new Set([
      ...CANVAS_OWNED_KEYS.common,
      ...(CANVAS_OWNED_KEYS[canvasType] || []),
    ]);
    for (const [key, value] of Object.entries(existingFrontmatter)) {
      if (owned.has(key)) continue;
      data[key] = value;
    }
  }

  return data;
}

/**
 * Extract the HTML body from a Canvas API item based on its type.
 */
function getBodyHtml(item, canvasType) {
  if (canvasType === 'page') {
    return item.body || '';
  }
  if (canvasType === 'assignment') {
    return item.description || '';
  }
  if (canvasType === 'discussion') {
    return item.message || '';
  }
  // A quiz has no body of its own either: what a reader would call its content
  // is a list of questions that lives in Canvas and in the QTI package, and is
  // not markdown this project can hold. external_url and external_tool items
  // are links, with nothing behind them at all.
  return '';
}

module.exports = {
  convertHtml,
  htmlToMarkdown,
  canvasItemToMarkdown,
};
