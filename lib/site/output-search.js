const fs = require('fs');
const path = require('path');

const {
  draftPages,
  unpublishedFiles,
  unpublishedPages,
} = require('../../src/plugins/remark-unpublished-links');
const {
  isInternal,
  isOnSite,
  markdownPages,
} = require('../convert/course-scanner');
const { parseFrontmatter } = require('../convert/frontmatter');
const { markdownTokens } = require('../convert/markdown-tokens');
const { idOf, routeOf } = require('../convert/site-routes');
const { realPathOf } = require('../paths/contain');
const { staticDirectoriesFor } = require('../paths/site-address');
const { CATEGORY_FILE } = require('../project/category-file');
const { createVisibility } = require('../project/visibility');

/**
 * What a built website gives away of what the course hides: the path of an
 * unpublished page, file or module, the text of one, or a folder of the machine
 * that built it.
 *
 * The site is made not to (lib/site/preset.js, lib/site/create-config.js and
 * src/plugins/remark-unpublished-links.js), but all of that goes by how
 * Docusaurus writes its files today, the package accepts any later 3.x, and a
 * project may have a configuration of its own. So `npx coursewright build`
 * searches what was written.
 *
 * A name counts wherever it stands, and not where a page students can read says
 * it: a name that is in the words of such a page, or in a file the author put
 * on the site, is no secret any more, and the build can do nothing about it.
 */

/** What Docusaurus writes as text. A name elsewhere is in an author's file. */
const TEXT = /\.(?:html?|[cm]?js|css|json|map|xml|txt|mdx?|svg|webmanifest)$/i;

/** A file a page carries in itself, as an image under 10 kB is. */
const DATA_ADDRESS =
  /data:[\w.+-]+\/[\w.+-]+(?:;[\w.=+-]+)*;base64,([\w+/=]+)/g;

/** A name that can stand next to a path without being part of it. */
const WORD = /[\w-]/;
const QUOTE = /["'`]/;

/** How the built files are read: one character for each byte. */
const asRead = (text) => Buffer.from(text, 'utf8').toString('latin1');

/**
 * A name in each form a built file can hold it in, as it is read. Docusaurus
 * writes its JavaScript in ASCII, so a letter outside it becomes an escape, and
 * an address has it in percent signs.
 *
 * @param {string} text
 * @returns {string[]}
 */
function spellings(text) {
  const found = new Set();
  for (const form of [text, text.normalize('NFC'), text.normalize('NFD')]) {
    found.add(asRead(form));
    found.add(encodeURI(form));
    found.add(asRead(form.replaceAll('&', '&amp;')));
    for (const short of [true, false]) {
      found.add(
        form.replace(/[^\0-\x7f]/g, (unit) => {
          const hex = unit.charCodeAt(0).toString(16);
          return short && hex.length === 2
            ? `\\x${hex}`
            : `\\u${hex.padStart(4, '0')}`;
        }),
      );
    }
  }
  return [...found];
}

/** A folder with its drive in either case, by who was asked for the folder. */
function withEitherDrive(forms) {
  return forms.flatMap((form) =>
    /^[a-z]:/i.test(form)
      ? [
          form[0].toLowerCase() + form.slice(1),
          form[0].toUpperCase() + form.slice(1),
        ]
      : [form],
  );
}

/** A folder as a person writes it: with the slashes of either system. */
function folderAsWritten(folder) {
  return [...new Set(withEitherDrive([folder, folder.replaceAll('\\', '/')]))];
}

/**
 * A folder of the machine in each form: with the backslashes of Windows as they
 * are, doubled in a string, doubled again in one inside another, and as slashes.
 */
function folderSpellings(folder) {
  const forms = [folder, folder.replaceAll('\\', '/')];
  if (forms[1] !== folder) {
    forms.push(folder.replaceAll('\\', '\\\\'));
    forms.push(folder.replaceAll('\\', '\\\\\\\\'));
  }
  return [...new Set(withEitherDrive(forms).flatMap(spellings))];
}

/**
 * The folders of this machine no site should name, the longest first. One
 * directly under the root (`/root`, `/app`) is left out: it says nothing about
 * anybody, and is an ordinary address on many a site.
 */
function machineFolders(folders) {
  return [...new Set(folders.flatMap((dir) => [dir, realPathOf(dir)]))]
    .filter((dir) =>
      path.relative(path.parse(dir).root, dir).includes(path.sep),
    )
    .sort((one, other) => other.length - one.length);
}

/** Every file below a folder, as absolute paths; none when it is not there. */
function filesBelow(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return filesBelow(full);
    return entry.isFile() ? [full] : [];
  });
}

/** What the site hides, as paths under `course/` with forward slashes. */
function hiddenIn(courseDir, projectDir) {
  const visibility = createVisibility({ projectDir, courseDir });
  return {
    pages: [
      ...new Set([
        ...unpublishedPages(courseDir, visibility),
        ...draftPages(courseDir),
      ]),
    ],
    files: unpublishedFiles(courseDir, visibility),
    modules: fs
      .readdirSync(courseDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !isInternal(entry.name))
      .map((entry) => entry.name)
      .filter(visibility.hidesModule),
  };
}

/**
 * The names to look for, by how each begins, so a file is read once for a
 * module rather than once for every page in it.
 *
 * @returns {Map<string, {text: string, item: string, kind: string,
 *   quoted: boolean}[]>}
 */
function namesOf(hidden, courseDir, shownFiles) {
  const names = new Map();
  const add = (start, text, name) => {
    const starts = spellings(start);
    for (const spelled of spellings(text)) {
      const key = starts.find((each) => spelled.startsWith(each)) ?? spelled;
      if (!names.has(key)) names.set(key, []);
      names.get(key).push({ ...name, text: spelled });
    }
  };
  const topOf = (file) => `${file.split('/')[0]}/`;
  /**
   * What comes before `text` in the path of a file the site shows, where that
   * path is a longer one with `text` in it: `03-b/` for the hidden
   * `01-a/02-c.md` beside a shown `03-b/01-a/02-c.md`, a subsection named as a
   * module is. Behind one of these the name is the shown file's.
   */
  const longer = (text) => {
    const heads = shownFiles.flatMap((file) => {
      const at = file.indexOf(`/${text}`);
      return at === -1 ? [] : spellings(file.slice(0, at + 1));
    });
    return heads.length > 0 ? { heads: [...new Set(heads)] } : {};
  };

  for (const kind of ['page', 'file']) {
    for (const item of hidden[`${kind}s`]) {
      // A name without a folder can be anybody's: `about.md`.
      const text = item.includes('/') ? item : `course/${item}`;
      add(topOf(text), text, { item, kind, said: item, ...longer(text) });
    }
  }
  const isHidden = new Set(hidden.pages);
  const idIn = (page) => idOf(page, dataOf(path.join(courseDir, page)));
  // `03-a/01-b.md` and `04-a/01-b.md` have one id, so the other may be shown.
  const shown = new Set(
    markdownPages(courseDir)
      .filter((page) => !isHidden.has(page))
      .map(idIn),
  );
  for (const item of hidden.pages) {
    const id = idIn(item);
    if (!id.includes('/') || shown.has(id)) continue;
    add(topOf(id), id, { item, kind: 'page', said: id, quoted: true });
  }
  for (const item of hidden.modules) {
    // `files/` is part of many an address of a site, `03-files/` of none.
    const numbered = /^\d+[-_. ]/.test(item);
    const said = numbered ? item : `course/${item}`;
    const name = { item, kind: 'module', said };
    const text = `${said}/`;
    add(text, text, { ...name, ...longer(text) });
    if (numbered) add(item, item, { ...name, quoted: true });
  }
  // The longest first, so a page is named rather than its module.
  for (const list of names.values()) {
    list.sort((one, other) => other.text.length - one.text.length);
  }
  return names;
}

/** An address as two of them are compared: without a slash at its end. */
const comparable = (route) => route.replace(/(?<=.)\/+$/, '');

/** What a page of the project's own is written in, in `src/pages`. */
const OWN_PAGE = ['.md', '.mdx', '.js', '.jsx', '.ts', '.tsx'];

/**
 * The pages the site has at the address of a hidden page: the page itself is
 * there to read, whatever the files of the site say of it. By the addresses
 * the packaged configuration gives (lib/convert/site-routes.js); a project
 * that gives its pages other ones is not found this way.
 *
 * Not the page at the root, which a project may make itself, nor one at an
 * address that a page on the site or a page of the project's own has as well.
 *
 * @returns {{file: string, item: string}[]} `file` under `outDir`, with
 *   forward slashes.
 */
function pagesBuilt(hidden, courseDir, projectDir, outDir) {
  if (hidden.pages.length === 0) return [];
  const isHidden = new Set(hidden.pages);
  const routeIn = (page) =>
    comparable(routeOf(page, dataOf(path.join(courseDir, page))));
  const shown = new Set(
    markdownPages(courseDir)
      .filter((page) => !isHidden.has(page))
      .map(routeIn),
  );
  const ownPages = path.join(projectDir, 'src', 'pages');
  const isOwn = (route) =>
    OWN_PAGE.some(
      (extension) =>
        fs.existsSync(path.join(ownPages, `${route}${extension}`)) ||
        fs.existsSync(path.join(ownPages, route, `index${extension}`)),
    );
  const found = [];
  for (const item of hidden.pages) {
    const route = routeIn(item);
    if (route === '/' || shown.has(route) || isOwn(route)) continue;
    // With a slash at the end of an address, which is the default, and without.
    for (const file of [`${route}/index.html`, `${route}.html`]) {
      if (fs.existsSync(path.join(outDir, file))) {
        found.push({ file: file.slice(1), item });
      }
    }
  }
  return found;
}

/** The frontmatter of a page, or nothing for one that cannot be read. */
function dataOf(file) {
  try {
    return parseFrontmatter(fs.readFileSync(file, 'utf8'), file).data ?? {};
  } catch {
    return {};
  }
}

/** Whether `text[at]` begins a name of its own there, and not within a word. */
function standsAlone(text, at, length, quoted) {
  const before = text[at - 1] ?? '';
  const after = text[at + length] ?? '';
  if (!quoted) return !WORD.test(before) && !WORD.test(after);
  // `"`, `\"` in a string that holds another, and `&quot;` in HTML.
  return (
    (QUOTE.test(before) || text.startsWith('&quot;', at - 6)) &&
    (QUOTE.test(after) ||
      /^(?:\\+["'`]|&quot;)/.test(text.slice(at + length, at + length + 8)))
  );
}

/** The type of a navbar item that leads to a page. A sidebar's is `link`. */
const DOC_ITEM = /\btype(?:\\*["'])?\s*:\s*\\*["'`]doc\\*["'`]/;

/**
 * Whether the id at `at` is that of the page a navbar item leads to:
 * `{type:"doc",docId:"…"}`, with its keys in any order.
 */
function isNavbarItem(text, at) {
  const key = text.slice(Math.max(0, at - 24), at);
  if (!/docId(?:\\*["'])?\s*:\s*\\*["'`]$/.test(key)) return false;
  const item = text.slice(text.lastIndexOf('{', at), text.indexOf('}', at));
  return DOC_ITEM.test(item);
}

/** The names of hidden items in the text of a built file. */
function* namesIn(text, names) {
  for (const [start, list] of names) {
    for (let at = text.indexOf(start); at !== -1;) {
      const found = list.find(
        (name) =>
          text.startsWith(name.text, at) &&
          standsAlone(
            text,
            at,
            // The slash behind a module is the end of its name.
            name.text.length - (name.text.endsWith('/') ? 1 : 0),
            name.quoted,
          ) &&
          // Not the end of the longer path of a file the site shows.
          !name.heads?.some((head) => text.startsWith(head, at - head.length)),
      );
      if (found) {
        const navbar = Boolean(found.quoted) && isNavbarItem(text, at);
        yield { ...found, navbar };
      }
      at = text.indexOf(start, at + (found ? found.text.length : 1));
    }
  }
}

/** A quoted file name with a number in front, as an item has. */
const QUOTED_NAME = /["'](\d+[^"'\\/<>\n]{1,200})\\*["']/g;

/**
 * The unpublished files by their bare name, in which a module lists them in its
 * `_category_.json`. Not one that a published file has as well.
 */
function bareNames(hidden, published) {
  const taken = new Set(published.map((file) => path.basename(file)));
  const names = new Map();
  for (const item of hidden.files) {
    const said = path.posix.basename(item);
    if (taken.has(said)) continue;
    for (const text of spellings(said)) {
      names.set(text, { item, kind: 'file', said });
    }
  }
  return names;
}

/** Files by their bytes: `like(bytes)` gives the first that holds the same. */
function filesByBytes(files) {
  const bySize = new Map();
  for (const file of files) {
    const { size } = fs.statSync(file);
    if (size === 0) continue;
    if (!bySize.has(size)) bySize.set(size, []);
    bySize.get(size).push({ file, bytes: null });
  }
  return {
    has: (size) => bySize.has(size),
    like: (bytes) =>
      (bySize.get(bytes.length) ?? []).find((each) => {
        each.bytes ??= fs.readFileSync(each.file);
        return each.bytes.equals(bytes);
      })?.file,
  };
}

/**
 * The words of the pages and the module names on the site, asked only once a
 * name was found. The address of a link or an image that stays on the site is
 * none of them: the link to an unpublished page loses it. Nor is a comment.
 */
function publicWords(courseDir, hidden) {
  const isHidden = new Set(hidden.pages);
  let texts = null;
  const read = () => {
    const pages = markdownPages(courseDir)
      .filter((page) => isOnSite(page) && !isHidden.has(page))
      .map((page) => fs.readFileSync(path.join(courseDir, page), 'utf8'));
    const folders = filesBelow(courseDir)
      .filter((file) => path.basename(file) === CATEGORY_FILE)
      .filter((file) => {
        const [module] = path.relative(courseDir, file).split(path.sep);
        return !hidden.modules.includes(module);
      })
      .map(labelsOf);
    return [
      ...pages.map((raw) => ({ raw })),
      ...folders.map((raw) => ({ raw, words: raw })),
    ];
  };
  return (said) => {
    texts ??= read();
    const form = said.normalize();
    return texts.some((text) => {
      if (!text.raw.normalize().includes(form)) return false;
      text.words ??= wordsOf(text.raw);
      return text.words.normalize().includes(form);
    });
  };
}

/** What a `_category_.json` puts on the site in words. */
function labelsOf(file) {
  try {
    const { label, description, link } = JSON.parse(
      fs.readFileSync(file, 'utf8'),
    );
    return [label, description, link?.title, link?.description].join('\n');
  } catch {
    return '';
  }
}

/** An element whose addresses the build resolves. */
const RESOLVED = /<(?:a|img|source|video|audio|track)\b[^>]*>/gi;

/** One such address in it, with what comes before its value. */
const ADDRESS =
  /(\s(?:href|src|srcset|poster)\s*=\s*)("[^"]*"|'[^']*'|[^\s>]+)/gi;

/**
 * An address that leads off the site: `https://…`, `mailto:…`, `//…`. The
 * build leaves one as it is written, so what it names the page says.
 */
const LEADS_AWAY = /^["']?(?:[a-z][a-z\d+.-]*:|\/\/)/i;

/**
 * A page without its comments and without the addresses of its links and
 * images that stay on the site.
 */
function wordsOf(raw) {
  const [front] = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(raw) ?? [''];
  const words = [front];
  const visit = (tokens = []) => {
    for (const token of tokens) {
      if (['link', 'image', 'def'].includes(token.type)) {
        // The site shows a title as well, and an address that leads away.
        const away = LEADS_AWAY.test(token.href ?? '') ? token.href : '';
        words.push(`${token.title ?? ''}\n${away}\n`);
      } else if (token.type === 'code') {
        // What stands behind the language: the title of the block.
        words.push(`${token.lang ?? ''}\n`);
      }
      if (token.type === 'html') {
        const text = token.raw
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(RESOLVED, (tag) =>
            tag.replace(ADDRESS, (whole, before, address) =>
              LEADS_AWAY.test(address) ? whole : `${before}""`,
            ),
          );
        words.push(text);
      } else if (token.type === 'table') {
        for (const cell of [token.header, ...token.rows].flat()) {
          visit(cell.tokens);
        }
      } else if (token.items || token.tokens) {
        visit(token.items ?? token.tokens);
      } else if (token.type !== 'def') {
        words.push(token.text ?? '');
      }
    }
    words.push('\n');
  };
  visit(markdownTokens(raw.slice(front.length)));
  return words.join('');
}

/**
 * Search a built website.
 *
 * @param {object} options
 * @param {string} options.projectDir
 * @param {string} options.outDir - What the build wrote.
 * @param {string[]} options.folders - Folders of this machine that no file may
 *   name.
 * @returns {{leaks: Find[], navbar: Find[]}} `leaks` is what should not be
 *   there. `navbar` is each page whose id is there because a navbar item leads
 *   to the page, which Docusaurus needs and a visitor can read.
 *
 * @typedef {object} Find
 * @property {string} file - Under `outDir`, with forward slashes.
 * @property {'page'|'file'|'module'|'folder'} kind
 * @property {string} item - The path under `course/`, or the folder.
 * @property {boolean} whole - Whether the file holds the item itself, and not
 *   its name.
 */
function searchOutput({ projectDir, outDir, folders }) {
  const courseDir = path.join(projectDir, 'course');
  if (!fs.existsSync(courseDir)) return { leaks: [], navbar: [] };
  const hidden = hiddenIn(courseDir, projectDir);
  const inCourse = (item) => path.join(courseDir, item);
  const isHidden = new Set([...hidden.pages, ...hidden.files].map(inCourse));
  const published = [courseDir, ...staticDirectoriesFor(projectDir)].flatMap(
    (dir) => filesBelow(dir).filter((file) => !isHidden.has(file)),
  );

  const names = namesOf(
    hidden,
    courseDir,
    published
      .filter((file) => file.startsWith(courseDir + path.sep))
      .map((file) => path.relative(courseDir, file).split(path.sep).join('/')),
  );
  const bare = bareNames(hidden, published);
  const machine = machineFolders(folders).map((item) => ({
    name: { item, kind: 'folder', said: item },
    texts: folderSpellings(item),
  }));
  const secrets = filesByBytes([...isHidden]);
  const own = filesByBytes(published);
  const itemOf = new Map(
    ['page', 'file'].flatMap((kind) =>
      hidden[`${kind}s`].map((item) => [inCourse(item), { item, kind }]),
    ),
  );

  /** The hidden item these are the bytes of, unless the site has them too. */
  const secretIn = (bytes) => {
    const file = secrets.like(bytes);
    return file && !own.like(bytes) ? itemOf.get(file) : undefined;
  };

  const finds = [];
  for (const { file, item } of pagesBuilt(
    hidden,
    courseDir,
    projectDir,
    outDir,
  )) {
    // Not a file the project serves as it is, at that address by chance.
    if (own.like(fs.readFileSync(path.join(outDir, file)))) continue;
    finds.push({ file, kind: 'page', item, said: item, whole: true });
  }
  for (const full of filesBelow(outDir)) {
    const { size } = fs.statSync(full);
    const isText = TEXT.test(full);
    if (!isText && !secrets.has(size)) continue;
    const bytes = fs.readFileSync(full);
    const file = path.relative(outDir, full).split(path.sep).join('/');

    const secret = secretIn(bytes);
    if (secret) finds.push({ ...secret, file, whole: true });
    if (!isText) continue;

    const text = bytes.toString('latin1');
    for (const [, data] of text.matchAll(DATA_ADDRESS)) {
      const carried = secretIn(Buffer.from(data, 'base64'));
      if (carried) finds.push({ ...carried, file, whole: true });
    }
    const named = [...namesIn(text, names)];
    for (const [, name] of bare.size ? text.matchAll(QUOTED_NAME) : []) {
      if (bare.has(name)) named.push(bare.get(name));
    }
    const folder = machine.find(({ texts }) =>
      texts.some((each) => holdsFolder(text, each)),
    );
    if (folder) named.push(folder.name);
    // A file the author put on the site says what it says.
    if (named.length > 0 && !secret && !own.like(bytes)) {
      finds.push(...named.map((name) => ({ ...name, file, whole: false })));
    }
  }

  const isSaid = publicWords(courseDir, hidden);
  const inNavbar = new Set(
    finds.filter(({ navbar }) => navbar).map(({ item }) => item),
  );
  const leaks = new Map();
  const navbar = new Map();
  for (const { file, kind, item, whole, said, quoted } of finds) {
    // A folder is said in whichever way a person writes its slashes.
    const ways = kind === 'folder' ? folderAsWritten(said) : [said];
    if (!whole && ways.some(isSaid)) continue;
    const find = { file, kind, item, whole };
    if (kind === 'page' && quoted && inNavbar.has(item)) navbar.set(item, find);
    else leaks.set(`${file} ${kind} ${item} ${whole}`, find);
  }
  // What is there itself before what is only named: the refusal lists a few.
  const listed = [...leaks.values()].sort(
    (one, other) => Number(other.whole) - Number(one.whole),
  );
  return { leaks: listed, navbar: [...navbar.values()] };
}

/** Whether a file names a folder, and not one that begins or ends like it. */
function holdsFolder(text, folder) {
  for (let at = text.indexOf(folder); at !== -1;) {
    if (standsAlone(text, at, folder.length, false)) return true;
    at = text.indexOf(folder, at + 1);
  }
  return false;
}

module.exports = { searchOutput };
