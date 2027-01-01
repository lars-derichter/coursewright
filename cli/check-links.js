const fs = require('fs');
const path = require('path');

const log = require('./logger');
const { PROJECT_ROOT } = require('./project-root');
const { loadCourseConfig } = require('../lib/config/course-config');
const {
  carriedAddresses,
  htmlAddresses,
} = require('../lib/convert/html-addresses');
const {
  commentAddresses,
  isComment,
} = require('../lib/convert/comment-addresses');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const { maskCodeRegions } = require('../lib/convert/link-resolver');
const { markdownTokens } = require('../lib/convert/markdown-tokens');
const { linksIn } = require('../lib/convert/site-links');
const { definitionsIn, hideComments } = require('../lib/export/mask');
const {
  NOT_LOCAL,
  backslashNote,
  diskPathOf,
  pathOf,
} = require('../lib/paths/address');
const { diskNames, openable } = require('../lib/paths/disk-names');
const { visible } = require('../lib/visible-text');
const {
  inlineAddresses,
  linkDestination,
} = require('../lib/convert/link-target');

// The plain filesystem check beside `validate`. Validate knows the course tree
// and resolves a link against the pages of the website, so it never sees a page
// in `_files/`, a folder nested deeper than a module takes, or markdown kept
// outside course/ altogether. This command reads every .md and .mdx file under
// each root and asks one question of each relative link and image: does the
// target exist on disk. The roots are `checks.links.roots` in course.config.yml,
// `course` alone by default, or a repeated --root flag.

/**
 * Clean a raw link target: drop an optional `"title"`/`'title'`, strip angle
 * brackets, and trim. Returns the bare URL/path (fragment still attached).
 * The rule is `linkDestination`'s.
 */
function cleanTarget(raw) {
  return linkDestination(raw);
}

/**
 * Decode `%xx` escapes in a link path for the filesystem lookup, or null when
 * the escapes are malformed (`50%.md`). decodeURIComponent throws a URIError
 * on those, which used to end the whole run in a stack trace; the caller now
 * reports the one link instead.
 *
 * @param {string} filePath
 * @returns {string|null}
 */
function decodeLinkPath(filePath) {
  try {
    return decodeURIComponent(filePath);
  } catch {
    return null;
  }
}

/**
 * The address of each definition that a link or an image of a page uses,
 * `[plan][p]`, `[p][]` or `[p]`, once, with the line of the definition: that is
 * where it is written. One that nothing uses is no link, on the website and to
 * `validate` as well, and neither is a footnote, or one in code or in a comment.
 *
 * @param {string} content
 * @returns {Array<{ target: string, line: number }>}
 */
function definedTargets(content) {
  if (!content.includes(']:')) return [];
  let page;
  try {
    page = parseFrontmatter(content).content;
  } catch {
    return []; // `validate` says of such a page that it cannot be read.
  }
  const above = content
    .slice(0, content.length - page.length)
    .split('\n').length;
  const { text } = hideComments(page.replaceAll('\r\n', '\n'));
  const used = new Set(
    linksIn(text, { tokens: markdownTokens(text) })
      .filter(({ form }) => form === 'reference')
      .map(({ address }) => address),
  );
  const found = [];
  for (const block of definitionsIn(text)) {
    const written = block.map(({ from, to }) => text.slice(from, to));
    const [{ type, href } = {}] = markdownTokens(written.join('\n'));
    // By its address, so of two definitions with one label that of the link.
    if (type !== 'def' || !used.delete(href)) continue;
    const line = above + text.slice(0, block[0].from).split('\n').length - 1;
    found.push({ target: href, line });
  }
  return found;
}

/**
 * The addresses of a page that are a comment, `[plan](<!-- todo -->)`, where
 * that is the address of a link or an image, and the comments that stand
 * beside one in its parentheses, `[plan](<!-- old --> plan.md)`
 * (`commentAddresses`).
 *
 * @param {string} content - The whole file.
 * @param {boolean} mdx - Whether the website reads it as MDX.
 * @returns {{links: Set<string>, others: Array<{address: string, comment:
 *   string, image: boolean, line: number, isBefore: boolean}>,
 *   definitions: Array<{label: string, comment: string, line: number}>}}
 *   `line` is that of the file. `definitions` has the lines that a comment
 *   keeps from being a definition, `[r]: <!-- old.md --> plan.md`.
 */
function commentedLinks(content, mdx) {
  const none = { links: new Set(), others: [], definitions: [] };
  if (!content.includes('<!--')) return none;
  let body;
  try {
    body = parseFrontmatter(content).content;
  } catch {
    return none; // `validate` says of such a page that it cannot be read.
  }
  const { links, others, definitions } = commentAddresses(body, mdx);
  const above = content
    .slice(0, content.length - body.length)
    .split('\n').length;
  return {
    links: new Set(links.map(({ address }) => address)),
    others: others.map((one) => ({ ...one, line: above + one.line - 1 })),
    definitions: definitions.map((one) => ({
      ...one,
      line: above + one.line - 1,
    })),
  };
}

/**
 * Extract every link and image target from a document, in markdown, behind a
 * definition or as an `<a href>`, an `<img src>` or the file of a player or a
 * picture, each with the 1-based number of the line it starts on. A block of
 * code and a span of it are left out, so a sample is no link.
 *
 * The page is read whole and with the mask `validate` has, so the two read one
 * page alike. Read line by line, with a mask of its own, a link whose text or
 * tag runs over two lines was none here, and its missing file passed.
 *
 * @param {string} content - Raw markdown.
 * @returns {Array<{ target: string, line: number }>}
 */
function extractLinks(content) {
  const scannable = maskCodeRegions(content);
  const found = [];
  // The address as the website reads it, so validate, a push and this
  // command read one alike: `<my page.md> "Title"` is `my page.md`, and
  // `plan(1).pdf` keeps its parentheses.
  for (const { dest: target, start: at } of inlineAddresses(
    scannable,
    content,
  )) {
    if (target) found.push({ target, at });
  }
  // In HTML a path without an extension is a route of the website, which
  // works there and names nothing on disk. Beside a link and an image, what
  // the website takes along and `validate` asks for: a picture of a
  // `<source srcset>` or a `poster`, and what a player plays.
  for (const { address, at } of [
    ...htmlAddresses(scannable),
    ...carriedAddresses(scannable),
  ]) {
    if (path.extname(pathOf(address))) found.push({ target: address, at });
  }

  const breaks = [];
  for (let i = scannable.indexOf('\n'); i !== -1;) {
    breaks.push(i);
    i = scannable.indexOf('\n', i + 1);
  }
  const lineOf = (at) => {
    let low = 0;
    let high = breaks.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (breaks[middle] < at) low = middle + 1;
      else high = middle;
    }
    return low + 1;
  };
  // By line, and within one as found: markdown before HTML, and an image
  // before the link around it.
  return found
    .map(({ target, at }) => ({ target, line: lineOf(at) }))
    .concat(definedTargets(content))
    .sort((one, other) => one.line - other.line);
}

/**
 * Classify a link target so the checker only resolves ones that point at a
 * local file it can verify.
 *
 * @returns {'external'|'anchor'|'absolute'|'mail'|'relative'}
 */
function classify(target) {
  if (/^#/.test(target)) return 'anchor';
  if (/^(https?:)?\/\//i.test(target)) return 'external';
  if (NOT_LOCAL.test(target)) return 'mail'; // mailto:, tel:, etc.
  if (target.startsWith('/') || target.startsWith('@site/')) return 'absolute';
  return 'relative';
}

/**
 * Split a target into its path and fragment (`file.md#anchor` -> both parts).
 */
function splitFragment(target) {
  const hash = target.indexOf('#');
  if (hash === -1) return { filePath: target, fragment: '' };
  return { filePath: target.slice(0, hash), fragment: target.slice(hash + 1) };
}

/**
 * Recursively collect every `.md` and `.mdx` file under a directory.
 */
function findMarkdownFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules') continue;
      out.push(...findMarkdownFiles(full));
    } else if (entry.isFile() && /\.mdx?$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Check every relative link and image under the given roots and return the
 * broken ones. Pure over the filesystem: no writes, no process.exit.
 *
 * @param {object} [options]
 * @param {string} [options.root] - Project root (default: PROJECT_ROOT).
 * @param {string[]} [options.roots] - Root folders to scan, relative to the
 *   project root (default: `checks.links.roots` from course.config.yml).
 * @returns {{ broken: Array<{file:string,line:number,target:string,reason:string}>,
 *            filesChecked: number, linksChecked: number }}
 */
function checkLinks(options = {}) {
  const root = options.root || PROJECT_ROOT;
  const config = loadCourseConfig(root);
  const roots = options.roots || config.checks.links.roots;

  const names = diskNames();
  const broken = [];
  let filesChecked = 0;
  let linksChecked = 0;

  for (const rel of roots) {
    const dir = path.resolve(root, rel);
    if (!fs.existsSync(dir)) continue;

    for (const file of findMarkdownFiles(dir)) {
      filesChecked += 1;
      const content = fs.readFileSync(file, 'utf8');
      const mdx = config.markdown?.mdx === true || /\.mdx$/i.test(file);
      const commented = commentedLinks(content, mdx);
      // `[r]: <!-- old.md --> plan.md`, no definition on the website.
      for (const { comment, label, line } of commented.definitions) {
        linksChecked += 1;
        broken.push({
          file: path.relative(root, file),
          line,
          target: comment,
          reason: `a comment in the definition [${label}], which makes it no definition: take the comment out of the line`,
        });
      }
      for (const { target, line } of extractLinks(content)) {
        if (classify(target) !== 'relative') continue;
        // `[plan](<!-- old.md --> plan.md)`, no link on the website.
        const beside = commented.others.findIndex(
          (one) =>
            one.line === line &&
            one.address === target.replaceAll('\r\n', '\n'),
        );
        if (beside !== -1) {
          const [{ comment, image, isBefore }] = commented.others.splice(
            beside,
            1,
          );
          linksChecked += 1;
          broken.push({
            file: path.relative(root, file),
            line,
            target: comment,
            reason: `a comment ${isBefore ? 'before' : 'behind'} the address, which makes this no ${image ? 'image' : 'link'}: take the comment out of the parentheses`,
          });
          continue;
        }
        // `[plan](<!-- todo -->)`, which the website reads as an address in
        // angle brackets: no file is looked for, since `validate` says what it
        // is. In a comment or in code it is no link.
        if (isComment(target)) {
          if (!commented.links.has(target)) continue;
          linksChecked += 1;
          broken.push({
            file: path.relative(root, file),
            line,
            target: `<${target}>`,
            reason:
              'a comment where the address belongs: write the address there, or take the brackets away',
          });
          continue;
        }
        linksChecked += 1;

        // A query is for the website, which looks for the file without it.
        const filePath = splitFragment(target).filePath.split('?')[0];
        // A pure fragment (`#anchor`) has no path to resolve.
        if (!filePath) continue;

        if (decodeLinkPath(filePath) === null) {
          broken.push({
            file: path.relative(root, file),
            line,
            target,
            reason: 'malformed % escape in the path',
          });
          continue;
        }
        const resolved = path.resolve(path.dirname(file), diskPathOf(filePath));
        if (!fs.existsSync(openable(root, resolved, names))) {
          broken.push({
            file: path.relative(root, file),
            line,
            target,
            reason:
              `no such file: ${path.relative(root, resolved)}` +
              backslashNote(pathOf(filePath)),
          });
        }
      }
    }
  }

  return { broken, filesChecked, linksChecked };
}

/** Commander collector for the repeatable `--root` flag. */
function collectRoot(value, previous) {
  return (previous || []).concat(value);
}

/**
 * CLI action: report broken relative links and exit non-zero if any are found.
 *
 * @param {object} [options]
 * @param {string[]} [options.root] - Folders to scan instead of the configured
 *   roots; empty means "use the configuration".
 */
async function checkLinksCommand(options = {}) {
  const roots = options.root && options.root.length ? options.root : undefined;
  const { broken, filesChecked, linksChecked } = checkLinks({ roots });

  if (broken.length) {
    log.error(
      `[check-links] ${broken.length} broken link(s) in ${filesChecked} file(s):`,
    );
    for (const b of broken) {
      log.error(visible(`  ${b.file}:${b.line}  ${b.target}  (${b.reason})`));
    }
    process.exit(1);
  }

  log.info(
    `[check-links] OK: ${linksChecked} relative link(s) in ${filesChecked} file(s), none broken.`,
  );
}

module.exports = checkLinksCommand;
module.exports.collectRoot = collectRoot;
// Exported for unit tests.
module.exports.extractLinks = extractLinks;
module.exports.classify = classify;
module.exports.splitFragment = splitFragment;
module.exports.cleanTarget = cleanTarget;
module.exports.decodeLinkPath = decodeLinkPath;
module.exports.checkLinks = checkLinks;
