const { maskCodeRegions } = require('../convert/link-resolver');
const { htmlOpeningTag } = require('../convert/html-addresses');

/**
 * What a pull would leave out of a page (`losses`, from `convertHtml`), in the
 * words an author reads. The planner says it of a page it skips and the runner
 * of one it asks about, so both take it from here.
 */

/** `<cite> (2), <pre>`: what a conversion lost, as the author reads it. */
function describeLosses(losses) {
  return losses
    .map(({ what, count }) => (count > 1 ? `${what} (${count})` : what))
    .join(', ');
}

/**
 * The HTML a file here holds, in the words `losses` has for it: a pull writes no
 * `<picture>`, whether the page on Canvas got it from this file or not.
 *
 * @param {string} raw - The whole file.
 * @returns {string[]}
 */
function markupIn(raw) {
  const found = new Set();
  const text = maskCodeRegions(raw);
  for (const [tag] of text.matchAll(htmlOpeningTag())) {
    const name = /^<([a-z][a-z0-9-]*)/i.exec(tag)?.[1].toLowerCase();
    if (!name) continue;
    // A table is a loss only where it is around other tables (`recordTable` in
    // `lib/convert/html-to-markdown.js`): any other comes back, as markdown or
    // as the HTML it is.
    if (name !== 'table') found.add(`<${name}>`);
    if (/^t[dh]$/.test(name) && /\s(?:col|row)span\s*=/i.test(tag)) {
      found.add('merged table cell');
    }
  }
  if (/<table\b(?:(?!<\/table>)[^])*?<table\b/i.test(text))
    found.add('<table>');
  return [...found];
}

/**
 * What to say of a page whose file here is not written over without a yes.
 *
 * @param {Array<{what: string, count: number}>} losses
 * @param {string[]} markup - Of the file here (`markupIn`).
 * @returns {{holds: string, here: string|null}} `here` names what the file has
 *   as well and would lose, or is null where it has none of it.
 */
function lossesSaid(losses, markup) {
  const own = losses
    .map(({ what }) => what)
    .filter((what) => markup.includes(what));
  return {
    holds:
      `the page on Canvas holds ${describeLosses(losses)}, which no pull or ` +
      'sync writes into a file',
    here:
      own.length > 0
        ? `The file here has ${own.join(', ')} as well and would lose it`
        : null,
  };
}

module.exports = { describeLosses, lossesSaid, markupIn };
