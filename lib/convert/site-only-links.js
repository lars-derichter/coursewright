const fs = require('fs');
const path = require('path');

const { NOT_LOCAL, pathOf } = require('../paths/address');
const { openable } = require('../paths/disk-names');
const { isSiteAddress } = require('../paths/site-address');
const { isSitePage, pagesBehindLinks } = require('./course-scanner');

const ON_SITE = 'which is on the website only';
const WORDS_KEPT = 'and an export keeps its words without the link';

const NOWHERE = 'leads nowhere';

/**
 * What only the website has a page for, by the name `siteOnlyMessages` takes
 * the addresses under: what a message calls it, what an export makes of the
 * link, what to link to instead, and where the link leads on Canvas when that
 * is somewhere.
 */
const KINDS = {
  home: [
    `the home page, ${ON_SITE}`,
    WORDS_KEPT,
    'a page in a module',
    'leads to the front page of Canvas',
  ],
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
    WORDS_KEPT,
    'a page in a module',
  ],
};

/**
 * Whether a page is one the website builds through a symbolic link, at its own
 * name or at that of a folder above it, as `validate` knows one
 * (`linkedPages` in cli/validate.js). The course is read only for a path that
 * has such a link in it.
 */
function isBehindLink(courseDir, target) {
  const parts = target.split('/');
  const linked = parts.some((_, at) =>
    fs
      .lstatSync(path.join(courseDir, ...parts.slice(0, at + 1)), {
        throwIfNoEntry: false,
      })
      ?.isSymbolicLink(),
  );
  return (
    linked &&
    pagesBehindLinks(courseDir).some(
      ({ file, built }) => built && file === target,
    )
  );
}

/**
 * What of the website alone a link on a page leads to, or null: the home page
 * by its address on the website (`/`), an `.mdx` page, a page beside the
 * modules, a page behind a symbolic link, or a folder of the course. No sync
 * makes an item of any of them.
 *
 * @param {string} courseDir
 * @param {string} relativePath - Of the page, under `course/`.
 * @param {string} address - As the page has it.
 * @returns {'home'|'mdx'|'page'|'linked'|'folder'|null}
 */
function siteOnlyKind(courseDir, relativePath, address) {
  if (!address || NOT_LOCAL.test(address)) return null;
  const written = pathOf(address);
  if (written === '/') return 'home';
  if (isSiteAddress(address)) return null;
  if (!written) return null;
  if (isSitePage(written)) return 'mdx';
  const target = path.posix
    .join(path.posix.dirname(relativePath), written)
    .replace(/\/$/, '');
  if (target === '..' || target.startsWith('../')) return null;
  const file = openable(courseDir, path.join(courseDir, target));
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (stat?.isDirectory()) return 'folder';
  if (!stat || !target.endsWith('.md')) return null;
  if (!target.includes('/')) return 'page';
  return isBehindLink(courseDir, target) ? 'linked' : null;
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
      ([found, what, inExport, instead, onCanvas = NOWHERE]) =>
        `links to ${what} (${found.join(', ')}). On Canvas such a link is left as written and ${onCanvas}, ${inExport}. If this page goes there, link to ${instead}, or to the full address on the website.`,
    );
}

module.exports = { siteOnlyKind, siteOnlyMessages };
