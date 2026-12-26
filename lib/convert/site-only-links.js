const fs = require('fs');
const path = require('path');

const { NOT_LOCAL, pathOf } = require('../paths/address');
const { openable } = require('../paths/disk-names');
const { isSiteAddress } = require('../paths/site-address');
const { isSitePage } = require('./course-scanner');

const ON_SITE = 'which is on the website only';
const WORDS_KEPT = 'and an export keeps its words without the link';

/**
 * What only the website has a page for, by the name `siteOnlyMessages` takes
 * the addresses under: what a message calls it, what an export makes of the
 * link, and what to link to instead.
 */
const KINDS = {
  mdx: [`an .mdx page, ${ON_SITE}`, WORDS_KEPT, 'a .md page'],
  page: [
    `a page outside the modules, ${ON_SITE}`,
    WORDS_KEPT,
    'a page in a module',
  ],
  linked: [
    `a page behind a symbolic link, ${ON_SITE}`,
    WORDS_KEPT,
    'the page itself',
  ],
  folder: [
    'a folder, which only the website can have a page for',
    'as it does in an export',
    'a page in a module',
  ],
};

/**
 * What of the website alone a link on a page leads to, or null: an `.mdx` page,
 * a page beside the modules such as the home page, or a folder of the course.
 *
 * @param {string} courseDir
 * @param {string} relativePath - Of the page, under `course/`.
 * @param {string} address - As the page has it.
 * @returns {'mdx'|'page'|'folder'|null}
 */
function siteOnlyKind(courseDir, relativePath, address) {
  if (!address || NOT_LOCAL.test(address) || isSiteAddress(address)) {
    return null;
  }
  const written = pathOf(address);
  if (!written) return null;
  if (isSitePage(written)) return 'mdx';
  const target = path.posix
    .join(path.posix.dirname(relativePath), written)
    .replace(/\/$/, '');
  if (target === '..' || target.startsWith('../')) return null;
  const file = openable(courseDir, path.join(courseDir, target));
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isDirectory()) return 'folder';
  const beside = !target.includes('/') && target.endsWith('.md');
  return beside && stat ? 'page' : null;
}

/**
 * What to say of the links on a page that only work on the website, one message
 * per kind. `validate` and a push say the same.
 *
 * @param {Object<string, Iterable<string>>} addresses - By kind, as the page
 *   has them.
 * @returns {string[]} To follow the name of the page and a colon.
 */
function siteOnlyMessages(addresses) {
  return Object.entries(KINDS)
    .map(([kind, words]) => [[...(addresses[kind] ?? [])], ...words])
    .filter(([found]) => found.length > 0)
    .map(
      ([found, what, inExport, instead]) =>
        `links to ${what} (${found.join(', ')}). On Canvas such a link is left as written and leads nowhere, ${inExport}. If this page goes there, link to ${instead}, or to the full address on the website.`,
    );
}

module.exports = { siteOnlyKind, siteOnlyMessages };
