const { Lexer } = require('marked');

const { maskCodeRegions } = require('./link-resolver');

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

/** An HTML comment, which hides whatever tags it holds. */
const COMMENT = /<!--[\s\S]*?-->/g;

/**
 * The raw HTML tokens of a markdown body, in document order, as marked reads
 * them: code spans, fenced and indented code are tokens of their own and never
 * show up here, which is the whole reason a parser is used rather than a
 * regex over the text.
 */
function htmlTokens(body) {
  const found = [];
  const walk = (value) => {
    if (Array.isArray(value)) {
      value.forEach(walk);
      return;
    }
    if (!value || typeof value !== 'object') return;
    if (value.type === 'html') found.push(value.raw);
    walk(value.tokens);
    walk(value.items);
    walk(value.header);
    walk(value.rows);
  };
  walk(Lexer.lex(body, { gfm: true }));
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
 * @returns {Array<{ tag: string, name: string, line: number }>}
 */
function unknownHtmlTags(body) {
  let tokens;
  try {
    tokens = htmlTokens(body);
  } catch {
    return [];
  }
  const masked = maskCodeRegions(body);
  const unknown = [];
  let cursor = 0;
  for (const raw of tokens) {
    for (const match of raw.replace(COMMENT, '').matchAll(TAG)) {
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

module.exports = { HTML_ELEMENTS, unknownHtmlTags };
