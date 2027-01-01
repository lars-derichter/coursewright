const path = require('path');
const { NOT_LOCAL, addressOf } = require('../paths/address');
const { fileRefUnderCourse } = require('../paths/file-ref');
const { toPosixPath } = require('../paths/posix');
const { sameName } = require('../paths/unicode-form');
const {
  FOLLOWED,
  htmlAddressTag,
  mapHtmlAddresses,
} = require('./html-addresses');
const { maskCodeRegions, replaceOutsideCode } = require('./link-resolver');
const {
  inlineAddresses,
  parseTarget,
  unescapeDestination,
} = require('./link-target');
const { FOOTNOTE_LABEL } = require('./markdown-tokens');

/**
 * Following a rename through the links that point at it.
 *
 * Every link in `course/` is relative, so a command that renames or moves an
 * item breaks two kinds of link at once: the ones elsewhere that point *at* the
 * renamed path, and the moved file's own outgoing ones, which now start from a
 * different directory. Docusaurus catches the first kind only for what it
 * builds, Canvas catches neither, and the author finds out from a student. This
 * module is the pure half of the repair: it knows what a path was and is, and
 * how to respell a link accordingly. It never touches the disk — the walk over
 * the course, and the writes, live in `lib/convert/relink-files.js` — so every
 * decision here is a function of its arguments and can be tested as one.
 *
 * Paths throughout are course-relative and posix (`01-intro/02-setup.md`), the
 * spelling the sync state and the scanner already use.
 */

/**
 * A course-relative path in one canonical spelling: posix, no `./`, no trailing
 * slash. A backslash is a letter of a name, as the website reads one in an
 * address on every system, so a caller with a path of this disk brings it with
 * forward slashes (`posixFromDisk`).
 */
function canonical(p) {
  const posix = path.posix.normalize(String(p));
  return posix.length > 1 && posix.endsWith('/') ? posix.slice(0, -1) : posix;
}

/**
 * Where `p` lands after one batch, matched against `key` and rebased onto
 * `other` — `from`/`to` going forwards, `to`/`from` going back.
 *
 * **One match per batch, and that is the whole of the simultaneity.** A batch
 * is what a single renumber did, and a renumber shifts siblings into each
 * other's slots: `02-a → 03-a` beside `03-a → 04-a` when two siblings share a
 * slug, or a straight swap. Applied one rename after another, the first would
 * carry `02-a` to `03-a` and the second would carry it on to `04-a`. Looking a
 * path up once against the batch's sources, and stopping there, is a
 * simultaneous substitution: every rename in the batch reads the paths as they
 * were before the batch, which is what happened on disk via the temporary names.
 *
 * The longest matching source wins, so a batch that happens to name both a
 * folder and something inside it rebases the inner path by its own entry rather
 * than by its parent's. No caller produces such a batch today
 * (`reorderLocalModule` records one depth at a time precisely to avoid it), and
 * longest-first is simply the reading that cannot double-move a path.
 */
function throughBatch(p, batch, key, other) {
  let best = null;
  for (const entry of batch) {
    if (!isAtOrUnder(p, entry[key])) continue;
    if (!best || depth(entry[key]) > depth(best[key])) best = entry;
  }
  if (!best) return p;
  return [best[other], ...p.split('/').slice(depth(best[key]))].join('/');
}

/** How many names a path is made of. */
const depth = (p) => p.split('/').length;

/** Whether `p` is `source` or something in it, in either Unicode form. */
function isAtOrUnder(p, source) {
  const upTo = p.split('/').slice(0, depth(source)).join('/');
  return sameName(upTo, source);
}

/**
 * Compose a command's renames into one old-to-new mapping, and its inverse.
 *
 * `batches` is an ordered list, each batch an array of `{from, to}` pairs of
 * course-relative paths, in the order the renames happened on disk.
 * `movetomodule-item` is the case that needs more than one: it makes room at
 * the destination, moves the entry, then closes the gap at the source, and an
 * entry renamed by the first and again by the third has to map to where it
 * ended up. Within a batch the renames are simultaneous (see `throughBatch`);
 * across batches they compose in order, each batch reading the paths the one
 * before it left. `courseRelativeBatches` in `lib/convert/relink-files.js` turns
 * the `{fromDir, toDir, renames}` shape the commands hand `recordRenames` into
 * this one.
 *
 * **A folder rename covers every path under it** without anyone listing them:
 * a pair is matched as a prefix on a `/` boundary, so renaming `02-basics` to
 * `03-basics` moves `02-basics/01-x.md` and `02-basics/_files/y.png` with it,
 * and leaves `02-basics-extra/` alone. That is why this needs no filesystem.
 *
 * `reverse` exists because the caller walks the course *after* the renames: it
 * sees each file at its new path and has to know where the file was, since its
 * outgoing links were written from there. It undoes the batches in reverse
 * order, each with its pairs inverted. A path no batch touched comes back as
 * itself both ways.
 *
 * @param {Array<Array<{from: string, to: string}>>} batches
 * @returns {{lookup: (p: string) => string, reverse: (p: string) => string,
 *   isEmpty: boolean}} `lookup` maps an old path to its new one, `reverse` a
 *   new one to its old. Both return their argument untouched, spelling and all,
 *   when nothing moved it.
 */
function buildRenameMap(batches) {
  const steps = (batches || [])
    .map((batch) =>
      (batch || [])
        .filter((m) => m && m.from != null && m.to != null)
        .map((m) => ({ from: canonical(m.from), to: canonical(m.to) }))
        .filter((m) => m.from !== m.to && m.from !== '.' && m.to !== '.'),
    )
    .filter((batch) => batch.length > 0);

  const lookup = (p) => {
    const start = canonical(p);
    let current = start;
    for (const batch of steps)
      current = throughBatch(current, batch, 'from', 'to');
    return current === start ? p : current;
  };
  const reverse = (p) => {
    const start = canonical(p);
    let current = start;
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      current = throughBatch(current, steps[i], 'to', 'from');
    }
    return current === start ? p : current;
  };
  return { lookup, reverse, isEmpty: steps.length === 0 };
}

/** `path.posix.relative`, with the one answer it gives that is not a usable href. */
function relativeHref(fromDir, target) {
  return path.posix.relative(fromDir, target) || '.';
}

/**
 * The new spelling of one relative href, or null when it should stay as it is.
 *
 * The href is resolved against the directory the containing file was **in**,
 * put through `lookup`, and spelt again from the directory the file is in
 * **now**. That one computation covers both kinds of breakage: a link at a
 * renamed target, from a file that stayed put, and every outgoing link of a
 * file that moved, whether or not its target moved too.
 *
 * **Left alone, by returning null:**
 * - Anything with a scheme (`https:`, `mailto:`, `tel:`, `data:`), a
 *   protocol-relative `//host`, a fragment-only `#heading`, and a site-absolute
 *   `/path`. None of them is relative to the file, so no rename can break them.
 * - A link whose spelling comes out the same. A whole module renamed leaves the
 *   links between its own pages reading exactly as they did, and they are not
 *   respelt into an equivalent form the author did not write.
 * - A link nothing moved: target untouched, file in the same directory. A link
 *   that was already dead stays dead, byte for byte, rather than being "fixed"
 *   into a different dead link.
 *
 * **Kept from the original:** the `#fragment` and any `?query` after the path;
 * a trailing `/` on a folder link; a leading `./`, put back when the new
 * spelling does not already start with a dot.
 *
 * **Encoding.** An href is decoded before it is resolved, so `my%20notes.md`
 * finds `my notes.md`. When the original carried escapes, the new spelling is
 * encoded as well; when it did not, only what would mean something else in an
 * address is, and a space is left to the angle brackets `respell` writes. That
 * keeps a file's convention without trying to reproduce it escape by escape. An
 * href that will not decode (a stray `%`) is left alone.
 */
function relinkHref(href, oldDir, newDir, lookup) {
  if (!href) return null;
  if (NOT_LOCAL.test(href) || href.startsWith('/')) return null;

  const cut = href.search(/[?#]/);
  const pathPart = cut >= 0 ? href.slice(0, cut) : href;
  const suffix = cut >= 0 ? href.slice(cut) : '';
  if (!pathPart) return null;

  let decoded = pathPart;
  if (pathPart.includes('%')) {
    try {
      decoded = decodeURIComponent(pathPart);
    } catch {
      return null;
    }
  }
  const encoded = decoded !== pathPart;
  const oldTarget = path.posix.join(oldDir, decoded);
  const spelt = respelt(decoded, oldTarget, oldDir, newDir, lookup);
  if (spelt === null) return null;
  return (
    (encoded
      ? encodeURI(spelt).replace(/[?#]/g, encodeURIComponent)
      : addressOf(spelt).replace(/%20/g, ' ')) + suffix
  );
}

/**
 * `relinkHref` for a path, such as a `file_ref`: no character of it means
 * anything else.
 *
 * @param {string} decoded - The path as it stands, with `/` between folders.
 * @param {string} target - Where it leads, from `course/`.
 */
function respelt(decoded, target, oldDir, newDir, lookup) {
  const oldTarget = canonical(target);
  const newTarget = canonical(lookup(oldTarget));
  if (newTarget === oldTarget && oldDir === newDir) return null;

  const before = relativeHref(oldDir, oldTarget);
  const after = relativeHref(newDir, newTarget);
  if (before === after) return null;

  let spelt = after;
  if (decoded.endsWith('/') && !spelt.endsWith('/')) spelt += '/';
  if (decoded.startsWith('./') && !spelt.startsWith('.')) spelt = `./${spelt}`;
  return spelt;
}

/**
 * A reference-style link definition, `[label]: href`, at the start of a line.
 * A footnote, `[^1]: text`, is not one.
 */
const REFERENCE_DEFINITION = String.raw`^([ \t]{0,3}(?!${FOOTNOTE_LABEL})\[[^\]\n]+\]:[ \t]*)(<[^<>\n]*>|[^\s<>]+)`;

/**
 * Respell the address of a definition, which may be in angle brackets, counting
 * a change. It is read and written as that of an inline link: the same escapes
 * and entities, and the same brackets around a name that needs them.
 */
function respell(target, oldDir, newDir, lookup, counter) {
  const angled = target.startsWith('<') && target.endsWith('>');
  const dest = unescapeDestination(angled ? target.slice(1, -1) : target);
  const next = relinkHref(dest, oldDir, newDir, lookup);
  if (next === null) return target;
  counter.n += 1;
  return spellingOf(next, dest, target, angled);
}

/**
 * An address as the destination of an inline link: bare where it can be, and
 * else in angle brackets, which hold a space and a parenthesis without its other
 * half. What a backslash or an entity would make another character of gets a
 * backslash.
 */
function destinationOf(address, angled) {
  const text = address.replace(/\\(?=[!-/:-@[-`{-~]|$)|&(?=#?\w+;)/g, '\\$&');
  const isRead = parseTarget(`(${text})`, 0)?.dest === address;
  return !angled && isRead ? text : `<${text.replace(/[<>]/g, '\\$&')}>`;
}

/** The query and the fragment of an address, as written or as read. */
const suffixOf = (address) => /[?#].*$|$/s.exec(address)[0];

/**
 * A new address where the old one stood: its path as `destinationOf` writes it,
 * and its query and its fragment as they were typed, where that still reads as
 * the new address. Else the whole of it is written out.
 *
 * @param {string} next - The new address.
 * @param {string} dest - The old one, as read.
 * @param {string} written - The old one as typed, its angle brackets included.
 * @param {boolean} angled - Whether it stood in angle brackets.
 * @returns {string}
 */
function spellingOf(next, dest, written, angled) {
  const whole = destinationOf(next, angled);
  const kept = suffixOf(angled ? written.slice(1, -1) : written);
  if (!kept || unescapeDestination(kept) !== suffixOf(dest)) return whole;
  const path = destinationOf(next.slice(0, -suffixOf(dest).length), angled);
  const spelt = path.startsWith('<')
    ? `${path.slice(0, -1)}${kept}>`
    : path + kept;
  return parseTarget(`(${spelt})`, 0)?.dest === next ? spelt : whole;
}

/**
 * The inline links and images of a body, found by the reader that `validate`,
 * `check-links` and a push have (`inlineAddresses`), each with its path respelt
 * and every other character as it is typed: the brackets, the title, the query
 * and the fragment. What only looks like a link, `[a](see the note)`, has no
 * destination there, and stays.
 */
function relinkInline(md, oldDir, newDir, lookup, counter) {
  let text = '';
  let last = 0;
  for (const { dest, from, to } of inlineAddresses(maskCodeRegions(md), md)) {
    if (from === undefined) continue;
    const next = relinkHref(dest, oldDir, newDir, lookup);
    if (next === null) continue;
    counter.n += 1;
    const spelt = spellingOf(next, dest, md.slice(from, to), md[from] === '<');
    text += md.slice(last, from) + spelt;
    last = to;
  }
  return text + md.slice(last);
}

/**
 * Follow a set of renames through one markdown body.
 *
 * Inline links and images, reference-style definitions, and what is written as
 * HTML and names a file the website takes along (`FOLLOWED` in
 * `html-addresses.js`: an `<a href>`, an `<img src>`, a `srcset`, a `poster`
 * and the `src` of a `<video>`, an `<audio>`, a `<source>` and a `<track>`) are
 * rewritten; anything inside a fenced block or an inline code span is not,
 * because `maskCodeRegions` decides what counts as code and a link in an
 * example is an example.
 *
 * One call handles both directions at once. Pass the same path twice for a
 * file that did not move, and only links at renamed targets change; pass its
 * old and new paths for a file that did, and its outgoing links are respelt
 * from the new directory as well.
 *
 * Every href kind is followed, not only `.md`: a `.html` page in `_files/`, an
 * image, a downloadable archive, a folder. `relinkHref` decides what is left
 * alone and why.
 *
 * @param {string} md - The body, frontmatter already split off.
 * @param {string} oldFilePath - Where the file was, course-relative.
 * @param {string} newFilePath - Where it is now.
 * @param {(p: string) => string} lookup - From `buildRenameMap`.
 * @returns {{text: string, changed: number}} The new body, and how many links
 *   were rewritten — zero when `text` is `md` unchanged.
 */
function relinkMarkdown(md, oldFilePath, newFilePath, lookup) {
  const oldDir = path.posix.dirname(canonical(oldFilePath));
  const newDir = path.posix.dirname(canonical(newFilePath));
  const counter = { n: 0 };
  let text = relinkInline(md, oldDir, newDir, lookup, counter);
  const definitions = new RegExp(REFERENCE_DEFINITION, 'gm');
  text = replaceOutsideCode(text, definitions, (real) => {
    const m = new RegExp(REFERENCE_DEFINITION).exec(real);
    if (!m) return real;
    return m[1] + respell(m[2], oldDir, newDir, lookup, counter);
  });
  const respellIn = ({ address }) => {
    const next = relinkHref(address, oldDir, newDir, lookup);
    if (next !== null) counter.n += 1;
    return next;
  };
  // Each table by itself: an address that was respelt is not read again.
  for (const elements of FOLLOWED) {
    text = replaceOutsideCode(text, htmlAddressTag(elements), (real) =>
      mapHtmlAddresses(real, respellIn, elements),
    );
  }
  return { text: counter.n > 0 ? text : md, changed: counter.n };
}

/**
 * The new `file_ref` of a `file` wrapper, or null when it stays as written.
 *
 * `file_ref` is relative to the wrapper, like a link, so it is resolved from
 * where the wrapper was, mapped, and respelt from where it is. It is a path and
 * no address, which is how a sync and the site read it, so a `%` or a `#` in it
 * is part of a name, and a backslash stands between folders, as in a sync
 * (`lib/paths/file-ref.js`). One typed with backslashes alone is written with
 * them again. A value that is no string is left for `npx coursewright validate`
 * to complain about. `quiz_ref` needs nothing of the kind: it is relative to the
 * repository and names a file under `sources/` or `evaluations/`, never under
 * `course/`.
 *
 * @param {object} frontmatter - Parsed frontmatter.
 * @returns {string|null}
 */
function relinkFileRef(frontmatter, oldFilePath, newFilePath, lookup) {
  const ref = frontmatter && frontmatter.file_ref;
  if (typeof ref !== 'string' || ref === '') return null;
  const spelt = respelt(
    toPosixPath(ref),
    fileRefUnderCourse(canonical(oldFilePath), ref),
    path.posix.dirname(canonical(oldFilePath)),
    path.posix.dirname(canonical(newFilePath)),
    lookup,
  );
  const isWindows = ref.includes('\\') && !ref.includes('/');
  return isWindows && spelt ? spelt.replaceAll('/', '\\') : spelt;
}

/**
 * Follow a set of renames through a TOC file.
 *
 * The format is the one `parseToc` in `lib/export/toc.js` reads: a line that
 * opens with `- ` names a course-relative item path as its first token, and
 * everything after it is a comment. Only that token is replaced; the rest of
 * the line, the headings, the `#` comments and the frontmatter stay byte for
 * byte. The frontmatter is skipped by position rather than by pattern, because
 * a YAML list in it would otherwise look like an item line.
 *
 * @param {string} text - The whole TOC file.
 * @param {(p: string) => string} lookup - From `buildRenameMap`.
 * @returns {{text: string, changed: number}}
 */
function relinkToc(text, lookup) {
  const lines = text.split('\n');
  let start = 0;
  if (/^---[^\S\r\n]*\r?$/.test(lines[0] || '')) {
    const close = lines.findIndex(
      (line, i) => i > 0 && /^---[^\S\r\n]*\r?$/.test(line),
    );
    if (close > 0) start = close + 1;
  }

  let changed = 0;
  for (let i = start; i < lines.length; i += 1) {
    const m = /^(\s*-\s+)(\S+)/.exec(lines[i]);
    if (!m) continue;
    const token = m[2].replace(/\\/g, '/');
    const mapped = lookup(token);
    if (mapped === token) continue;
    lines[i] = m[1] + mapped + lines[i].slice(m[0].length);
    changed += 1;
  }
  return { text: changed > 0 ? lines.join('\n') : text, changed };
}

/**
 * Every course-relative path the links in one file resolve to, a path once per
 * link, read from where the file sits.
 *
 * Not a second parser: this is `relinkMarkdown` and `relinkFileRef` handed a
 * lookup that moves nothing and only notes what it was asked about. Every
 * relative href reaches the lookup resolved and canonical, and nothing else
 * does, so the links counted here are exactly the ones a rename would follow:
 * the same inline and reference forms, the same code masking, the same hrefs
 * left alone. A `delete-item` warning and a `rename-item` rewrite can then
 * never disagree about what counts as a link.
 *
 * @param {string} body - The markdown body, frontmatter split off.
 * @param {object|null} frontmatter - Parsed frontmatter, for `file_ref`.
 * @param {string} filePath - Where the file sits, course-relative.
 * @returns {string[]}
 */
function linkTargets(body, frontmatter, filePath) {
  const targets = [];
  const note = (p) => {
    targets.push(canonical(p));
    return p;
  };
  relinkMarkdown(body, filePath, filePath, note);
  if (frontmatter) relinkFileRef(frontmatter, filePath, filePath, note);
  return targets;
}

/**
 * Every item path a TOC file names, in the spelling `relinkToc` matches, read
 * by `relinkToc` itself for the reason `linkTargets` gives.
 *
 * @param {string} text - The whole TOC file.
 * @returns {string[]}
 */
function tocTargets(text) {
  const targets = [];
  relinkToc(text, (p) => {
    targets.push(canonical(p));
    return p;
  });
  return targets;
}

module.exports = {
  buildRenameMap,
  isAtOrUnder,
  linkTargets,
  tocTargets,
  relinkFileRef,
  relinkHref,
  relinkMarkdown,
  relinkToc,
};
