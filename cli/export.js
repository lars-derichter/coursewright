const fs = require('fs');
const os = require('os');
const path = require('path');

const { InvalidArgumentError } = require('commander');

const log = require('./logger');
const { PROJECT_ROOT } = require('./project-root');
const { COURSE_DIR, resolveModuleSelectors } = require('./module-utils');
const {
  scanCourse,
  flattenItems,
  isSitePage,
} = require('../lib/convert/course-scanner');
const { preflight } = require('../lib/export/preflight');
const {
  RESERVED_VARIABLES,
  readDefaults,
} = require('../lib/export/defaults-file');
const { displayPath, resolveStyle } = require('../lib/export/style-resolver');
const {
  defaultsLayout,
  layoutVariables,
} = require('../lib/export/layout-variables');
const { PageImages } = require('../lib/export/page-images');
const {
  runPandoc,
  takeSignals,
  typstFontPaths,
} = require('../lib/export/pandoc');
const {
  buildCombinedMarkdown,
  contentsDepth,
} = require('../lib/export/assemble');
const { machineLinkLines } = require('../lib/export/machine-links');
const { buildPlainMarkdown } = require('../lib/export/plain-markdown');
const { parseToc, validateTocPaths } = require('../lib/export/toc');
const { loadCourseConfig } = require('../lib/config/course-config');
const { loadTheme, themeVariables } = require('../lib/config/theme');
const { getLabels } = require('../lib/config/labels');
const { slugify } = require('../lib/convert/slug');
const { unreadableRefusal } = require('../lib/convert/frontmatter');
const { toPosixPath } = require('../lib/paths/posix');
const { readSyncFile, syncFilePath } = require('../lib/project/sync-file');
const { createVisibility } = require('../lib/project/visibility');
const { RefusalError } = require('../lib/errors');
const {
  validateExportDestination,
  withFormatExtension,
  writeThroughTemp,
} = require('../lib/export/destination');
const { visible } = require('../lib/visible-text');

const EXPORTS_DIR = path.join(PROJECT_ROOT, 'exports');

/**
 * Parse repeatable `--var key=value` flags into an object. Used as a commander
 * collector, so a flag in another form is refused with the error commander
 * prints as a line and ends the run on.
 *
 * And so is a name the exporter's own template gets from pandoc, as the same
 * name under `variables:` in a defaults.yml is ignored: `--var body=x` gave a
 * PDF with `x` in the place of every page, reported as written.
 */
function collectVar(value, previous = {}) {
  const eq = value.indexOf('=');
  const key = value.slice(0, Math.max(eq, 0)).trim();
  if (key === '') {
    throw new InvalidArgumentError(
      'Write it as key=value, for instance --var margin=2cm.',
    );
  }
  if (RESERVED_VARIABLES.includes(key)) {
    throw new InvalidArgumentError(
      `The text of the document goes to a template by the name ${key}, so ` +
        'give yours another.',
    );
  }
  const val = value.slice(eq + 1);
  return { ...previous, [key]: val };
}

/**
 * Normalize the `-f` value to one of the three output formats.
 *
 * @param {string} [value] - Raw flag value; empty means the pdf default.
 * @returns {string} 'pdf', 'docx' or 'md'.
 * @throws {Error} When the value names no format we write.
 */
function parseFormat(value) {
  const format = String(value || '').toLowerCase();
  if (!format) return 'pdf';
  if (format !== 'pdf' && format !== 'docx' && format !== 'md') {
    throw new Error(`Unknown format "${visible(value)}". Use pdf, docx or md.`);
  }
  return format;
}

/**
 * Load the Canvas link map (relativePath -> {canvasType, canvasId}) and course
 * id from .canvas-sync.json, used to footnote cross-links whose target falls
 * outside the export. Returns empty context when nothing has been synced.
 *
 * It reads the sync file through the lenient reader in
 * `lib/project/sync-file.js`, not through `loadState`. The course-identity
 * refusal there exists to stop a *write* reaching the wrong Canvas course, and
 * export never writes to Canvas. It reads the file for one thing: each item's
 * Canvas id paired with the course id recorded beside it, which is the only
 * course those ids mean anything in, so what `.env` names does not enter into
 * it. A file this version cannot read (another schema, unparseable) gives an
 * empty context, because an export is not worth failing over when the only
 * thing lost is a footnote.
 *
 * A file that claims no course (`course_id: 0`) cannot produce a Canvas URL,
 * and half of one is worse than none: `/courses/0/pages/77` is a link that
 * resolves nowhere, printed into a PDF as though it worked. Handing out no id
 * at all puts the footnote through the same door as a target the link map has
 * never heard of: `rewriteCrossLinks` guards on `courseId != null` and falls
 * back to unlinked plain text.
 *
 * @param {object} [options]
 * @param {string} [options.file] - Injection point for tests: the sync file.
 */
function buildLinkContext({ file = syncFilePath(PROJECT_ROOT) } = {}) {
  const syncFile = readSyncFile(file);
  if (!syncFile) return {};

  const linkMap = new Map();
  for (const [itemPath, row] of syncFile.items) {
    if (row.canvas_id == null) continue;
    linkMap.set(toPosixPath(itemPath), {
      canvasType: row.canvas_type,
      canvasId: row.canvas_id,
    });
  }
  return { linkMap, courseId: syncFile.courseId ?? undefined };
}

/**
 * Build a flat index of every markdown/file item in the course, tagged with its
 * owning module, plus the raw scanned modules (which retain subheaders) and
 * what of them is left out for being unpublished.
 */
function indexCourse() {
  // What cannot be read stops the export of a selection that holds it.
  const modules = scanCourse(COURSE_DIR, { onUnreadable: () => {} });
  const byPath = new Map();
  for (const mod of modules) {
    for (const node of flattenItems(mod.items)) {
      if (node.type !== 'item') continue;
      byPath.set(toPosixPath(node.relativePath), {
        item: node,
        moduleFolder: mod.folderName,
        moduleName: mod.moduleName,
      });
    }
  }
  return {
    modules,
    byPath,
    visibility: createVisibility({
      projectDir: PROJECT_ROOT,
      courseDir: COURSE_DIR,
    }),
  };
}

/**
 * An item lifted out of its subfolder, for a selection. A scanned node in a
 * subfolder carries `indent: 1`, which the builders read as "one level below
 * the subfolder's heading". A selection is flat, so that heading is never
 * emitted, and the item would come out one level too deep under a heading
 * that is not there. A copy, because `byPath` and the scanned modules share
 * the node.
 */
function atItemLevel(item) {
  return { ...item, indent: 0 };
}

/**
 * Group loose item entries by their module, in course/module order. The groups
 * hold items only, no subheaders, so every item sits at item level.
 */
function groupByModule(entries, modules) {
  const order = modules.map((m) => m.folderName);
  const byFolder = new Map();
  for (const e of entries) {
    if (!byFolder.has(e.moduleFolder)) {
      byFolder.set(e.moduleFolder, {
        moduleTitle: e.moduleName,
        moduleFolder: e.moduleFolder,
        items: [],
      });
    }
    byFolder.get(e.moduleFolder).items.push(atItemLevel(e.item));
  }
  return order.filter((f) => byFolder.has(f)).map((f) => byFolder.get(f));
}

/**
 * Group loose item entries in the order given, starting a new group whenever
 * the module changes. A curated TOC is an order the author chose, so it is
 * kept exactly: Beta, Alpha, Gamma across two modules comes out as Beta under
 * its module, Alpha under the other, and Gamma under the first module's heading
 * again. groupByModule would merge Beta and Gamma and put the modules back in
 * course order.
 */
function groupConsecutive(entries) {
  const groups = [];
  for (const e of entries) {
    const last = groups[groups.length - 1];
    if (!last || last.moduleFolder !== e.moduleFolder) {
      groups.push({
        moduleTitle: e.moduleName,
        moduleFolder: e.moduleFolder,
        items: [],
      });
    }
    groups[groups.length - 1].items.push(atItemLevel(e.item));
  }
  return groups;
}

/** The title of every item in the groups, by its posix relativePath. */
function pageTitles(groups) {
  return new Map(
    groups
      .flatMap((group) => flattenItems(group.items))
      .filter((node) => node.type === 'item')
      .map((node) => [toPosixPath(node.relativePath), node.title]),
  );
}

/** Say which links lost their target, for being a path of the machine. */
function warnMachineLinks(found, groups) {
  for (const line of machineLinkLines(found, pageTitles(groups))) {
    log.warn(`[export] ${line}`);
  }
}

/** Collect the posix relativePaths of every markdown item in the groups. */
function collectIncludedPaths(groups) {
  const set = new Set();
  for (const group of groups) {
    for (const node of flattenItems(group.items)) {
      if (
        node.type === 'item' &&
        node.canvasType !== 'file' &&
        node.canvasType !== 'external_url'
      ) {
        set.add(toPosixPath(node.relativePath));
      }
    }
  }
  return set;
}

/**
 * Resolve a positional argument to either a module folder or an item path,
 * relative to course/. Accepts repo-relative, cwd-relative, and absolute paths.
 */
function resolvePositional(p, byPath) {
  const abs = path.resolve(process.cwd(), p);
  let stat;
  try {
    stat = fs.statSync(abs);
  } catch {
    throw new Error(`Path not found: ${visible(p)}`);
  }
  const rel = toPosixPath(path.relative(COURSE_DIR, abs));
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path is outside course/: ${visible(p)}`);
  }
  if (stat.isDirectory()) {
    // A directory directly under course/ is a module; deeper is unsupported.
    if (rel.includes('/')) {
      throw new Error(
        `Only whole modules can be exported by folder: ${visible(p)}`,
      );
    }
    return { kind: 'module', folder: rel };
  }
  if (!byPath.has(rel)) {
    if (isSitePage(rel)) {
      throw new Error(
        `${visible(p)} is a page of the website only: an export leaves an .mdx file out.`,
      );
    }
    throw new Error(`Not a course item: ${visible(p)}`);
  }
  return { kind: 'item', entry: byPath.get(rel) };
}

/**
 * Output-filename slug for a whole-course export. Never empty and never absurdly
 * long: slugify strips everything outside [a-z0-9], so a title written in a
 * non-Latin script slugs to '' and would land in a hidden `exports/.pdf`, and an
 * essay-length title would exceed the filesystem's name limit. The label
 * fallback can itself be empty, because it is overridable, hence the literal.
 */
function exportSlug(title, labels) {
  const slug =
    slugify(title) || slugify(labels.export.course_title) || 'course';
  return slug.slice(0, 100).replace(/-+$/, '');
}

/**
 * Resolve the export mode into { groups, regime, defaultSlug, defaultTitle }.
 * `labels` supplies the localized default titles/slugs (en when omitted), and
 * `course` the course's own name from course.config.yml, which titles any export
 * covering the whole course.
 */
function resolveMode(paths, options, index, labels = getLabels(), course = {}) {
  return withoutUnpublished(
    refuseUnreadable(resolveSelection(paths, options, index, labels, course)),
    index.visibility ?? createVisibility(),
  );
}

/**
 * A selection without what is unpublished, which keeps an item off the website
 * and out of every export, the markdown one included: a course PDF in a download
 * module would otherwise hand out next week's task or a solutions page the
 * Canvas copy keeps hidden. The same rule whatever chose the items, a module,
 * the course, `--flagged`, a TOC or a path named on the command line, and said
 * out loud when it leaves something out. A subfolder heading left with no item
 * under it goes too.
 *
 * @param {object} mode - What `resolveSelection` returned.
 * @param {object} visibility - From lib/project/visibility.js.
 * @throws {RefusalError} When everything selected is unpublished.
 */
function withoutUnpublished(mode, visibility) {
  const left = new Set();
  const keep = (node) => {
    if (node.type !== 'item') return true;
    const itemPath = toPosixPath(node.relativePath);
    if (!visibility.hidesItem(itemPath, node.frontmatter)) return true;
    left.add(itemPath);
    return false;
  };
  const groups = mode.groups
    .filter(({ moduleFolder }) => {
      if (!moduleFolder || !visibility.hidesModule(moduleFolder)) return true;
      left.add(`the module ${moduleFolder}`);
      return false;
    })
    .map((group) => ({
      ...group,
      items: group.items
        .map((node) =>
          node.type === 'subheader' && node.items
            ? { ...node, items: node.items.filter(keep) }
            : node,
        )
        .filter(
          (node) =>
            keep(node) &&
            !(
              node.type === 'subheader' &&
              node.items &&
              node.items.length === 0
            ),
        ),
    }))
    .filter((group) =>
      group.items.some(
        (node) => node.type === 'item' || (node.items && node.items.length > 0),
      ),
    );
  if (left.size === 0) return mode;
  const names = [...left].join(', ');
  if (groups.length === 0) {
    throw new RefusalError(
      `Nothing to export: ${visible(names)} ${left.size === 1 ? 'is' : 'are'} ` +
        `unpublished, which keeps ${left.size === 1 ? 'it' : 'them'} off the ` +
        'website and out of every export. Say `published: true` to export ' +
        `${left.size === 1 ? 'it' : 'them'}, or run \`npx coursewright ` +
        'publish`.',
    );
  }
  log.warn(`[export] Left out for being unpublished: ${visible(names)}`);
  return { ...mode, groups };
}

/**
 * A selection of which every page could be read, or the refusal that names the
 * others. Before `withoutUnpublished`, because a page in a course that uses
 * Canvas is unpublished when nothing in it says otherwise, and one that could
 * not be read would leave the export without a word.
 */
function refuseUnreadable(mode) {
  const unreadable = mode.groups
    .flatMap((group) => flattenItems(group.items))
    .filter((node) => node.unreadable)
    .map((node) => ({ file: node.relativePath, error: node.unreadable }));
  if (unreadable.length > 0) throw unreadableRefusal(unreadable);
  return mode;
}

/**
 * Whether `--flagged` takes an item. One that could not be read is taken, for
 * `refuseUnreadable` to stop on: it may have the flag.
 */
function isFlagged(item) {
  return Boolean(item.unreadable) || item.frontmatter?.export === true;
}

function resolveSelection(
  paths,
  options,
  index,
  labels = getLabels(),
  course = {},
) {
  const { modules, byPath } = index;
  const courseTitle = course.title || labels.export.course_title;
  // The tagline describes the course, so it only subtitles a document actually
  // titled after the course. A module export gets the course name instead.
  const courseSubtitle = course.tagline || undefined;
  const flagged = (entry) => !options.flagged || isFlagged(entry.item);

  // --toc <file>: export exactly the items listed in a TOC file, in order.
  if (options.toc) {
    let text;
    try {
      text = fs.readFileSync(path.resolve(process.cwd(), options.toc), 'utf8');
    } catch {
      throw new Error(`Could not read TOC file: ${visible(options.toc)}`);
    }
    const { meta, paths: tocPaths } = parseToc(text, options.toc);
    const { valid, missing } = validateTocPaths(tocPaths, byPath);
    // A stale line is an error, not a skip: a handout or a study pack missing
    // a page it was meant to hold is worse than no file, and a warning above a
    // "Wrote" line is easily missed. Usually a page renamed outside the tool.
    if (missing.length > 0) {
      throw new RefusalError(
        `The TOC file ${visible(options.toc)} lists ${missing.length === 1 ? 'a path' : 'paths'} ` +
          `that ${missing.length === 1 ? 'is' : 'are'} not a course item:\n` +
          missing.map((m) => `  - ${visible(m)}`).join('\n') +
          '\nCorrect or remove ' +
          (missing.length === 1 ? 'that line' : 'those lines') +
          ' and export again.',
      );
    }
    if (valid.length === 0)
      throw new Error('The TOC file lists no valid course items.');

    let entries = valid.map((p) => byPath.get(p));
    if (options.flagged) entries = entries.filter(flagged);
    if (entries.length === 0)
      throw new Error('No TOC items matched the export.');

    const groups = groupConsecutive(entries);
    return {
      groups,
      // More than one group means more than one module: consecutive grouping
      // only starts a new group when the module changes.
      regime: groups.length > 1 ? 'course' : 'flat',
      defaultSlug: 'toc',
      defaultTitle: meta.title || courseTitle,
      defaultSubtitle: meta.subtitle || courseSubtitle,
    };
  }

  // -m <selectors...> or a single directory positional -> whole modules.
  let moduleFolders = null;
  if (options.module && paths.length > 0) {
    throw new Error(
      `Cannot mix -m with item paths: ${visible(paths.join(', '))}. A module and ` +
        'item paths do not combine in one export.',
    );
  }
  if (options.module) {
    moduleFolders = resolveModuleSelectors(
      options.module,
      modules.map((m) => m.folderName),
    );
  } else if (paths.length === 1) {
    const resolved = resolvePositional(paths[0], byPath);
    if (resolved.kind === 'module') moduleFolders = [resolved.folder];
  }
  if (moduleFolders) {
    const selected = moduleFolders.map((folder) => {
      const mod = modules.find((m) => m.folderName === folder);
      if (!mod) throw new Error(`Module not found: ${visible(folder)}`);
      return mod;
    });
    // A whole module keeps its subheaders, and with them the indent of the
    // items under each. A flagged pick flattens them away, so it lifts its
    // items to item level as groupByModule does.
    const groups = selected
      .map((mod) => {
        let items = mod.items;
        if (options.flagged) {
          items = flattenItems(items)
            .filter((n) => n.type === 'item' && isFlagged(n))
            .map(atItemLevel);
        }
        return {
          moduleTitle: mod.moduleName,
          moduleFolder: mod.folderName,
          items,
        };
      })
      .filter((g) => flattenItems(g.items).some((n) => n.type === 'item'));
    if (groups.length === 0) {
      const which = moduleFolders.length === 1 ? 'module' : 'modules';
      throw new Error(
        `No items to export in ${which} ${visible(moduleFolders.join(', '))}.`,
      );
    }

    if (selected.length === 1) {
      const [mod] = selected;
      return {
        groups,
        regime: 'flat',
        defaultSlug: mod.folderName,
        defaultTitle: mod.moduleName,
      };
    }

    // Several modules read as a cut of the course, so they take its title and
    // its heading regime, and the slug says which modules it holds. The regime
    // follows the selection rather than what --flagged leaves of it, so every
    // page still sits under the heading of the module it came from.
    const prefixes = selected.map(
      (m) => (m.folderName.match(/^\d+/) || [m.folderName])[0],
    );
    return {
      groups,
      regime: 'course',
      defaultSlug: [exportSlug(options.title || courseTitle, labels)]
        .concat(prefixes)
        .join('-'),
      defaultTitle: options.title || courseTitle,
      defaultSubtitle: courseSubtitle,
    };
  }

  // Explicit item paths -> single item or ad-hoc selection.
  if (paths.length > 0) {
    const entries = [];
    for (const p of paths) {
      const resolved = resolvePositional(p, byPath);
      if (resolved.kind === 'module') {
        throw new Error(
          `Cannot mix a module folder with item paths: ${visible(p)}`,
        );
      }
      if (flagged(resolved.entry)) entries.push(resolved.entry);
    }
    if (entries.length === 0) throw new Error('No items matched the export.');

    if (entries.length === 1 && !options.flagged) {
      const e = entries[0];
      return {
        groups: [
          {
            moduleTitle: e.moduleName,
            moduleFolder: e.moduleFolder,
            items: [e.item],
          },
        ],
        regime: 'bare',
        defaultSlug: path.basename(e.item.relativePath).replace(/\.md$/i, ''),
        defaultTitle: e.item.title,
      };
    }

    const groups = groupByModule(entries, modules);
    return {
      groups,
      regime: groups.length > 1 ? 'course' : 'flat',
      defaultSlug: slugify(labels.export.selection_title),
      defaultTitle: options.title || labels.export.selection_title,
    };
  }

  // Nothing specified -> full course (optionally filtered by --flagged).
  let entries = [...byPath.values()];
  if (options.flagged) {
    entries = entries.filter((e) => isFlagged(e.item));
  }
  if (entries.length === 0) {
    throw new Error(
      options.flagged
        ? 'No items are flagged with export: true.'
        : 'No course items found.',
    );
  }

  if (options.flagged) {
    const groups = groupByModule(entries, modules);
    return {
      groups,
      regime: groups.length > 1 ? 'course' : 'flat',
      defaultSlug: 'flagged',
      defaultTitle: options.title || courseTitle,
      defaultSubtitle: courseSubtitle,
    };
  }

  // Full course: keep each module's original items (subheaders intact).
  const groups = modules
    .filter((m) => flattenItems(m.items).some((n) => n.type === 'item'))
    .map((m) => ({
      moduleTitle: m.moduleName,
      moduleFolder: m.folderName,
      items: m.items,
    }));
  return {
    groups,
    regime: 'course',
    defaultSlug: exportSlug(options.title || courseTitle, labels),
    defaultTitle: options.title || courseTitle,
    defaultSubtitle: courseSubtitle,
  };
}

/** Today's date as YYYY-MM-DD in local time, for the document's date line. */
function todayLocalIso() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;
}

/**
 * The metadata both flavours share: what the document is called, which course
 * it was cut from, and when it was made. The pandoc path adds the keys only
 * pandoc reads (`labels`, `toc`) on top of this.
 *
 * @param {object} mode - Result of resolveMode.
 * @param {object} options - CLI options.
 * @param {object} course - { title, language } from course.config.yml.
 * @returns {object} { regime, lang, date, title?, subtitle?, course? }
 */
function documentMeta(mode, options, { title, language }) {
  const meta = {
    regime: mode.regime,
    lang: language,
    date: todayLocalIso(),
  };
  if (mode.regime !== 'bare') {
    meta.title = options.title || mode.defaultTitle;
    const subtitle = options.subtitle || mode.defaultSubtitle;
    if (subtitle) meta.subtitle = subtitle;
    // The cover prints `course` under the document title, so a module or a
    // selection says which course it was cut from. Skipped when the document is
    // already titled after the course, which would print the name twice. No
    // title means no cover at all (template.typ gates the whole block on it).
    if (meta.title !== title) meta.course = title;
  }
  return meta;
}

/**
 * Every course item's file, as inputs no export may write over. All of them,
 * not only the selected ones: `-o` naming a page of another module destroys
 * it just the same. Wrapper files included; the binary behind a file item is
 * not an item and stays writable, which is how a study pack ships.
 *
 * @param {object} index - Result of indexCourse.
 * @param {string} [courseDir]
 * @returns {Array<{path: string, what: string}>}
 */
function courseInputs(index, courseDir = COURSE_DIR) {
  return [...index.byPath.keys()].map((rel) => ({
    path: path.join(courseDir, rel),
    what: 'the course item',
  }));
}

/**
 * Where an `-f md` export writes: `-o` when given, else exports/<slug>.md.
 *
 * A curated export slugs to `toc`, so `--toc exports/toc.md` without `-o`
 * resolves to the file the run just read, and writing there would replace the
 * item list with the pack built from it. Refused rather than written, as is a
 * destination that is a course item (validateExportDestination).
 *
 * @param {string} slug - The mode's default output slug.
 * @param {object} [options] - CLI options; `output` and `toc` are read.
 * @param {string} [exportsDir] - Injection point for tests.
 * @param {Array<{path: string, what: string}>} [inputs] - Further files the
 *   export reads, from courseInputs.
 * @returns {string} Absolute output path.
 * @throws {RefusalError} When the output would land on an input.
 */
function resolveMarkdownOutput(
  slug,
  options = {},
  exportsDir = EXPORTS_DIR,
  inputs = [],
) {
  const output = options.output || path.join(exportsDir, `${slug}.md`);
  return validateExportDestination(output, [...tocInput(options), ...inputs]);
}

/** The TOC file as an input, when the run reads one. */
function tocInput(options) {
  return options.toc
    ? [{ path: path.resolve(process.cwd(), options.toc), what: 'the TOC file' }]
    : [];
}

/**
 * Export to plain markdown: the study pack of ../lib/export/plain-markdown.js,
 * written straight to disk. No pandoc, no typst, no style and no theme.
 */
async function exportMarkdown(paths, options) {
  if (options.sample) {
    log.error(
      '[export] --sample renders the style sample, which has no markdown form.',
    );
    process.exit(1);
  }

  // Layout flags decide nothing about a markdown file. Said out loud rather
  // than refused: whoever typed --style should hear it did nothing without
  // re-running under -v, and a script passing a fixed set of flags should
  // still get its pack.
  const ignored = [
    ['--style', options.style],
    ['--template', options.template],
    ['--reference-doc', options.referenceDoc],
    ['--keep-markdown', options.keepMarkdown],
    ['--var', options.var && Object.keys(options.var).length > 0],
  ]
    .filter(([, given]) => given)
    .map(([flag]) => flag);
  if (ignored.length > 0) {
    const tail =
      ignored.length === 1
        ? 'it only applies to pdf and docx'
        : 'they only apply to pdf and docx';
    log.warn(`[export] Ignoring ${ignored.join(', ')}: ${tail}.`);
  }

  const { title, tagline, language, labels } = loadCourseConfig();

  let mode;
  const index = indexCourse();
  try {
    mode = resolveMode(paths, options, index, labels, {
      title,
      tagline,
    });
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }

  const meta = documentMeta(mode, options, { title, language });
  const machineLinks = [];
  const combined = buildPlainMarkdown(mode.groups, meta, {
    courseDir: COURSE_DIR,
    labels,
    machineLinks,
  });
  warnMachineLinks(machineLinks, mode.groups);

  // -o may point anywhere, a module's _files/ included; writeThroughTemp
  // creates the folder.
  try {
    const output = resolveMarkdownOutput(
      mode.defaultSlug,
      options,
      EXPORTS_DIR,
      courseInputs(index),
    );
    await writeThroughTemp(output, (tmp) =>
      fs.writeFileSync(tmp, combined, 'utf8'),
    );
    log.info(`[export] Wrote ${visible(path.relative(process.cwd(), output))}`);
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }
}

/**
 * Export course materials to PDF, DOCX or plain markdown.
 */
async function exportCmd(paths = [], options = {}) {
  let format;
  try {
    format = parseFormat(options.format);
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }

  // Before the preflight: markdown needs neither pandoc nor typst, and neither
  // a style nor a theme, so none of them may stand between it and its file.
  if (format === 'md') return exportMarkdown(paths, options);

  // Before the preflight as well: a mistyped value is wrong on any machine. A
  // DOCX takes no layout from a variable, so nothing is refused there.
  let variables = options.var || {};
  if (format === 'pdf') {
    try {
      variables = layoutVariables(variables);
    } catch (err) {
      log.error(`[export] ${err.message}`);
      process.exit(1);
    }
  }

  let versions;
  try {
    versions = await preflight({ format });
    log.verbose(
      `[export] pandoc ${versions.pandoc}` +
        (versions.typst ? `, typst ${versions.typst}` : ''),
    );
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }

  // The export style decides the layout, the theme the colours. Both can fail
  // on a bad name or a missing file; report that as a CLI error, not a stack.
  let style;
  let theme;
  try {
    style = resolveStyle({
      style: options.style,
      template: options.template,
      referenceDoc: options.referenceDoc,
    });
    theme = loadTheme();
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }
  log.verbose(`[export] style ${style.name}, theme ${theme.name}`);

  // A course's own defaults.yml goes to pandoc as it is, but for these.
  const defaults = readDefaults(style.defaultsFile);
  const defaultsName = displayPath(style.defaultsFile);
  for (const { line, reason } of defaults.ignored) {
    log.warn(
      `[export] Ignored \`${line}\` in ${defaultsName}: ${reason}. Take the ` +
        'line out.',
    );
  }
  style.defaults = defaults.rest;
  if (format === 'pdf') {
    try {
      variables = {
        ...defaultsLayout(defaults.variables, variables, defaultsName),
        ...variables,
      };
    } catch (err) {
      log.error(`[export] ${err.message}`);
      process.exit(1);
    }
  }
  if (format === 'pdf') {
    const fontPaths = typstFontPaths(style.fontsDir);
    log.verbose(
      `[export] font paths: ${fontPaths.join(path.delimiter) || '(system only)'}`,
    );
  }

  fs.mkdirSync(EXPORTS_DIR, { recursive: true });

  // Loaded before the sample branch: heading numbering is a course setting
  // and the sample should show the course's own choice.
  const config = loadCourseConfig();
  const common = {
    style,
    theme,
    format,
    variables,
    numberSections: config.export.number_headings,
  };

  // --sample: render the shipped kitchen-sink document. The sample is shared by
  // every style, so pandoc needs both its own directory and the selected
  // style's on the resource path to find `![](logo.png)`.
  if (options.sample) {
    const resourcePath = [path.dirname(style.sample), style.dir].join(
      path.delimiter,
    );
    try {
      const output = validateExportDestination(
        options.output
          ? withFormatExtension(options.output, format)
          : path.join(EXPORTS_DIR, `style-sample.${format}`),
        [{ path: style.sample, what: 'the style sample' }],
      );
      await writeThroughTemp(output, (tmp) =>
        run({
          ...common,
          input: style.sample,
          output: tmp,
          resourcePath,
          tocDepth: 2,
        }),
      );
      log.info(
        `[export] Wrote ${visible(path.relative(process.cwd(), output))}`,
      );
    } catch (err) {
      log.error(`[export] ${err.message}`);
      process.exit(1);
    }
    return;
  }

  const { title, tagline, language, labels } = config;

  let mode;
  const index = indexCourse();
  try {
    mode = resolveMode(paths, options, index, labels, {
      title,
      tagline,
    });
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }

  const meta = {
    ...documentMeta(mode, options, { title, language }),
    // Rendered labels travel as pandoc metadata so filter.lua and template.typ
    // pick them up without hardcoding any language themselves.
    labels: { ...labels.alerts, attachment: labels.export.attachment },
  };
  if (meta.regime !== 'bare') meta.toc = true;

  const { linkMap, courseId } = buildLinkContext();
  const images = new PageImages();
  const hiddenImages = new Set();
  const machineLinks = [];
  const combined = buildCombinedMarkdown(mode.groups, meta, {
    courseDir: COURSE_DIR,
    images,
    machineLinks,
    hidesFile: index.visibility.hidesFile,
    hiddenImages,
    includedPaths: collectIncludedPaths(mode.groups),
    linkMap,
    courseId,
    labels,
    onlineLabel: labels.export.online,
  });
  for (const line of images.leftOutLines(pageTitles(mode.groups))) {
    log.warn(`[export] ${line}`);
  }
  warnMachineLinks(machineLinks, mode.groups);

  if (hiddenImages.size > 0) {
    log.warn(
      '[export] Left out of the pages that show them, for being unpublished: ' +
        [...hiddenImages].join(', '),
    );
  }

  const slug = mode.defaultSlug;
  let output;
  try {
    output = validateExportDestination(
      options.output
        ? withFormatExtension(options.output, format)
        : path.join(EXPORTS_DIR, `${slug}.${format}`),
      [...tocInput(options), ...courseInputs(index)],
    );
  } catch (err) {
    log.error(`[export] ${err.message}`);
    process.exit(1);
  }

  // Write the combined markdown to a working file. When --keep-markdown is set
  // it lands in exports/ for inspection (as `<slug>.combined.md`, distinct from
  // any input such as a TOC file); otherwise it goes to a temp file.
  const mdPath = options.keepMarkdown
    ? path.join(EXPORTS_DIR, `${slug}.combined.md`)
    : path.join(os.tmpdir(), `course-export-${process.pid}-${Date.now()}.md`);
  // Before the working file is there: a signal that ended this process between
  // here and the start of pandoc left it among the temporary files.
  const signals = takeSignals();
  try {
    fs.writeFileSync(mdPath, combined, 'utf8');
    try {
      await writeThroughTemp(output, (tmp) =>
        run({
          ...common,
          input: mdPath,
          output: tmp,
          resourcePath: COURSE_DIR,
          images,
          tocDepth: contentsDepth(mode.groups, mode.regime),
          signals,
        }),
      );
    } catch (err) {
      // exitCode, not exit(): the finally below still removes the working file.
      log.error(`[export] ${err.message}`);
      process.exitCode = 1;
      return;
    } finally {
      if (!options.keepMarkdown) {
        try {
          fs.unlinkSync(mdPath);
        } catch {
          /* ignore */
        }
      }
    }
  } finally {
    signals.release();
  }

  log.info(`[export] Wrote ${visible(path.relative(process.cwd(), output))}`);
  if (options.keepMarkdown) {
    log.info(
      `[export] Kept combined markdown at ${visible(path.relative(process.cwd(), mdPath))}`,
    );
  }
}

/**
 * Run pandoc for one input file with the resolved style assets and theme.
 * Rejects when pandoc fails; the caller reports it, after writeThroughTemp has
 * removed the half-written file.
 *
 * @param {object} opts - The style, the theme and the `--var` values, and what
 *   runPandoc takes: input, output, format, resourcePath, tocDepth,
 *   numberSections, images, signals.
 */
async function run({ style, theme, variables, ...opts }) {
  await runPandoc({
    ...opts,
    filter: style.filter,
    defaultsFile: style.defaultsFile,
    defaults: style.defaults,
    template: style.template,
    referenceDoc: style.referenceDoc,
    // Theme colours travel as pandoc variables so template.typ reads them
    // instead of hardcoding a palette. An explicit --var still wins.
    variables: { ...themeVariables(theme), ...variables },
    logo: style.logo,
    fontsDir: style.fontsDir,
    styleFiles: style.files,
  });
}

module.exports = exportCmd;
module.exports.buildLinkContext = buildLinkContext;
module.exports.collectVar = collectVar;
module.exports.courseInputs = courseInputs;
module.exports.exportSlug = exportSlug;
module.exports.groupConsecutive = groupConsecutive;
module.exports.parseFormat = parseFormat;
module.exports.resolveMarkdownOutput = resolveMarkdownOutput;
module.exports.resolveMode = resolveMode;
