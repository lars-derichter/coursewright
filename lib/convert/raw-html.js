const { PLAYED, mapSrcset } = require('./html-addresses');
const { maskCodeRegions } = require('./link-resolver');
const { markdownTokens } = require('./markdown-tokens');
const { isWebUrl } = require('./web-url');

/**
 * Every element name of the HTML standard, current and obsolete, plus the two
 * foreign roots a page can embed (`svg`, `math`) and the elements of SVG and
 * MathML that go inside them, so an inline drawing or formula is not reported
 * tag by tag. A tag outside this list is one no browser renders as anything:
 * `List<String>` written outside backticks is the tag `<String>` to GitHub
 * Flavored Markdown, so the build passes and the word vanishes from the page,
 * on the site and on Canvas alike. Names are compared in lower case, which is
 * why `linearGradient` is spelled `lineargradient` here.
 */
const HTML_ELEMENTS = new Set(
  [
    'a abbr acronym address area article aside audio b base bdi bdo big',
    'blink blockquote body br button canvas caption center cite code col',
    'colgroup data datalist dd del details dfn dialog dir div dl dt em',
    'embed fieldset figcaption figure font footer form frame frameset h1 h2',
    'h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label',
    'legend li link main map mark marquee menu meta meter nav nobr noembed',
    'noframes noscript object ol optgroup option output p param picture',
    'plaintext pre progress q rb rp rt rtc ruby s samp script search section',
    'select slot small source span strike strong style sub summary sup table',
    'tbody td template textarea tfoot th thead time title tr track tt u ul',
    'var video wbr xmp svg math',
    // SVG
    'animate animatemotion animatetransform circle clippath defs desc',
    'ellipse feblend fecolormatrix fecomponenttransfer fecomposite',
    'feconvolvematrix fediffuselighting fedisplacementmap fedistantlight',
    'fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur',
    'feimage femerge femergenode femorphology feoffset fepointlight',
    'fespecularlighting fespotlight fetile feturbulence filter',
    'foreignobject g image line lineargradient marker mask metadata mpath',
    'path pattern polygon polyline radialgradient rect set stop switch',
    'symbol text textpath tspan use view',
    // MathML
    'annotation maction menclose merror mfenced mfrac mi mmultiscripts mn',
    'mo mover mpadded mphantom mprescripts mroot mrow ms mspace msqrt',
    'mstyle msub msubsup msup mtable mtd mtext mtr munder munderover none',
    'semantics',
  ]
    .join(' ')
    .split(' '),
);

/** A CommonMark open or closing tag, as the spec defines one, with its name. */
const TAG =
  /<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s+[A-Za-z_:][\w.:-]*(?:\s*=\s*(?:[^\s"'=<>`]+|'[^']*'|"[^"]*"))?)*\s*\/?>/g;

/** An HTML comment, which hides whatever tags it holds, closed or not. */
const COMMENT = /<!--(?:-?>|[\s\S]*?(?:-->|$))/g;

/**
 * The raw HTML among the tokens of a markdown body, in document order, as
 * marked reads it, without its comments: code spans, fenced and indented code
 * are tokens of their own and never show up here, which is the whole reason a
 * parser is used rather than a regex over the text.
 *
 * @param {Array<object>} tokens - From `markdownTokens`.
 * @returns {string[]}
 */
function shownHtml(tokens) {
  const found = [];
  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (value.type === 'html') {
      found.push(value.raw.replace(COMMENT, ''));
    }
    walk(value.tokens);
    walk(value.items);
    walk(value.header);
    walk(value.rows);
  };
  walk(tokens);
  return found;
}

/**
 * Every tag in a markdown body whose name is no HTML element, with the line it
 * is on, counted from the start of `body`.
 *
 * A name with a hyphen is a custom element, which HTML allows, so it is left
 * alone. The line is found by looking the tag up in the body from where the
 * previous one was found, on a copy with code masked, so a code example that
 * spells the same tag earlier in the page is not mistaken for it.
 *
 * @param {string} body - Markdown with the frontmatter already stripped.
 * @param {Array<object>} [tokens] - Its tokens from `markdownTokens`, for a
 *   caller that has them.
 * @returns {Array<{ tag: string, name: string, line: number }>}
 */
function unknownHtmlTags(body, tokens = markdownTokens(body)) {
  const masked = maskCodeRegions(body);
  const unknown = [];
  let cursor = 0;
  for (const raw of shownHtml(tokens)) {
    for (const match of raw.matchAll(TAG)) {
      const [tag, name] = match;
      if (name.includes('-') || HTML_ELEMENTS.has(name.toLowerCase())) {
        continue;
      }
      let at = masked.indexOf(tag, cursor);
      if (at < 0) at = masked.indexOf(tag);
      if (at >= 0) cursor = at + tag.length;
      const line = at < 0 ? 1 : masked.slice(0, at).split('\n').length;
      unknown.push({ tag, name, line });
    }
  }
  return unknown;
}

/**
 * What a pull writes as HTML because markdown has no form for it, though Canvas
 * keeps it and GitHub Flavored Markdown allows it. `keptHtmlRules` in
 * `lib/convert/html-to-markdown.js` holds the rule for each.
 */
const EMBEDS = ['iframe', 'video', 'audio'];

/**
 * An embed in the HTML of a page: what a pull copies into the markdown with the
 * address of what it plays as it stands, but for one from the root of the
 * website.
 */
const COPIED_HTML = new RegExp(
  `<(${EMBEDS.join('|')})\\b[\\s\\S]*?</\\1\\s*>`,
  'gi',
);

const VOID_ELEMENTS = new Set(
  'area base br col embed hr img input link meta source track wbr'.split(' '),
);

/**
 * Attributes that are true by being there. Canvas writes them with an empty
 * value (`controls=""`), which a page read as MDX takes for false. Only the
 * names React spells the same way: another one, `allowfullscreen` say, reaches
 * the page as written with its empty value and not at all without.
 */
const BARE_ATTRIBUTES = new Set([
  'controls',
  'default',
  'loop',
  'muted',
  'open',
]);

/**
 * The other ones, which keep an empty value for that reason. Canvas stores one
 * as `allowfullscreen=""` and its editor writes `allowfullscreen="allowfullscreen"`.
 */
const EMPTY_ATTRIBUTES = new Set(
  (
    'allowfullscreen autoplay checked compact disabled ' +
    'disablepictureinpicture disableremoteplayback inert ismap itemscope ' +
    'mozallowfullscreen multiple noshade nowrap playsinline readonly ' +
    'required reversed selected webkitallowfullscreen'
  ).split(' '),
);

/**
 * The order attributes are written in: these, any other by name, and last those
 * that are true by being there. Canvas's editor changes the order at every save,
 * so the order they are found in says nothing; this one is close to its own, by
 * which a page saved there reads as it did.
 */
const ATTRIBUTE_ORDER = (
  'id class dir lang style title name src srcset sizes href type kind ' +
  'srclang label alt poster width height colspan rowspan headers scope ' +
  'align valign target loading'
).split(' ');

/** Whether one attribute goes before another, as `Array.sort` asks it. */
function inAttributeOrder({ name: a }, { name: b }) {
  const rank = (name) => {
    if (BARE_ATTRIBUTES.has(name) || EMPTY_ATTRIBUTES.has(name)) return 1000;
    const at = ATTRIBUTE_ORDER.indexOf(name);
    return at < 0 ? 999 : at;
  };
  return rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
}

const NBSP = /\u00a0/g;

/**
 * A page on Canvas is somebody else's text. Canvas takes scripts, handlers and
 * `javascript:` addresses out when it saves one, but what a pull copies as HTML
 * is served by the website as it stands, so the copy does not lean on that:
 * nothing below writes what runs, or what loads from anywhere but the web.
 */

/**
 * Elements never copied, with what is in them: they run or load something by
 * being there, or, for a drawing in SVG, have ways of their own of doing so
 * that are not looked for here. Canvas keeps none of them.
 */
const NEVER_COPIED = new Set(
  (
    'script style link meta base object embed applet frame frameset ' +
    'template noscript form svg'
  ).split(' '),
);

/** Attributes whose value is an address the browser goes to. */
const ADDRESSES = new Set(
  (
    'src href poster data action formaction background cite longdesc ' +
    'manifest codebase xlink:href'
  ).split(' '),
);

/** A name MDX reads as an attribute's and as nothing more. */
const ATTRIBUTE_NAME = /^[a-z_][\w-]*(?::[a-z_][\w-]*)?$/i;

/** What a browser drops from an address before it looks for the scheme. */
// eslint-disable-next-line no-control-regex
const SKIPPED_IN_ADDRESS = /[\u0000-\u0020]+/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The schemes a link may name besides the web's: they open a mail or a call. */
const LINK_SCHEMES = /^(?:mailto|tel):/i;

/** A recording, a still or captions written out in the address itself. */
const MEDIA_DATA = /^data:(?:(?:audio|video|image)\/|text\/vtt[;,])/i;
const MEDIA = new Set(['audio', 'video', 'source', 'track']);

/**
 * Whether an address is one a pull copies: a web address by the rule
 * `external_url` is held to (`isWebUrl`), or one that names no scheme and so
 * stays with the page it is on, as `/media_objects_iframe/…` does on Canvas.
 *
 * Two more that Canvas keeps and that run nothing: `mailto:` and `tel:` in a
 * link, and in a player the recording itself as a `data:` address. A player
 * plays what it is given or shows nothing, where a frame given `data:` is a
 * page of its own.
 *
 * @param {string} value
 * @param {object} [where]
 * @param {string} [where.element] - The element's name, in lower case.
 * @param {string} [where.name] - The attribute's.
 */
function isCopiedAddress(value, { element, name } = {}) {
  const address = value.replace(SKIPPED_IN_ADDRESS, '');
  if (!SCHEME.test(address)) return true;
  if (element === 'a' && name === 'href' && LINK_SCHEMES.test(address)) {
    return true;
  }
  if (
    MEDIA.has(element) &&
    (name === 'src' || name === 'poster') &&
    MEDIA_DATA.test(address)
  ) {
    return true;
  }
  return isWebUrl(value.trim());
}

/**
 * Whether an attribute is copied. An event handler (`onload`) and a `srcdoc`
 * are script, a `ping` tells another site of every click on a link, an address
 * has to pass `isCopiedAddress`, and a name is one that
 * cannot be read as anything else: HTML takes nearly any run of characters for
 * a name, and MDX would run `{...x}`.
 */
function isCopiedAttribute({ name, value }, element) {
  if (!ATTRIBUTE_NAME.test(name)) return false;
  if (/^on/i.test(name) || name === 'srcdoc' || name === 'ping') return false;
  if (name === 'srcset') {
    let isCopied = true;
    mapSrcset(value, (address) => {
      isCopied &&= isCopiedAddress(address);
      return null;
    });
    return isCopied;
  }
  return !ADDRESSES.has(name) || isCopiedAddress(value, { element, name });
}

/** The white space in text, which a line break is only in a `<pre>`. */
function onOneLine(text, preformatted) {
  return preformatted
    ? text.replace(/\r\n?|\n/g, '&#10;')
    : text.replace(/[\t\r\n ]+/g, ' ');
}

function escapeText(text, { mdx, preformatted }) {
  const escaped = onOneLine(
    text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
    preformatted,
  ).replace(NBSP, '&nbsp;');
  if (!mdx) return escaped;
  return escaped.replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
}

const TABLE_CELLS = ['td', 'th'];

/**
 * What a style says that an attribute can say too: the size of an embed
 * (`width: 560px`) and the alignment of a table cell.
 */
function attributesFromStyle(node) {
  const element = node.nodeName.toLowerCase();
  const style = node.getAttribute('style');
  if (TABLE_CELLS.includes(element)) {
    const align = /(?:^|;)\s*text-align\s*:\s*(left|center|right)\b/i.exec(
      style,
    );
    return align && !node.hasAttribute('align')
      ? [{ name: 'align', value: align[1].toLowerCase() }]
      : [];
  }
  if (!EMBEDS.includes(element)) return [];
  return ['width', 'height'].flatMap((name) => {
    const size = new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*(\\d+)px`, 'i').exec(
      style,
    );
    return size && !node.hasAttribute(name) ? [{ name, value: size[1] }] : [];
  });
}

/**
 * The attributes of a link, an image, a player or a frame with its address
 * resolved, and without the note Canvas puts beside such an address
 * (`data-api-endpoint`), which would go on naming the old one. Each address in a
 * `srcset`, of an image or of a version of one, is asked about as an image.
 */
function resolved(attributes, element, resolve) {
  const key = { a: 'href', img: 'src', ...PLAYED }[element];
  const ask = (address) => resolve({ element, address });
  const answered = attributes.map((attribute) => {
    const { name, value } = attribute;
    let answer = null;
    if (name === key) answer = ask(value);
    if (name === 'srcset') {
      answer = mapSrcset(value, (address) =>
        resolve({ element: 'img', address }),
      );
    }
    return answer ? { name, value: answer } : attribute;
  });
  if (answered.every((each, index) => each === attributes[index])) {
    return attributes;
  }
  return answered
    .filter(({ name }) => !/^data-api-/.test(name))
    .filter((attribute) => isCopiedAttribute(attribute, element));
}

/**
 * The opening tag of an element, with the attributes a pull copies
 * (`isCopiedAttribute`), on one line whatever their values hold: a blank line
 * ends a block of HTML in markdown. In one order and with one spelling for one
 * that is there or not, whatever Canvas has, because the fingerprint of a page
 * is taken of what this writes (`canvasMarkdown` in `lib/sync/fingerprint.js`)
 * and a save in Canvas's editor changes both.
 *
 * @param {Element} node
 * @param {object} [options]
 * @param {boolean} [options.mdx] - Write what a page read as MDX can hold. A
 *   `style` there has to be an object, and one written as text stops the
 *   build, so only the size of an embed and the alignment of a table cell are
 *   taken from it.
 * @param {(found: {element: string, address: string}) => string|null}
 *   [options.resolve] - The path here of what a link, an image or a player
 *   names on Canvas. Asked only for an address that is copied, and its answer has to
 *   pass for one too.
 * @returns {string}
 */
function openTag(node, { mdx = false, resolve = null } = {}) {
  const name = node.nodeName.toLowerCase();
  const copied = Array.from(node.attributes).filter((attribute) =>
    isCopiedAttribute(attribute, name),
  );
  const attributes = (
    resolve ? resolved(copied, name, resolve) : copied
  ).flatMap((attribute) =>
    mdx && attribute.name === 'style' ? attributesFromStyle(node) : [attribute],
  );
  const written = attributes.sort(inAttributeOrder).map((attribute) => {
    if (BARE_ATTRIBUTES.has(attribute.name)) return ` ${attribute.name}`;
    if (EMPTY_ATTRIBUTES.has(attribute.name)) return ` ${attribute.name}=""`;
    const value = attribute.value
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/\s*[\r\n]\s*/g, ' ')
      .replace(NBSP, '&nbsp;');
    return ` ${attribute.name}="${value}"`;
  });
  // The slash is nothing to HTML and the end of the element to MDX.
  return `<${name}${written.join('')}${VOID_ELEMENTS.has(name) ? ' /' : ''}>`;
}

/**
 * What is inside an element, as HTML a markdown page can hold: on one line, a
 * line break in a `<pre>` as the character reference for one, and without
 * comments, which Canvas drops and MDX stops on. An element that is
 * never copied is left out whole (`NEVER_COPIED`), and one HTML does not know
 * leaves what is in it and loses its tag, whose name MDX could read as more
 * than a name.
 *
 * @param {Element} node
 * @param {object} [options] - As `openTag` takes them.
 * @returns {string}
 */
function innerHtml(node, options = {}) {
  return childrenHtml(node, { ...options, preformatted: false }).trim();
}

/** The parts of a table that hold other parts of it, and no text. */
const TABLE_PARTS = new Set('table thead tbody tfoot tr colgroup'.split(' '));

/** `innerHtml` before the ends are trimmed, which inside a line are a space. */
function childrenHtml(node, options) {
  const parent = node.nodeName.toLowerCase();
  const inside = {
    ...options,
    preformatted: options.preformatted || parent === 'pre',
  };
  const children = Array.from(node.childNodes).map((child) => {
    if (child.nodeType === 3) {
      if (TABLE_PARTS.has(parent) && child.textContent.trim() === '') return '';
      return escapeText(child.textContent, inside);
    }
    if (child.nodeType !== 1) return '';
    const name = child.nodeName.toLowerCase();
    if (NEVER_COPIED.has(name)) return '';
    if (!HTML_ELEMENTS.has(name)) return childrenHtml(child, inside);
    const open = openTag(child, options);
    if (VOID_ELEMENTS.has(name)) return open;
    return `${open}${childrenHtml(child, inside)}</${name}>`;
  });
  return children.join('');
}

/**
 * A table as HTML a markdown page can hold, by the rules of the two above: a
 * row to a line, so a diff shows which row changed, and no blank line, which
 * would end it.
 *
 * Every attribute `isCopiedAttribute` lets through is kept. What makes a table
 * of the cells is in them: `colspan`, `rowspan`, `scope`, `headers` with the
 * `id` it names, and the alignment. So are its looks, borders and widths in a
 * `style`, because this table goes back to Canvas as it is written here, where
 * a pipe table gets the looks of the theme.
 *
 * @param {Element} table
 * @param {object} [options] - As `openTag` takes them.
 * @returns {string}
 */
function tableHtml(table, options = {}) {
  const lines = (node) => {
    const name = node.nodeName.toLowerCase();
    if (!['table', 'thead', 'tbody', 'tfoot'].includes(name)) {
      return [`${openTag(node, options)}${innerHtml(node, options)}</${name}>`];
    }
    const parts = Array.from(node.childNodes).filter(
      (child) =>
        child.nodeType === 1 && !NEVER_COPIED.has(child.nodeName.toLowerCase()),
    );
    return [openTag(node, options), ...parts.flatMap(lines), `</${name}>`];
  };
  return lines(table).join('\n');
}

module.exports = {
  COPIED_HTML,
  EMBEDS,
  HTML_ELEMENTS,
  innerHtml,
  openTag,
  shownHtml,
  tableHtml,
  unknownHtmlTags,
};
