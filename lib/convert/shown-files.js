const path = require('path');

const { NOT_LOCAL, pathOf } = require('../paths/address');
const { isSiteAddress } = require('../paths/site-address');
const { carriedAddresses, htmlAddresses } = require('./html-addresses');
const { extractFileReferences, maskCodeRegions } = require('./link-resolver');
const { linksIn } = require('./site-links');

/** The folder of the course as the website's own alias names it. */
const COURSE_ALIAS = '@site/course/';

/** What an `.mdx` page takes in as a module: `import`, `require(…)`. */
const IMPORTED = /\b(?:from|import|require\s*\()\s*(["'])([^"'\n]+)\1/g;

/** A frame, and the two elements that name a file and that Canvas drops. */
const FRAMED = { embed: 'src', iframe: 'src', object: 'data' };

/**
 * The files of the course a page shows or links to in any form there is, for
 * whoever is about to delete one.
 *
 * More than `extractFileReferences`, which finds what a push uploads and
 * rewrites: also an image or a link that takes its address from a definition
 * (`![plan][r]`), one through `@site/course/`, what the website takes along
 * beside an image (`carriedAddresses`), a frame, an `<object>` and an
 * `<embed>`, and what an `.mdx` page imports. A file too many costs one that is
 * kept; one too few leaves a page with an empty place.
 *
 * @param {string} raw - The whole file.
 * @param {string} file - Its path under `course/`, with forward slashes.
 * @returns {string[]} Paths under `course/`. No page is among them, nor a file
 *   outside `course/`.
 */
function filesShownOn(raw, file) {
  const scannable = maskCodeRegions(raw);
  // Reading a page as markdown takes far longer than looking for a definition.
  const links = linksIn(raw, raw.includes(']:') ? {} : { tokens: [] });
  const imported = [...scannable.matchAll(IMPORTED)].map(([, , from]) => from);
  const found = new Set(extractFileReferences(raw, file));
  for (const address of [
    ...links
      .filter(
        ({ address, form }) => form === 'reference' || isSiteAddress(address),
      )
      .map((link) => link.address),
    ...[
      ...carriedAddresses(scannable),
      ...htmlAddresses(scannable, FRAMED),
    ].map((named) => named.address),
    ...imported.filter((from) => /^(?:\.\.?\/|@site\/)/.test(from)),
  ]) {
    const target = pathOf(address);
    if (target.startsWith(COURSE_ALIAS)) {
      found.add(path.posix.normalize(target.slice(COURSE_ALIAS.length)));
    } else if (!NOT_LOCAL.test(address) && !isSiteAddress(address)) {
      found.add(path.posix.join(path.posix.dirname(file), target));
    }
  }
  return [...found].filter(
    (ref) => path.posix.extname(ref) !== '' && !/^\.\.\/|\.mdx?$/.test(ref),
  );
}

module.exports = { filesShownOn };
