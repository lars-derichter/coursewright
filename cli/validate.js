const fs = require('fs');
const path = require('path');

const {
  scanCourse,
  findSiteOnlyPages,
  markdownPages,
  pagesBehindLinks,
  findUnreadable,
  flattenItems,
  isInternal,
} = require('../lib/convert/course-scanner');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const {
  extractFileReferences,
  maskCodeRegions,
} = require('../lib/convert/link-resolver');
const {
  configProblems,
  loadCourseConfig,
  silenceConfigWarnings,
} = require('../lib/config/course-config');
const {
  FOOTNOTE_LABEL,
  markdownTokens,
} = require('../lib/convert/markdown-tokens');
const { shownHtml, unknownHtmlTags } = require('../lib/convert/raw-html');
const { hideComments, maskCode, maskLiteral } = require('../lib/export/mask');
const {
  imagesWithoutFile,
  linksIn,
  schemeLinksAmong,
  siteAddressAdvice,
  siteLinksAmong,
} = require('../lib/convert/site-links');
const { isDraft, siteRoutes } = require('../lib/convert/site-routes');
const { siteOnlyMessages } = require('../lib/convert/site-only-links');
const { isWebUrl } = require('../lib/convert/web-url');
const {
  NOT_LOCAL,
  addressOf,
  backslashNote,
  diskPathOf,
  isMalformed,
  malformedMessage,
  pathOf,
} = require('../lib/paths/address');
const { assetStatus, outsideMessage } = require('../lib/paths/contain');
const { diskNames, spellingMessage } = require('../lib/paths/disk-names');
const { toPosixPath } = require('../lib/paths/posix');
const { fileRefUnderCourse, refFromFolder } = require('../lib/paths/file-ref');
const {
  isSiteAddress,
  needsRootSite,
  siteAddressProblem,
  staticDirectoriesFor,
} = require('../lib/paths/site-address');
const { visible, visibleLines } = require('../lib/visible-text');
const { envIsTracked } = require('../lib/project/env-in-git');
const { hashBinaryFile } = require('../lib/project/hash');
const {
  meetsOwnFolder,
  ownFolderMessage,
} = require('../lib/project/shared-folder');
const { createVisibility } = require('../lib/project/visibility');
const { homeProblems } = require('./validate-home');
const { sameIdProblems } = require('./validate-ids');
const { publishWarnings } = require('./validate-published');
const { siteValueProblems } = require('./validate-site-values');
const { svgWarnings } = require('./validate-svg');
const { sameTitleWarnings } = require('./validate-titles');
const { canvasInUse } = require('../lib/project/canvas-in-use');
const { COURSE_DIR } = require('./module-utils');
const { PROJECT_ROOT } = require('./project-root');
const {
  commentAddresses,
  isComment,
} = require('../lib/convert/comment-addresses');
const { definedTargets } = require('../lib/convert/defined-targets');
const { linkDefinitions } = require('../lib/convert/definitions');
const { inlineAddresses } = require('../lib/convert/link-target');
const { commentsMdxStopsOn } = require('../lib/convert/mdx-comments');
const {
  carriedAddresses,
  htmlAddresses,
  isRelativeAddress,
} = require('../lib/convert/html-addresses');

// A file reference written as an HTML tag that a push does not follow: `src` on
// the tags that play or frame something and `data` on `<object>`, and only when
// the value names a `_files/` path. `<img src>` and `<a href>` are not among
// them: those go up like an image and a link in markdown. The tags and the
// attributes are checked as one cross product rather than pair by pair: a pair
// it over-accepts (`<video data=>`) is the same dead relative path under another
// name, and the message prints back the pair it actually found.
//
// Two attributes stay out. A push follows the `srcset` of a `<source>`, and
// `poster` is a second path on a tag whose own `src` is the file being embedded:
// as dead on Canvas as everything here, which docs/limitations.md says.
//
// Deliberately a regex over the text rather than an HTML parse, because the
// result is a warning about a shape, not a rewrite. Unquoted attribute values
// are not matched; nothing in this project writes them.
const RAW_HTML_FILE_REF =
  /<(video|audio|source|iframe|embed|object)\b[^>]*?\s(src|data)\s*=\s*(["'])([^"']*_files\/[^"']*)\3/gi;

// The label of a link reference definition, read back off the token's own raw
// text so the warning can quote the author's spelling. Marked normalises the
// label it keys the definition under — `[Diagram]` becomes `diagram` — and a
// warning that renames what is written in the file is a warning that is harder
// to find. Non-greedy up to the first `]:`, which is where the label ends.
const DEFINITION_LABEL = /^\s*\[([\s\S]*?)\]:/;

/**
 * Every link/image reference definition in a markdown body.
 *
 * Marked rather than a regex over the text, because the question is not "does
 * this line look like a definition" but "does this project's parser resolve a
 * reference through it", and the two answers differ in both directions. A line
 * that follows a paragraph line, or one indented four spaces, looks like a
 * definition and is not one; a definition inside a blockquote or a list item
 * does not look like a top-level line and is one, resolving references
 * anywhere in the file. Lexing is local and synchronous — no network, no HTML
 * conversion — so it keeps validate's character.
 *
 * @param {Array<object>} tokens - From `markdownTokens`.
 * @returns {Array<object>} Marked's `def` tokens, outermost first.
 */
function referenceDefinitions(tokens) {
  const defs = [];
  const walk = (nested) => {
    for (const token of nested || []) {
      if (token.type === 'def') defs.push(token);
      walk(token.tokens);
      walk(token.items);
    }
  };
  walk(tokens);
  return defs;
}

// A GFM footnote definition, `[^label]: text`, at the start of a line, of a
// line of a quote or of the text of a list item: the website shows a note from
// each. It is asked of a page with its code blanked, so the blanks before it
// are those of an item and never of code. The definition is what makes
// `[^label]` a footnote at all; without one the marker is plain text in every
// output.
const FOOTNOTE_DEFINITION = new RegExp(
  `^(?:[ \\t]*>)*[ \\t]*${FOOTNOTE_LABEL}`,
  'm',
);

/**
 * The line of the body's first footnote definition outside code, comments and
 * other HTML, counted from the start of the body, or 0 when it has none. A
 * comment ends where the website ends it, with its quote for one.
 */
function firstFootnoteLine(body) {
  const masked = maskLiteral(hideComments(body).text);
  const match = FOOTNOTE_DEFINITION.exec(masked);
  return match ? masked.slice(0, match.index).split('\n').length : 0;
}

const VALID_CANVAS_TYPES = new Set([
  'page',
  'assignment',
  'discussion',
  'quiz',
  'external_url',
  'external_tool',
  'file',
]);

/**
 * The addresses of a page's reference definitions that lead out of `course/`.
 * The site build refuses such a definition whether a link uses it or not
 * (`src/plugins/remark-course-boundary.js`), in a page read as MDX too.
 *
 * @param {Array<object>} tokens - Of the page, from `markdownTokens`.
 * @param {string} itemDir - The page's folder, under `course/`.
 * @param {{ courseDir: string, projectRoot: string }} where
 * @returns {Set<string>}
 */
function definitionsOutside(tokens, itemDir, { courseDir, projectRoot }) {
  const leaves = (address) => {
    if (isSiteAddress(address)) {
      const where = { courseDir, projectDir: projectRoot };
      return siteAddressProblem(address, where) === outsideMessage(address);
    }
    if (!isRelativeAddress(address)) return false;
    const target = path.resolve(courseDir, itemDir, pathOf(address));
    return (
      target !== path.resolve(courseDir) &&
      assetStatus(courseDir, target) === 'outside'
    );
  };
  return new Set(
    referenceDefinitions(tokens)
      .map((def) => def.href || '')
      .filter(leaves),
  );
}

/**
 * The folder a path under `course/` names, as the disk spells it and `''` for
 * `course/` itself, or null when it names none.
 */
function folderAt(courseDir, file, names) {
  const onDisk = names(courseDir, file);
  if (onDisk === null) return null;
  const stat = fs.statSync(path.join(courseDir, onDisk), {
    throwIfNoEntry: false,
  });
  return stat?.isDirectory() ? onDisk : null;
}

/** The address to type on a page in `itemDir` for a path under `course/`. */
const typedFrom = (itemDir, onDisk) =>
  addressOf(path.posix.relative(itemDir, onDisk));

/**
 * What is wrong with the links and the images of a page that lead to a folder
 * of the course. Read off builds with Docusaurus 3.10: a link to one is an
 * address of the website, so the build stops on it unless a page has that very
 * address, as the page of a folder without a number does. A markdown image that
 * is a folder stops it always, and one in a tag never.
 * Nor does a link in a tag with a `target`, or in any tag of a page read as MDX.
 *
 * @param {string} relativePath - Of the page, under `course/`.
 * @param {Array<object>} links - From `linksIn`.
 * @param {object} where - As `addressProblems` takes it.
 * @param {string[]} where.unsure - Takes the warnings: what is an error in
 *   the website Coursewright sets up, said of one that has pages of its own
 *   (`ownPages` in lib/convert/site-routes.js).
 * @param {Set<string>} where.toFolders - Takes the addresses of the links that
 *   nothing is wrong with, which work on the website alone.
 * @param {(address: string) => string} where.at - What a message about an
 *   address starts with: the page, and the line for one in a definition.
 * @returns {string[]}
 */
function folderProblems(
  relativePath,
  links,
  { courseDir, names, routes, unsure, toFolders, at },
) {
  const itemDir = path.posix.dirname(relativePath);
  const problems = new Set();
  for (const { address, image, form } of links) {
    if (!isRelativeAddress(address) || isMalformed(address)) continue;
    if (image && form !== 'inline') continue;
    const written = pathOf(address);
    const target = path.posix.join(itemDir, written);
    const folder = folderAt(courseDir, target, names);
    if (folder === null) continue;
    if (form === 'jsx' || form === 'new-tab') {
      toFolders.add(address);
      continue;
    }
    const asked = target.replace(/^\.?\/?$|\/$/, '');
    const misspelt = spellingMessage(asked, folder, {
      root: courseDir,
      address,
      typed: `${typedFrom(itemDir, folder)}${written.endsWith('/') ? '/' : ''}`,
    });
    if (misspelt) {
      problems.add(`${at(address)}: ${misspelt}`);
      continue;
    }
    if (image) {
      problems.add(
        `${at(address)}: "${address}" is a folder and no image, and the website build stops on it.`,
      );
      continue;
    }
    if (routes().leadsToPage(relativePath, written)) {
      toFolders.add(address);
      continue;
    }
    const page = markdownPages(courseDir).find((file) =>
      folder === '' ? !file.includes('/') : file.startsWith(`${folder}/`),
    );
    const instead = page
      ? `a page in it, as in [text](${addressOf(path.posix.relative(itemDir, page))})`
      : 'a file in it';
    // A website with pages this run did not read may have one at that address.
    const { unread } = routes();
    if (unread) {
      unsure.push(
        `${relativePath}: link to "${address}": that is a folder, and the website as Coursewright sets it up has no page there, so its build stops on the link. Yours has pages that are not read here (${unread}): unless one of them has that address, link to ${instead}.`,
      );
      continue;
    }
    problems.add(
      `${at(address)}: broken link to "${address}": that is a folder, not a page of the website, and its build stops on a link to one. Link to ${instead}.`,
    );
  }
  return [...problems];
}

/**
 * The page a link names by its file, as a path under `course/`, or null. An
 * address from the root is one of `course/` or of the project, as the build
 * looks it up. An inline one through `@site/` gets the file itself for a
 * download, so it leads to no page.
 */
function pageLinkedTo(relativePath, { address, image, form }, where) {
  if (image || form === 'jsx' || form === 'new-tab') return null;
  const written = pathOf(address);
  if (!/\.mdx?$/.test(written) || NOT_LOCAL.test(address)) return null;
  const { courseDir, projectRoot } = where;
  if (!isSiteAddress(address)) {
    return path.posix.join(path.posix.dirname(relativePath), written);
  }
  const alias = written.startsWith('@site/');
  if (alias && form !== 'reference') return null;
  const below = written.replace(/^(?:@site)?\//, '');
  const file = [...(alias ? [] : [courseDir]), projectRoot]
    .map((dir) => path.join(dir, below))
    .find((candidate) => fs.existsSync(candidate));
  return file ? toPosixPath(path.relative(courseDir, file)) : null;
}

/**
 * The errors about the links of a page to one that says `draft: true`. Read off
 * builds with Docusaurus 3.10: it leaves the draft out and stops on a link to
 * it, in markdown, behind a reference and in a tag alike. A link on a page that
 * is left out itself it never reads, and one to a page that is unpublished as
 * well is taken off (src/plugins/remark-unpublished-links.js).
 *
 * @param {string} relativePath - Of the page, under `course/`.
 * @param {Array<object>} links - From `linksIn`.
 * @param {object} where - As `addressProblems` takes it.
 * @returns {string[]}
 */
function draftProblems(relativePath, links, where) {
  const { leftOut, pages, sitePages } = where;
  const problems = new Set();
  for (const link of links) {
    const target = pageLinkedTo(relativePath, link, where);
    // Any other file is no page, draft or not: a broken link already.
    if (!pages.has(target) && !sitePages.has(target)) continue;
    if (leftOut(target) !== 'draft') continue;
    if (leftOut(relativePath)) break;
    problems.add(
      `${relativePath}: link to "${link.address}": ${target} says \`draft: true\`, so the website leaves it out when it is built, and that build stops on a link to it. The preview shows a draft, so there the link works. Take that line out of the page, or take the link away. With \`published: false\` in its place the page is unpublished, and the build keeps the words of the link.`,
    );
  }
  return [...problems];
}

/**
 * The line of the definition for each address that an image behind a reference
 * takes from one: the address is typed there and not where the image is. An
 * address that the page also has in a link or an image of its own gets no line,
 * because one message is given for them all.
 *
 * @param {Array<object>} links - From `linksIn`, with `defined` for each that
 *   takes its address from a definition.
 * @param {string} raw - The whole file.
 * @returns {Map<string, number>}
 */
function definitionLines(links, raw) {
  const ofImages = new Set(
    links.filter((l) => l.defined && l.image).map(({ address }) => address),
  );
  for (const { address, defined } of links) {
    // An image without an address has a message of its own, wherever it is.
    if (!defined && address) ofImages.delete(address);
  }
  if (ofImages.size === 0) return new Map();
  return new Map(
    definedTargets(raw)
      .filter(({ target }) => ofImages.has(target))
      .map(({ target, line }) => [target, line]),
  );
}

/**
 * What is wrong with the links and the images of a page, an `.mdx` page of the
 * website alike.
 *
 * @param {string} relativePath - Of the page, under `course/`.
 * @param {string} raw - The whole file.
 * @param {object} where
 * @param {string} where.scannable - `raw` with its code blanked out.
 * @param {string} where.body - `raw` without its frontmatter.
 * @param {Array<object>} where.tokens - Its body, from `markdownTokens`.
 * @param {Set<string>} where.pages - Every item, by its path under `course/`.
 * @param {Set<string>} where.sitePages - Every page on the website alone.
 * @param {Set<string>} where.linked - Every page the website builds through a
 *   symbolic link, which nothing else reads.
 * @param {string} where.courseDir
 * @param {string} where.projectRoot
 * @param {boolean} where.mdx - Whether the site reads the page as MDX.
 * @param {ReturnType<typeof diskNames>} where.names - The run's own.
 * @param {() => ReturnType<typeof siteRoutes>} where.routes - Likewise.
 * @param {(file: string) => null|'draft'|'unpublished'} where.leftOut - Why
 *   the website has no page for a file that could be one.
 * @returns {{errors: string[], unsure: string[], onSite: string[],
 *   atRoot: string[],
 *   toSite: Object<string, Set<string>>,
 *   behindReference: Set<string>, linkedBehind: Set<string>}} The addresses that
 *   work on the website alone: those that start from its root or say
 *   `pathname:`, those of them that only work while the website is at the root
 *   of its address, and by kind those of what only the website has a page for
 *   (`siteOnlyMessages`). Last, the
 *   addresses of files that a link takes from a definition and no image does,
 *   and those of the definitions that lead out of `course/`, each of which is
 *   among the errors.
 */
function addressProblems(
  relativePath,
  raw,
  {
    scannable,
    body,
    tokens,
    pages,
    sitePages,
    linked,
    courseDir,
    projectRoot,
    mdx,
    names,
    routes,
    leftOut,
  },
) {
  const errors = [];
  const unsure = [];
  const itemDir = path.posix.dirname(relativePath);
  // An image behind a reference is to the website the same image written inline
  // (src/plugins/remark-reference-images.js), so it is that here from now on.
  const all = linksIn(raw, { mdx, tokens }).map((link) => ({
    ...link,
    defined: link.form === 'reference',
    form: link.image && link.form === 'reference' ? 'inline' : link.form,
  }));
  const definedAt = definitionLines(all, raw);
  /** What a message about an address starts with. */
  const at = (address) =>
    definedAt.has(address)
      ? `${relativePath}:${definedAt.get(address)}`
      : relativePath;
  const commented = commentAddresses(body, mdx);
  for (const { address, image } of commented.links) {
    errors.push(
      `${at(address)}: the address of ${image ? 'an image' : 'a link'} is a comment, <${address}>, and the website build stops on it. Write the address where the comment stands, or take the brackets away.`,
    );
  }
  // The build looks for the file of every image in markdown, which an address
  // of `#top` or `?x=1` does not name. It leaves an `<img>` and a link alone.
  const fileless = new Set();
  for (const { image, address } of imagesWithoutFile(tokens)) {
    if (address) {
      fileless.add(address);
      continue;
    }
    errors.push(
      `${image.endsWith(']') ? at('') : relativePath}: the image ${image.replace(/\s+/g, ' ')} has no address, and the website build stops on it. Write the address of its file there, or take the image away.`,
    );
  }
  for (const address of fileless) {
    errors.push(
      `${at(address)}: the address of an image, "${address}", names no file, and the website build stops on it. Write the address of its file there, or take the image away.`,
    );
  }
  // No build stops on these, so each is a warning: the page is made, and shows
  // its students something else than its author meant.
  for (const { comment, image, isBefore } of commented.others) {
    unsure.push(
      `${relativePath}: a comment, ${comment}, stands ${isBefore ? 'before' : 'behind'} the address of ${image ? 'an image' : 'a link'}, so the website makes no ${image ? 'image' : 'link'} of it and shows the brackets as text. Take the comment out of the parentheses.`,
    );
  }
  for (const { comment, label } of commented.definitions) {
    unsure.push(
      `${relativePath}: a comment, ${comment}, stands in the definition [${label}], so the website reads no definition there: it shows the line as text, and what uses [${label}] as text too. Take the comment out of that line.`,
    );
  }
  // Those are reported, and one in code or in a comment is no link. Behind a
  // comment the address is read as that comment, and right before one it runs
  // on into it; before one with a space between, it is the address that was
  // typed, and its file is looked for like any other.
  const noLinks = new Set(
    commented.others
      .filter(({ address, isBefore }) => isBefore || address.includes('<!--'))
      .map(({ address }) => address),
  );
  const isDone = ({ address }) => isComment(address) || noLinks.has(address);
  const links = all.filter((link) => !isDone(link));
  /** Whether images alone have the address, and no link on the page. */
  const isOfImages = (address) => {
    const uses = links.filter((link) => link.address === address);
    return uses.length > 0 && uses.every(({ image }) => image);
  };
  /** The paths no more is to be said of. */
  const done = new Set(
    all
      .filter(isDone)
      .map(({ address }) =>
        path.posix.normalize(path.posix.join(itemDir, pathOf(address))),
      ),
  );
  const hrefs = [];
  // The destination as check-links and a push read it, which is how the
  // website does: angle brackets off (with the spaces they allow kept), a
  // title dropped, parentheses that balance kept and an entity read.
  for (const { dest: href } of inlineAddresses(scannable, raw)) {
    if (!isSiteAddress(href) && !isDone({ address: href })) hrefs.push(href);
  }
  const carried = carriedAddresses(scannable);
  for (const { address } of [...htmlAddresses(scannable), ...carried]) {
    if (!isSiteAddress(address)) hrefs.push(address);
  }
  // A link that takes its address from a definition, `[plan][r]`. The site
  // follows one to a page as it does an inline link, so it is checked as one.
  // To any other file it does not: an inline link to `_files/plan.pdf` is
  // turned into the file's address on the website, and this one is left as
  // written, a path the build then finds no page at and stops on, the file
  // being there or not. An image that takes its address from one is shown, and
  // the build stops when its file is not there, as on any other image.
  const behindReference = new Set();
  // Every address a link takes from a definition, a file or not.
  const linkedBehind = new Set();
  const shown = new Set();
  const definedOutside = definitionsOutside(tokens, itemDir, {
    courseDir,
    projectRoot,
  });
  // About the definition and no link, so its own line, whatever uses it, and
  // where nothing does: `definedTargets` leaves those out, so each definition
  // of the page is asked first, the first of an address last.
  const linesOutside = new Map(
    definedOutside.size === 0
      ? []
      : [
          ...linkDefinitions(body)
            .map(({ href, line }) => [href, linesBefore(raw, body) + line])
            .reverse(),
          ...definedTargets(raw).map(({ target, line }) => [target, line]),
        ].map(([address, line]) => [address, `:${line}`]),
  );
  for (const address of definedOutside) {
    errors.push(
      `${relativePath}${linesOutside.get(address) ?? ''}: reference-style definition ${outsideMessage(address)}`,
    );
  }
  for (const { address, image, defined } of links) {
    if (!defined) continue;
    if (!isRelativeAddress(address) || definedOutside.has(address)) continue;
    if (image) {
      shown.add(address);
      continue;
    }
    if (isMalformed(address)) continue;
    linkedBehind.add(address);
    const pathPart = pathOf(address);
    if (/\.mdx?$/.test(pathPart)) {
      hrefs.push(address);
    } else if (
      path.posix.extname(pathPart) &&
      folderAt(courseDir, path.posix.join(itemDir, pathPart), names) === null
    ) {
      behindReference.add(address);
    }
  }
  hrefs.push(...shown);
  for (const address of behindReference) {
    errors.push(
      `${relativePath}: broken link to "${address}": the website does not follow a link to a file behind a reference, and its build stops on one. Write the link inline: [text](${address})`,
    );
  }
  // A page of the website alone can name another by its address there, in any
  // form. One that also goes to Canvas has to name the file.
  const siteOnly = sitePages.has(relativePath);
  const leadsToPage = (address) =>
    siteOnly && routes().leadsToPage(relativePath, pathOf(address));
  /** Whether a page this run did not read may have the address, and says so. */
  const mayLeadToPage = (address) => {
    if (!siteOnly || path.posix.extname(pathOf(address))) return false;
    const { unread } = routes();
    if (!unread) return false;
    unsure.push(
      `${relativePath}: link to "${address}": the website as Coursewright sets it up has no page there, so its build stops on the link. Yours has pages that are not read here (${unread}): unless one of them has that address, link to the page's file.`,
    );
    return true;
  };
  // An address from the root of the site, or through `@site/`: what the
  // build finds is right, and works on the website alone.
  const onSite = new Set();
  // What only the website has a page for (`siteOnlyMessages`).
  const toSite = {
    home: new Set(),
    mdx: new Set(),
    page: new Set(),
    linked: new Set(),
    folder: new Set(),
  };
  const fromRoot = [];
  const withScheme = [];
  const atRoot = new Set();
  const siteErrors = new Set();
  /** Whether an address from the root names a folder: the root, or one there. */
  const isSiteFolder = (address) => {
    const target = diskPathOf(address);
    if (target === '/') return true;
    const inProject = target.startsWith('@site/');
    const dirs = inProject ? [projectRoot] : staticDirectoriesFor(projectRoot);
    const below = target.slice(inProject ? '@site/'.length : 1);
    return dirs.some((dir) =>
      fs
        .statSync(path.join(dir, below), { throwIfNoEntry: false })
        ?.isDirectory(),
    );
  };
  for (const { address, image, form, defined } of siteLinksAmong(links)) {
    if (defined && definedOutside.has(address)) continue;
    if (!image && leadsToPage(address)) continue;
    const ofImages = isOfImages(address);
    const problem = isMalformed(address)
      ? malformedMessage(address, { ofImages })
      : siteAddressProblem(address, {
          image,
          ofImages,
          form,
          courseDir,
          projectDir: projectRoot,
          siteOnly,
          names,
        });
    // To the build an image in markdown is a file, and it stops on a folder,
    // as it does on one of the course (`folderProblems`).
    if (
      image &&
      form === 'inline' &&
      !isMalformed(address) &&
      problem !== outsideMessage(address) &&
      isSiteFolder(address)
    ) {
      siteErrors.add(
        `${at(address)}: "${address}" is a folder and no image, and the website build stops on it.`,
      );
      continue;
    }
    if (problem) {
      const route =
        !image &&
        address.startsWith('/') &&
        problem !== outsideMessage(address);
      if (route && mayLeadToPage(address)) continue;
      siteErrors.add(`${at(address)}: ${problem}`);
    } else if (pathOf(address) === '/') {
      if (!image) toSite.home.add(address);
    } else {
      onSite.add(address);
      fromRoot.push({ address, image });
      if (needsRootSite(address, { image, form })) atRoot.add(address);
    }
  }
  for (const { address, image, onSite: works } of schemeLinksAmong(links)) {
    if (works) {
      onSite.add(address);
      withScheme.push({ address, image });
      continue;
    }
    siteErrors.add(
      isOfImages(address)
        ? `${at(address)}: image "${address}", a file on your own computer, which nobody else can open. Put a copy in a _files/ folder of the course and write its path from this page.`
        : `${at(address)}: link to "${address}", a file on your own computer, which nobody else can open. Put a copy in a _files/ folder of the course and link to that.`,
    );
  }
  errors.push(...siteErrors);
  /** The message about a path under `course/` that is misspelt, or null. */
  const misspelt = (target, { opens = false, address } = {}) => {
    const onDisk = names(courseDir, target);
    return spellingMessage(target, onDisk, {
      root: courseDir,
      opens,
      address,
      typed: onDisk === null ? undefined : typedFrom(itemDir, onDisk),
    });
  };
  /** The links and images on the page that lead to a path under `course/`. */
  const linksTo = (target) =>
    links.filter(
      ({ address }) =>
        isRelativeAddress(address) &&
        path.posix.join(itemDir, pathOf(address)) === target,
    );
  /** The addresses of the images that name a page. */
  const ofPages = new Set();
  const isOfAnImage = (address) =>
    links.some((link) => link.address === address && link.image);
  for (const href of hrefs) {
    if (NOT_LOCAL.test(href)) continue;
    // As the site build reads it: the query and the fragment off, and `%20` a
    // space. The build fails on an escape that does not decode, in these words.
    const pathPart = pathOf(href);
    const resolved = path.posix.normalize(path.posix.join(itemDir, pathPart));
    if (isMalformed(href)) {
      done.add(resolved);
      errors.push(
        `${at(href)}: ${malformedMessage(href, { ofImages: isOfImages(href) })}`,
      );
      continue;
    }
    if (!/\.mdx?$/.test(pathPart)) continue;

    // An image of a page: the build takes the page's file for the image and
    // passes, so this is a warning. A link to it on the same page is read on.
    if (pages.has(resolved) || sitePages.has(resolved)) {
      if (isOfAnImage(href)) ofPages.add(href);
      if (isOfImages(href)) continue;
    }

    if (sitePages.has(resolved)) {
      toSite[pathPart.endsWith('.mdx') ? 'mdx' : 'page'].add(href);
    } else if (linked.has(resolved)) {
      toSite.linked.add(href);
    } else if (!pages.has(resolved)) {
      // The build looks a page up by its name, letter for letter, so it stops
      // on the other form of an accented letter on every system.
      const problem =
        misspelt(resolved, { address: href }) ??
        `${isOfImages(href) ? 'broken image' : 'broken link to'} "${href}" (resolved: ${resolved})${backslashNote(pathPart)}`;
      errors.push(`${at(href)}: ${problem}`);
    } else if (/[^\0-\x7f]/.test(resolved)) {
      // The page is there by this name, and git may commit it under another.
      const problem = misspelt(resolved, { address: href });
      if (problem) errors.push(`${at(href)}: ${problem}`);
    }
  }

  for (const address of ofPages) {
    unsure.push(
      `${at(address)}: the address of an image, "${address}", is a page and no image: the website and Canvas show no image there, and a PDF export stops on it. Write the address of the image's file, or link to the page, as in [text](${address}).`,
    );
  }

  errors.push(
    ...folderProblems(relativePath, links, {
      courseDir,
      names,
      routes,
      unsure,
      toFolders: toSite.folder,
      at,
    }),
    ...draftProblems(relativePath, links, {
      courseDir,
      projectRoot,
      leftOut,
      pages,
      sitePages,
    }),
  );

  // Check file references exist on disk
  try {
    const refs = new Set(extractFileReferences(raw, relativePath));
    // And what the website takes along beside those, and a push does not: what
    // is beside an image in HTML, and an image that has a definition.
    for (const { address } of carried) {
      const file = diskPathOf(address);
      if (!isRelativeAddress(address) || !path.posix.extname(file)) continue;
      refs.add(path.posix.join(itemDir, file));
    }
    for (const address of shown) {
      const file = diskPathOf(address);
      if (/\.mdx?$/.test(file)) continue;
      refs.add(path.posix.join(itemDir, file));
    }
    // The address that leads to a file as the page has it, which is what a
    // push prints of one outside course/ and what the author looks for.
    const typedFor = (ref) =>
      [...hrefs, ...shown].find(
        (address) =>
          isRelativeAddress(address) &&
          path.posix.join(itemDir, diskPathOf(address)) === ref,
      ) ?? ref;
    for (const ref of refs) {
      const file = path.resolve(courseDir, ref);
      const status = assetStatus(courseDir, file);
      const isFolder = folderAt(courseDir, ref, names) !== null;
      if (isFolder && (status !== 'outside' || /^\.\/?$/.test(ref))) continue;
      if (status === 'outside') {
        errors.push(
          `${relativePath}: referenced file ${outsideMessage(typedFor(ref))}`,
        );
        continue;
      }
      if (done.has(ref)) continue;
      const leading = linksTo(ref).map(({ address }) => address);
      // Two spellings of an address may lead to one file, and have no one line.
      const starts = new Set(leading.map(at));
      const start = starts.size === 1 ? at(leading[0]) : relativePath;
      const problem = misspelt(ref, {
        opens: status !== 'missing',
        address: leading[0],
      });
      if (problem) {
        errors.push(`${start}: ${problem}`);
      } else if (status === 'missing') {
        const to = siteOnly ? linksTo(ref) : [];
        const route = to.length > 0 && to.every(({ image }) => !image);
        const { address } = to[0] ?? {};
        if (route && (leadsToPage(address) || mayLeadToPage(address))) continue;
        // As the address has it, and not as `diskPathOf` does on Windows.
        const written = ref.replaceAll('%5C', '\\');
        errors.push(
          `${start}: referenced file not found: ${written}${backslashNote(written)}`,
        );
      }
    }
  } catch {
    // extractFileReferences may fail on unusual content
  }
  return {
    errors,
    unsure,
    onSite: [...onSite],
    onSiteAdvice: siteAddressAdvice(fromRoot, withScheme),
    atRoot: [...atRoot],
    toSite,
    behindReference,
    linkedBehind,
    definedOutside,
  };
}

/** The warning about addresses that need a website at the root of its address. */
function rootSiteWarnings(relativePath, atRoot) {
  if (atRoot.length === 0) return [];
  return [
    `${relativePath}: an address in an HTML tag works only while the website is at the root of its address (${atRoot.join(', ')}), as on https://example.org/ and not on https://example.org/course/. Write it inline, as ![alt](${atRoot[0]}) or [text](${atRoot[0]}), and it works on both.`,
  ];
}

/**
 * How many lines of a file come before its body, so a line found in the body is
 * reported as the line the author sees in the editor. gray-matter's `content`
 * is a suffix of what it was handed.
 */
const linesBefore = (raw, body) =>
  raw.slice(0, raw.length - body.length).split('\n').length - 1;

/**
 * The warnings about a tag no HTML element has. GitHub Flavored Markdown reads
 * `<String>` in `List<String>` as a tag, so the build passes and the word is
 * gone from the page, on the site and on Canvas alike. One for each tag and
 * line.
 */
function tagWarnings(relativePath, raw, body, tokens) {
  const before = linesBefore(raw, body);
  return [
    ...new Set(
      unknownHtmlTags(body, tokens).map(
        ({ tag, line }) =>
          `${relativePath}:${before + line}: ${tag} reads as an HTML tag that does not exist, not as text, so it does not show on the page. Put code in backticks (\`List<String>\`), or write the < as \\<.`,
      ),
    ),
  ];
}

/**
 * The warning about the versions of an image that Canvas never shows: it stores
 * an `<img>` without its `srcset`, whatever is in it (measured on 27 December
 * 2026). One for a page, with the line of the first that is no code.
 */
function srcsetWarnings(relativePath, raw, body) {
  const masked = maskCode(body);
  const [first] = htmlAddresses(masked, { img: 'srcset' });
  if (!first) return [];
  const line =
    linesBefore(raw, body) + masked.slice(0, first.at).split('\n').length;
  return [
    `${relativePath}:${line}: Canvas drops the srcset of an <img>, so students there see the image in its src and none of the others. Canvas keeps the srcset of a <source> in a <picture>: write <picture><source srcset="…"><img src="…"></picture>.`,
  ];
}

/**
 * The warnings about a comment that ends before its `-->`, with text below that
 * its author may have meant to hide: a solution, for one. A comment that starts
 * its line outside a tag runs over an empty line; one in a block of HTML ends
 * there with the block.
 *
 * About one without a `-->` that is not among those: it hides the rest of the
 * page, or of the quote, the list item or the footnote it is in. Of one that is
 * cut the line above says more, so that one stands alone.
 *
 * And about a `<!--` that starts none, behind other text on its line and with
 * its `-->` outside its paragraph or its cell: every output shows that one as
 * the text it is, with all that its author wrote behind it.
 */
function commentWarnings(relativePath, raw, body) {
  const before = linesBefore(raw, body);
  const { cut, unclosed, asText } = hideComments(body);
  const shown = asText.map(
    (line) =>
      `${relativePath}:${before + line}: the \`<!--\` here starts no comment, so it is shown to students with what is behind it. A comment behind other text on its line has to close in its paragraph, and in a table in its cell: write the \`-->\` before the next empty line, or start the comment on a line of its own. For the characters themselves, write \`\\<!--\`.`,
  );
  const ended = cut.map(({ line, atEmptyLine }) => {
    const [end, advice] = atEmptyLine
      ? [
          'at the empty line below it, because it stands in a block of HTML. What is below the empty line',
          'Leave no empty line in a comment between two tags, or put the comment outside the tags.',
        ]
      : [
          'with the quote, the list item or the tag it is in. What is below that',
          'Put the comment on lines of its own, outside them.',
        ];
    return `${relativePath}:${before + line}: the comment that starts here ends ${end} is shown to students. ${advice}`;
  });
  const open = unclosed.map(({ line, holder, isMoreBelow }) => {
    const rest = holder === 'page' ? 'page' : `${holder} it is in`;
    const below = isMoreBelow
      ? ', and what is below that is shown to students'
      : '';
    return `${relativePath}:${before + line}: nothing closes the comment that starts here, so it hides the rest of the ${rest}${below}. Write the \`-->\` where the comment ends.`;
  });
  return [...ended, ...open, ...shown];
}

/** What is wrong with a comment the build stops on, and what to do, by kind. */
const MDX_COMMENTS = {
  open: [
    'nothing closes the comment that starts here',
    'Write the `-->` where the comment ends.',
  ],
  inline: [
    'the comment that starts here does not close in its paragraph, its heading or its cell',
    'Write the `-->` there, or start the comment on a line of its own. For the characters themselves, write `\\<!--`.',
  ],
  tag: [
    'a comment stands on one line with the tag or the `{…}` before it',
    'Put the comment on a line of its own.',
  ],
  empty: [
    'this comment has nothing in it',
    'Take it out, or write something between `<!--` and `-->`.',
  ],
};

/**
 * What is said of the comments in a page the website reads as MDX, where none of
 * `commentWarnings` holds: one without a `-->` hides nothing and is no text, it
 * stops the build, and one between two tags goes on over an empty line. An error
 * for each the build stops on (`commentsMdxStopsOn`).
 *
 * A page that also goes to Canvas and into an export is read there as it is in
 * any course. Once its build passes, the one difference is a comment that ends
 * before its `-->` there and not on the website, and that is a warning.
 *
 * @param {string} relativePath - Of the page, under `course/`.
 * @param {string} raw - The whole file.
 * @param {string} body - The same without its frontmatter.
 * @param {{ siteOnly: boolean }} where - Whether only the website has the page.
 * @returns {{errors: string[], warnings: string[]}}
 */
function mdxCommentProblems(relativePath, raw, body, { siteOnly }) {
  const before = linesBefore(raw, body);
  const errors = commentsMdxStopsOn(body).map(({ line, kind }) => {
    const [problem, advice] = MDX_COMMENTS[kind];
    return `${relativePath}:${before + line}: ${problem}, and the website build stops on it, because it reads this page as MDX. ${advice}`;
  });
  if (siteOnly || errors.length > 0) return { errors, warnings: [] };
  const warnings = hideComments(body).cut.map(
    ({ line }) =>
      `${relativePath}:${before + line}: on Canvas and in an export the comment that starts here ends at an empty line, or with the block it is in, and what is below that is shown to students. The website reads this page as MDX and hides it up to the \`-->\`. Leave no empty line in the comment, or put it on lines of its own, outside every tag and quote.`,
  );
  return { errors, warnings };
}

/**
 * The warnings about a file reference in an HTML tag a push does not follow. It
 * uploads and rewrites what `extractFileReferences` finds, and a player or a
 * frame is not among that, so the tag reaches Canvas with the relative path
 * intact and nothing behind it. An example in code does not count, and neither
 * does a tag in a comment, which no output shows.
 */
function playerWarnings(relativePath, tokens) {
  const warnings = new Set();
  for (const html of shownHtml(tokens)) {
    for (const match of html.matchAll(RAW_HTML_FILE_REF)) {
      const [, tag, attr, , href] = match;
      // An absolute or protocol URL that happens to contain "_files/" points
      // somewhere real; only a relative path is the broken case.
      if (!isRelativeAddress(href)) continue;
      // Markdown has no embed syntax, so a plain link is what is suggested:
      // that is the shape push uploads and repoints, and Canvas gives an
      // uploaded media file a player of its own.
      warnings.add(
        `${relativePath}: raw HTML <${tag.toLowerCase()} ${attr.toLowerCase()}="${href}"> will not sync. Push uploads and rewrites links and images only, so this one reaches Canvas as a dead relative path. Write it as [text](${href}) instead.`,
      );
    }
  }
  return [...warnings];
}

/**
 * Why the website leaves out a page, asked of one that a link names: each file
 * is read once a run. One that is unpublished is that before it is a draft, as
 * in the build. Null for a page that is there, and for a file that is not.
 *
 * @returns {(file: string) => null|'draft'|'unpublished'}
 */
function pagesLeftOut(courseDir, projectRoot) {
  const { hidesItem } = createVisibility({
    projectDir: projectRoot,
    courseDir,
  });
  const answers = new Map();
  const answerFor = (file) => {
    try {
      const raw = fs.readFileSync(path.join(courseDir, file), 'utf8');
      const data = parseFrontmatter(raw).data ?? {};
      if (hidesItem(file, data)) return 'unpublished';
      return isDraft(data) ? 'draft' : null;
    } catch {
      return null;
    }
  };
  return (file) => {
    if (!answers.has(file)) answers.set(file, answerFor(file));
    return answers.get(file);
  };
}

/**
 * The pages the website has through a symbolic link, by what the build does
 * with them. It leaves out a draft and a page that is unpublished, and stops on
 * any other whose file is no page of the website itself.
 *
 * @returns {{stops: Array<object>, built: Set<string>}} The entries of
 *   `pagesBehindLinks` the build stops on, and the pages a link may name: the
 *   ones it builds and the unpublished ones among them.
 */
function linkedPages(courseDir, projectRoot) {
  const { hidesItem } = createVisibility({
    projectDir: projectRoot,
    courseDir,
  });
  const stops = [];
  const built = new Set();
  for (const entry of pagesBehindLinks(courseDir)) {
    let data = {};
    try {
      const raw = fs.readFileSync(path.join(courseDir, entry.file), 'utf8');
      data = parseFrontmatter(raw).data ?? {};
    } catch {
      // A page the build stops on for its own reason as well.
    }
    if (isDraft(data)) continue;
    // A link to a page that is unpublished is taken off in the build, so it
    // passes like one to a page that is there.
    if (entry.built) built.add(entry.file);
    else if (!hidesItem(entry.file, data)) stops.push(entry);
  }
  return { stops, built };
}

/** Why the website has no page of its own for a file under `course/`. */
function whyNoPage(real) {
  if (!/\.mdx?$/.test(real)) return 'which is no markdown file';
  if (real.split('/').some(isInternal)) {
    return 'which the website leaves out, as it does every name that starts with _ or a dot';
  }
  return 'which is nested too deep to be a page of the website';
}

/**
 * One error for each symbolic link that gives the website a page it stops on:
 * one from outside the course, or one from a file in it that is no page of the
 * website itself.
 */
function linkedPageErrors(stops) {
  const byLink = new Map();
  for (const entry of stops) {
    if (!byLink.has(entry.link)) byLink.set(entry.link, entry);
  }
  return [...byLink.values()].map(({ link, file, real }) => {
    if (real === null) {
      return link === file
        ? `${link}: a symbolic link to a page outside course/, and the website build stops on it. Put the page itself here, or take the link away.`
        : `${link}: a symbolic link to a folder outside course/ with a page in it (${file}), and the website build stops on that page. Put the folder itself here, or take the link away.`;
    }
    return link === file
      ? `${link}: a symbolic link to ${real}, ${whyNoPage(real)}, and the website build stops on the link. Put the page itself here, or take the link away.`
      : `${link}: a symbolic link to a folder with a page in it (${file}) that is ${real} itself, ${whyNoPage(real)}, and the website build stops on that page. Put the folder itself here, or take the link away.`;
  });
}

/**
 * Validate scanned modules against the files on disk.
 * Collects messages instead of printing them, so it can be unit tested. A
 * control character in what a message quotes is shown as an escape.
 *
 * @param {Array<object>} modules - Modules from scanCourse().
 * @param {string} courseDir - Absolute path to the scanned course directory.
 * @param {string} [projectRoot] - Repo root, which `quiz_ref` is resolved from.
 * @returns {{ errors: string[], warnings: string[] }}
 */
function validateModules(modules, courseDir, projectRoot = PROJECT_ROOT) {
  const errors = [];
  const warnings = [];
  // Every message is one line but the ones that quote the YAML of a page.
  const quotesYaml = new Set();
  const report = (messages) =>
    messages.map((message) =>
      quotesYaml.has(message) ? message : visible(message),
    );
  const unreadablePage = (error, file) => {
    const message = error.describe(file);
    quotesYaml.add(message);
    errors.push(message);
  };
  // The items whose frontmatter the loop below already reported as unreadable.
  const unreadable = new Set();
  // A course that reads `.md` as MDX writes components as tags (`<Tabs>`),
  // and its build stops by itself on a tag that is none, so the warning about
  // a tag no HTML element has would name every component and add nothing.
  const readsMdx = loadCourseConfig(projectRoot).markdown.mdx;
  // What only a sync does wrong is no matter in a course without one.
  const onCanvas = canvasInUse({ projectRoot });

  // Build a set of all known relative paths for link validation
  const allPaths = new Set();
  for (const mod of modules) {
    const flatItems = flattenItems(mod.items);
    for (const item of flatItems) {
      if (item.relativePath) {
        allPaths.add(item.relativePath);
      }
    }
  }

  const sitePages = new Set(findSiteOnlyPages(courseDir));
  const behindLinks = linkedPages(courseDir, projectRoot);
  const leftOut = pagesLeftOut(courseDir, projectRoot);
  const names = diskNames();
  // Every page is read for it, and a link to a folder is rare.
  let ofSite = null;
  const routes = () => (ofSite ??= siteRoutes(courseDir, projectRoot));
  /** The message about a path in the frontmatter that is misspelt, or null. */
  const misspeltPath = (root, file, { written, from = root }) => {
    const wanted = toPosixPath(path.relative(root, file));
    const onDisk = names(root, wanted);
    // No address, so nothing in it is escaped.
    const typed = toPosixPath(
      path.relative(from, path.resolve(root, onDisk ?? wanted)),
    );
    return spellingMessage(wanted, onDisk, {
      root,
      opens: fs.existsSync(file),
      address: written,
      typed,
    });
  };

  /**
   * What is wrong with the file a page is a card for. The same question push
   * asks before it uploads, so an asset that would be refused there is an error
   * here first. A reference that leaves course/, by `../` or through a symlink,
   * is reported as that rather than as missing: moving the file is the fix
   * either way. A backslash in one that names its file gets a warning.
   */
  const checkFileRef = (file, data) => {
    const { canvas_type: type, file_ref: ref } = data;
    if (type !== 'file' || !ref || typeof ref !== 'string') return;
    const folder = path.dirname(path.resolve(courseDir, file));
    const refPath = fileRefPath(folder, ref);
    const status = assetStatus(courseDir, refPath);
    const spelled =
      status !== 'outside' &&
      misspeltPath(courseDir, refPath, { written: ref, from: folder });
    if (status === 'outside') {
      errors.push(`${file}: file_ref ${outsideMessage(ref)}`);
    } else if (spelled) {
      errors.push(`${file}: file_ref ${spelled}`);
    } else if (status === 'missing') {
      errors.push(`${file}: file_ref not found: ${ref}`);
    } else if (status === 'not-a-file') {
      errors.push(`${file}: file_ref names a folder, not a file: ${ref}`);
    } else if (ref.includes('\\')) {
      warnings.push(`${file}: ${backslashAdvice('file_ref', ref)}`);
    }
  };

  for (const mod of modules) {
    if (meetsOwnFolder(mod.folderName)) {
      errors.push(`${mod.folderName}: ${ownFolderMessage(mod.folderName)}`);
    }

    // Check module naming convention
    if (!mod.folderName.match(/^\d{2}-/)) {
      warnings.push(
        `${mod.folderName}: folder name should start with a two-digit prefix (e.g. 01-)`,
      );
    }

    const flatItems = flattenItems(mod.items);

    for (const item of flatItems) {
      if (item.type === 'subheader') continue;
      // Raw binaries dropped in a module folder: no frontmatter, no body,
      // nothing to validate. Markdown wrappers (canvas_type: file) are
      // validated like any other item.
      if (item.canvasType === 'file' && !item.file.endsWith('.md')) continue;

      const filePath = path.resolve(courseDir, item.relativePath);

      // Check naming convention
      if (!item.file.match(/^\d{2}-/)) {
        warnings.push(
          `${item.relativePath}: filename should start with a two-digit prefix`,
        );
      }

      // Validate frontmatter
      let raw;
      try {
        raw = fs.readFileSync(filePath, 'utf8');
      } catch (err) {
        errors.push(`${item.relativePath}: cannot read file: ${err.message}`);
        continue;
      }

      let data;
      let body;
      try {
        ({ data, content: body } = parseFrontmatter(raw));
      } catch (err) {
        unreadablePage(err, item.relativePath);
        unreadable.add(item.relativePath);
        continue;
      }

      // Check for a level-1 heading at the top of the body. The frontmatter
      // title is the heading in every output: Canvas renders the page name,
      // Docusaurus synthesises an H1 from the title, and the exporters write it
      // above the body. An H1 in the body is a second heading below it on
      // Canvas and in an export, and on the website it takes the place of the
      // title, which stays in the sidebar and the browser tab alone.
      //
      // The first non-blank line is the whole check, and that is enough. An H1
      // inside a fenced code block cannot be the first non-blank line, because
      // the opening fence would be that line instead; an indented code block
      // cannot be it either, since `^#` allows no leading space. And `\s` after
      // the `#` rules out `##`, so a section heading never matches.
      //
      // The other form of one, text with a line of `=` under it, is asked of
      // the tokens: the text may take several lines, or be none.
      const tokens = markdownTokens(body);
      const firstLine = body.split('\n').find((line) => line.trim() !== '');
      const [first] = tokens.filter(({ type }) => type !== 'space');
      const isUnderlined =
        first?.type === 'heading' &&
        first.depth === 1 &&
        /\n {0,3}=+[ \t]*$/.test(first.raw.trimEnd());
      if (isUnderlined || (firstLine && /^#\s+\S/.test(firstLine))) {
        const where = isUnderlined ? ' with a line of = under it' : '';
        warnings.push(
          `${item.relativePath}: the body opens with a level-1 heading, "${firstLine.trim()}"${where}. The frontmatter title is already the heading of the page: Canvas and every export show this line as a second heading below it, and the website shows it in place of the title. Remove it and open the first section with ##.`,
        );
      }

      if (readsMdx) {
        const ofComments = mdxCommentProblems(item.relativePath, raw, body, {
          siteOnly: false,
        });
        errors.push(...ofComments.errors);
        warnings.push(...ofComments.warnings);
      } else {
        warnings.push(...tagWarnings(item.relativePath, raw, body, tokens));
        warnings.push(...commentWarnings(item.relativePath, raw, body));
      }

      // Footnotes are GitHub Flavored Markdown, and the site and the exports
      // render them; the Canvas converter does not yet, so there the marker
      // and the note arrive as plain text, which is nothing to a course that
      // does not use Canvas.
      const footnoteLine = onCanvas && firstFootnoteLine(body);
      if (footnoteLine) {
        warnings.push(
          `${item.relativePath}:${linesBefore(raw, body) + footnoteLine}: footnotes show on the website and in PDF and Word exports only. On Canvas the marker and the note arrive as plain text; write the note in the text or as a link if the page goes to Canvas.`,
        );
      }

      // Check canvas_type
      if (data.canvas_type && !VALID_CANVAS_TYPES.has(data.canvas_type)) {
        errors.push(
          `${item.relativePath}: unknown canvas_type "${data.canvas_type}" (expected: ${[...VALID_CANVAS_TYPES].join(', ')})`,
        );
      }

      // Check external_url has a URL
      if (data.canvas_type === 'external_url' && !data.external_url) {
        errors.push(
          `${item.relativePath}: external_url type requires an external_url field`,
        );
      }

      // An LTI link is nothing without its launch URL: that URL, not a tool id,
      // is what Canvas resolves the tool from.
      if (data.canvas_type === 'external_tool' && !data.external_url) {
        errors.push(
          `${item.relativePath}: external_tool type requires an external_url field (the tool's launch URL)`,
        );
      }

      // A quiz item is a reference, not a source: the questions live in the QTI
      // package it names and in Canvas, never in this file. The path is relative
      // to the repo root, because the zip lives under evaluations/, outside
      // course/.
      //
      // A missing quiz_ref is a warning, not an error. A quiz pulled from Canvas
      // has never had one — Canvas does not know the zip exists — so erroring
      // would make every pull of a Canvas-authored quiz produce a tree that
      // fails validation. It is still worth saying out loud, because a quiz with
      // no local package is exactly the one a rollover cannot rebuild.
      //
      // A quiz_ref that names a file which is not there is a different thing: a
      // reference the author wrote and the repo cannot honour. That is an error.
      if (data.canvas_type === 'quiz') {
        if (!data.quiz_ref || typeof data.quiz_ref !== 'string') {
          warnings.push(
            `${item.relativePath}: quiz has no quiz_ref, so a rollover to a fresh Canvas course cannot rebuild it. Point quiz_ref at the QTI zip (relative to the repo root) once you have one.`,
          );
        } else {
          // A path as a `file_ref` is: a backslash stands between two folders.
          const refPath = fileRefPath(projectRoot, data.quiz_ref);
          const spelled = misspeltPath(projectRoot, refPath, {
            written: data.quiz_ref,
          });
          if (spelled) {
            errors.push(`${item.relativePath}: quiz_ref ${spelled}`);
          } else if (!fs.existsSync(refPath)) {
            errors.push(
              `${item.relativePath}: quiz_ref not found: ${data.quiz_ref} (resolved from the repo root)`,
            );
          } else if (data.quiz_ref.includes('\\')) {
            warnings.push(
              `${item.relativePath}: ${backslashAdvice('quiz_ref', data.quiz_ref)}`,
            );
          }
        }
      }

      // Check file wrapper has a file_ref pointing at a file on disk
      const { canvas_type: type, file_ref: ref } = data;
      if (type === 'file' && (!ref || typeof ref !== 'string')) {
        errors.push(
          `${item.relativePath}: file type requires a file_ref field`,
        );
      }
      checkFileRef(item.relativePath, data);

      // An external_url is a link someone follows, on the site, in an
      // export, on Canvas and from the extension: a web address only.
      if (data.external_url && !isWebUrl(data.external_url)) {
        errors.push(
          `${item.relativePath}: external_url ${JSON.stringify(data.external_url)} is not a web address. Only an address that starts with http:// or https:// and holds no space or backslash is allowed (write a space as %20); it is never rendered as a link, opened or sent to Canvas otherwise.`,
        );
      }

      // Check internal links and file references. Mask code blocks and inline
      // code first so example links in documentation snippets don't count as
      // broken.
      const scannable = maskCodeRegions(raw);
      const found = addressProblems(item.relativePath, raw, {
        scannable,
        body,
        tokens,
        pages: allPaths,
        sitePages,
        linked: behindLinks.built,
        courseDir,
        projectRoot,
        mdx: readsMdx,
        names,
        routes,
        leftOut,
      });
      errors.push(...found.errors);
      warnings.push(...found.unsure);
      warnings.push(...rootSiteWarnings(item.relativePath, found.atRoot));
      if (onCanvas) {
        warnings.push(...srcsetWarnings(item.relativePath, raw, body));
      }
      if (found.onSite.length > 0) {
        warnings.push(
          `${item.relativePath}: an address that starts with /, @site/ or pathname: works on the website only (${found.onSite.join(', ')}). Canvas and an export need the path from this page. ${found.onSiteAdvice}`,
        );
      }
      warnings.push(
        ...siteOnlyMessages(found.toSite).map(
          (message) => `${item.relativePath}: ${message}`,
        ),
      );

      if (onCanvas) {
        warnings.push(...playerWarnings(item.relativePath, tokens));
      }

      // Check for links to a file written reference-style. The same gap, one
      // syntax over: `[handout][h]` with `[h]: _files/handout` at the bottom
      // is a link on the page, but a push uploads the file of an inline link
      // only, so the `<a>` it renders keeps the relative path, unless the file
      // is in the sync state already for an inline one. An image that takes its
      // address from a definition is sent as an inline one is, and a definition
      // that nothing uses sends nothing, so neither is warned about. The
      // definition is what is named rather than each link to it, because it is
      // the one line to fix however many times it is used.
      const seenDefs = new Set();
      for (const def of onCanvas ? referenceDefinitions(tokens) : []) {
        const dest = def.href || '';
        if (!dest.includes('_files/')) continue;
        // Same skip as above: only a relative path is the broken case. One
        // that leads out of course/ is an error already.
        if (!isRelativeAddress(dest)) continue;
        if (found.definedOutside.has(dest)) continue;

        const labelMatch = DEFINITION_LABEL.exec(def.raw);
        const label = (labelMatch ? labelMatch[1] : def.tag)
          .replace(/\s+/g, ' ')
          .trim();

        if (!found.linkedBehind.has(dest)) continue;
        // Said as an error already, with the same way out.
        if (found.behindReference.has(dest)) continue;

        const key = `${label} ${dest}`;
        if (seenDefs.has(key)) continue;
        seenDefs.add(key);

        warnings.push(
          `${item.relativePath}: reference-style definition [${label}]: ${dest} will not sync. Push uploads the file of a link that is written inline, so the link that takes its address from this one reaches Canvas as a dead relative path, unless its file is there already for another one. Write the link inline as [text](${dest}) instead.`,
        );
      }
    }
  }

  // A page of the website and nothing else, which its author has to know when
  // it is an `.mdx` file. Its links are a page's, and what is said above about
  // Canvas and an export is not for it. Nor is what is said about a level-1
  // heading: the website shows that one instead of the title, not below it.
  for (const file of sitePages) {
    const raw = fs.readFileSync(path.resolve(courseDir, file), 'utf8');
    const mdx = readsMdx || file.endsWith('.mdx');
    if (file.endsWith('.mdx')) {
      warnings.push(
        `${file}: an .mdx file is a page on the website only. It never goes to Canvas and is in no export; make it a .md file if it has to.`,
      );
    }
    let body = '';
    let tokens = [];
    try {
      const { data, content } = parseFrontmatter(raw);
      body = content;
      tokens = markdownTokens(content);
      if (mdx) {
        const where = { siteOnly: true };
        errors.push(...mdxCommentProblems(file, raw, content, where).errors);
      } else {
        warnings.push(...tagWarnings(file, raw, content, tokens));
        warnings.push(...commentWarnings(file, raw, content));
      }
      // The website makes a card of it here too. Without a `file_ref` it is a
      // page like any other.
      checkFileRef(file, data);
    } catch {
      // Reported below, with every other page that cannot be read.
    }
    const found = addressProblems(file, raw, {
      scannable: maskCodeRegions(raw),
      body,
      tokens,
      pages: allPaths,
      sitePages,
      linked: behindLinks.built,
      courseDir,
      projectRoot,
      mdx,
      names,
      routes,
      leftOut,
    });
    errors.push(...found.errors);
    warnings.push(...found.unsure);
    warnings.push(...rootSiteWarnings(file, found.atRoot));
  }

  errors.push(...linkedPageErrors(behindLinks.stops));

  // What the site reads and the loops above did not: a page in a folder nested
  // too deep for a sync, and the frontmatter of a page that is no item.
  for (const { file, error } of findUnreadable(courseDir)) {
    if (!unreadable.has(file)) unreadablePage(error, file);
  }

  errors.push(...backslashNameErrors(courseEntries(courseDir)));

  warnings.push(...filesFolderWarnings(courseDir), ...svgWarnings(courseDir));

  return { errors: report(errors), warnings: report(warnings) };
}

/**
 * Every file and folder under `course/`, a hidden one and what is in it aside,
 * with `/` between its folders and each name as the disk has it. A symbolic
 * link is listed and not followed.
 *
 * @param {string} courseDir
 * @returns {string[]}
 */
function courseEntries(courseDir) {
  const found = [];
  const walk = (dir, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      found.push(childRel);
      if (entry.isDirectory()) walk(path.join(dir, entry.name), childRel);
    }
  };
  walk(courseDir, '');
  return found.sort();
}

/**
 * Where a `file_ref` or a `quiz_ref` leads. Each is a path and no address, so a
 * backslash in it stands between two folders on every system, not on Windows
 * alone.
 *
 * @param {string} folder - That the path starts from, absolute: the wrapper's
 *   for a `file_ref`, the project's for a `quiz_ref`.
 * @param {string} ref
 * @param {path.PlatformPath} [system]
 * @returns {string}
 */
function fileRefPath(folder, ref, system = path) {
  return refFromFolder(folder, ref, system);
}

/** The warning for such a path that names its file with a backslash in it. */
const backslashAdvice = (key, ref) =>
  `${key} ${ref} has a backslash between its folders. Write ${toPosixPath(ref)}: a forward slash is the spelling every system shares.`;

/**
 * One error for each file or folder with a backslash in its own name, which
 * macOS and Linux allow and Windows does not. The sync makes a `/` of it in
 * every path it keeps (`toPosixPath`), so it looks for a page in a folder that
 * is not there, and the sync state it writes for a binary is one it refuses to
 * read. A zip made on Windows and opened elsewhere is where such a name comes
 * from: `01-week\01-intro.md`, one file, where a folder and a file were meant.
 *
 * @param {string[]} entries - As `courseEntries` lists them.
 * @returns {string[]}
 */
function backslashNameErrors(entries) {
  return entries
    .filter((entry) => path.posix.basename(entry).includes('\\'))
    .map(
      (entry) =>
        `${entry}: a backslash in the name. A sync reads it as the / between two folders and does not find what is here, and no file on Windows can have such a name. Rename it.`,
    );
}

/**
 * Whole-course checks over the `_files/` folders themselves.
 *
 * Nothing else ever enumerates a `_files/` directory: the scanner skips every
 * `_`-prefixed name, sync only knows a binary once markdown references it, and
 * prune only reads `state.files` rows. A binary nothing points at is therefore
 * invisible to every command and sits in the tree for good — twelve
 * theme-painted alert icons a pull left behind once did exactly that. These
 * two warnings are the one place the folders are read as folders: a file no
 * markdown names, and a group of byte-identical copies that one shared file
 * under `course/_files/` would replace.
 *
 * Loose markdown outside the scanned modules — `course/index.md`, a page in
 * another `_`-prefixed folder — still counts as referencing: the question is
 * whether anything in the tree names the file, not whether a sync would push
 * the namer. And a bare mention of the basename counts too, so a file held by
 * a raw HTML tag or a reference-style definition — each already warned about
 * above — is not reported as an orphan on top of it.
 */
function filesFolderWarnings(courseDir) {
  const warnings = [];
  const binaries = [];
  const pages = [];

  const walk = (dir, rel, inFiles) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(
          path.join(dir, entry.name),
          childRel,
          inFiles || entry.name === '_files',
        );
      } else if (inFiles) {
        binaries.push(childRel);
      } else if (/\.mdx?$/.test(entry.name)) {
        pages.push(childRel);
      }
    }
  };
  walk(courseDir, '', false);
  if (binaries.length === 0) return warnings;
  binaries.sort();
  pages.sort();

  // Everything the markdown names, however it names it: inline references are
  // the resolved paths push uploads, `file_ref` is the file-item route, and
  // the raw text backs the basename fallback above.
  // One Unicode form for all of it: which one an address has is no matter here.
  const referenced = new Set();
  const texts = [];
  for (const page of pages) {
    let raw;
    try {
      raw = fs.readFileSync(path.resolve(courseDir, page), 'utf8');
    } catch {
      continue;
    }
    texts.push(raw.normalize());
    try {
      for (const ref of extractFileReferences(raw, page)) {
        referenced.add(ref.normalize());
      }
    } catch {
      // extractFileReferences may fail on unusual content
    }
    try {
      const { data } = parseFrontmatter(raw);
      if (data && data.file_ref && typeof data.file_ref === 'string') {
        referenced.add(fileRefUnderCourse(page, data.file_ref).normalize());
      }
    } catch {
      // Invalid frontmatter is already an error above
    }
  }

  const byHash = new Map();
  for (const binary of binaries) {
    let hash;
    try {
      hash = hashBinaryFile(path.resolve(courseDir, binary));
    } catch {
      continue;
    }
    if (!byHash.has(hash)) byHash.set(hash, []);
    byHash.get(hash).push(binary);

    if (referenced.has(binary.normalize())) continue;
    const basename = path.posix.basename(binary).normalize();
    if (texts.some((text) => text.includes(basename))) continue;
    warnings.push(
      `${binary}: nothing references this file. It is never synced, exported or shown; reference it or delete it.`,
    );
  }

  for (const copies of byHash.values()) {
    if (copies.length < 2) continue;
    const [first, ...rest] = copies;
    warnings.push(
      `${first}: byte-identical to ${rest.join(', ')}. One shared copy under course/_files/ can serve every module.`,
    );
  }

  return warnings;
}

/** The error for a `.env` git holds. It says nothing about what is in it. */
const TRACKED_ENV =
  '.env: git tracks this file, so a push publishes your Canvas API token. ' +
  'Run `git rm --cached .env`, which leaves the file on your computer, put ' +
  '`.env` on a line of its own in .gitignore if it is not there yet, and ' +
  'commit both. A token that was ever committed stays in the history: delete ' +
  'it in Canvas and create a new one.';

async function validate() {
  if (!fs.existsSync(COURSE_DIR)) {
    console.error('[validate] No course/ directory found.');
    process.exit(1);
  }

  // Errors here, so the warnings every other command gives stay out.
  const wrongSettings = configProblems(PROJECT_ROOT);
  silenceConfigWarnings();

  // The check names an unreadable file itself, as an error.
  const modules = scanCourse(COURSE_DIR, { onUnreadable: () => {} });

  console.log(`[validate] Checking ${modules.length} module(s)...\n`);

  const { errors, warnings } = validateModules(modules, COURSE_DIR);
  errors.unshift(...wrongSettings);
  if (envIsTracked(PROJECT_ROOT)) errors.unshift(TRACKED_ENV);
  for (const found of [
    homeProblems(COURSE_DIR, PROJECT_ROOT),
    sameIdProblems(COURSE_DIR, PROJECT_ROOT),
    await siteValueProblems(COURSE_DIR),
  ]) {
    errors.push(...found.errors.map(visible));
    warnings.push(...found.warnings.map(visible));
  }
  warnings.push(
    ...publishWarnings(modules, COURSE_DIR, PROJECT_ROOT).map(visible),
    ...sameTitleWarnings(modules, PROJECT_ROOT).map(visible),
  );

  // Report results
  if (warnings.length > 0) {
    console.log(`Warnings (${warnings.length}):`);
    for (const w of warnings) {
      console.log(visibleLines(`  ⚠ ${w}`));
    }
    console.log();
  }

  if (errors.length > 0) {
    console.log(`Errors (${errors.length}):`);
    for (const e of errors) {
      console.log(visibleLines(`  ✗ ${e}`));
    }
    console.log();
    console.log(
      `[validate] Found ${errors.length} error(s) and ${warnings.length} warning(s).`,
    );
    process.exit(1);
  }

  if (warnings.length > 0) {
    console.log(`[validate] No errors. ${warnings.length} warning(s).`);
  } else {
    console.log('[validate] All checks passed.');
  }
}

module.exports = validate;
module.exports._validateModules = validateModules;
module.exports._backslashNameErrors = backslashNameErrors;
module.exports._fileRefPath = fileRefPath;
