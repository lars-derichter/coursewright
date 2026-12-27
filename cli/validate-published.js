const fs = require('fs');
const path = require('path');

const { flattenItems } = require('../lib/convert/course-scanner');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const { extractFileReferences } = require('../lib/convert/link-resolver');
const { toPosixPath } = require('../lib/paths/posix');
const { quotedForShell } = require('../lib/paths/shell');
const { nameIn } = require('../lib/paths/unicode-form');
const { canvasInUse } = require('../lib/project/canvas-in-use');
const { readPublishState } = require('../lib/project/category-file');
const { publishables, publishedKey } = require('../lib/project/publishables');
const {
  awaitsCanvasState,
  publishedValue,
} = require('../lib/project/publish-state');
const { readSyncFile, syncFilePath } = require('../lib/project/sync-file');
const { createVisibility } = require('../lib/project/visibility');

/**
 * What `validate` says about the publish state of a course that uses Canvas: a
 * module or an item without a `published` key is unpublished, and that is
 * seldom what was meant. A warning, so that it never stops a deploy.
 *
 * What a sync has not taken from Canvas yet is no fault of a file. The next one
 * writes the key, so that is one line for the course.
 *
 * And a published page that shows the file of an unpublished file item
 * (`closedFiles`), and two file items on one file that differ
 * (`splitFiles`).
 *
 * @param {Array<object>} modules - From scanCourse().
 * @param {string} courseDir - Absolute path to the scanned course directory.
 * @param {string} projectRoot
 * @returns {string[]}
 */
function publishWarnings(modules, courseDir, projectRoot) {
  if (!canvasInUse({ projectRoot })) return [];
  const syncFile = readSyncFile(syncFilePath(projectRoot));
  const warnings = [];
  let awaiting = 0;

  for (const publishable of publishables(modules)) {
    const { key, kind } = publishable;
    if (awaitsCanvasState(syncFile, key)) {
      awaiting += 1;
      continue;
    }
    if (kind === 'folder') warnings.push(...missingFiles(courseDir, key));
    if (publishedKey(courseDir, publishable) !== null) continue;
    warnings.push(
      kind === 'folder'
        ? unpublishedFolder(courseDir, key)
        : `${key}: \`published\` is neither true nor false, so the item is ` +
            'unpublished.',
    );
  }

  if (awaiting > 0) {
    warnings.unshift(
      `The publish state of ${awaiting} of the modules and items on Canvas ` +
        'was not taken from there yet. Run `npx coursewright sync` to write ' +
        'it into the files.',
    );
  }
  return [
    ...warnings,
    ...splitFiles(modules, courseDir, syncFile),
    ...closedFiles(modules, courseDir, projectRoot),
  ];
}

/**
 * The warning for a folder without the key. The file that holds it need not be
 * there, and then the folder is what to name.
 */
function unpublishedFolder(courseDir, key) {
  const what = key.includes('/') ? 'subsection' : 'module';
  if (fs.existsSync(path.join(courseDir, key, '_category_.json'))) {
    return (
      `${key}/_category_.json: \`published\` under customProps is neither ` +
      `true nor false, so the ${what} is unpublished.`
    );
  }
  return (
    `${key}: the ${what} is unpublished, because it has no _category_.json ` +
    'to say that it is published. `npx coursewright publish ' +
    `${quotedForShell(key)}\` writes one.`
  );
}

/**
 * The file items for each file under `course/`, by its path: those that say they
 * are published, and those that do not. What a sync has not taken from Canvas
 * yet says nothing here. `publish` asks it as well.
 *
 * @returns {Map<string, {open: string[], closed: string[]}>}
 */
function itemsByFile(modules, courseDir, syncFile) {
  const byFile = new Map();
  for (const item of modules.flatMap((mod) => flattenItems(mod.items))) {
    const { canvasType, relativePath } = item;
    if (canvasType !== 'file' || !relativePath) continue;
    if (awaitsCanvasState(syncFile, relativePath)) continue;
    let ref = relativePath;
    let published;
    if (relativePath.endsWith('.md')) {
      const data = frontmatterAt(path.join(courseDir, relativePath));
      if (typeof data?.file_ref !== 'string') continue;
      ref = wrappedFile(relativePath, data);
      published = publishedValue(data) === true;
    } else {
      published = !listedUnpublished(courseDir, relativePath);
    }
    const on = byFile.get(ref) ?? { open: [], closed: [] };
    on[published ? 'open' : 'closed'].push(relativePath);
    byFile.set(ref, on);
  }
  return byFile;
}

/**
 * A warning for each file that a published and an unpublished file item are for.
 * It is one file on Canvas, with one lock, and a sync has it closed for both.
 */
function splitFiles(modules, courseDir, syncFile) {
  return [...itemsByFile(modules, courseDir, syncFile)]
    .filter(([, { open, closed }]) => open.length > 0 && closed.length > 0)
    .map(
      ([ref, { open, closed }]) =>
        `${ref}: ${open.join(', ')} ${open.length === 1 ? 'is' : 'are'} ` +
        `published and ${closed.join(', ')} ` +
        `${closed.length === 1 ? 'is' : 'are'} not, and all of them are for ` +
        'this one file. On Canvas a file is open or closed for every file ' +
        'item on it, so students can open it from none of them, and the next ' +
        'sync unpublishes the others here as well. Publish all of them, or ' +
        'give one a copy of the file under another name.',
    );
}

/** The frontmatter of a file, or null: `validate` names one it cannot read. */
function frontmatterAt(file) {
  try {
    return parseFrontmatter(fs.readFileSync(file, 'utf8')).data;
  } catch {
    return null;
  }
}

/** The file a wrapper is for, by its path under `course/`. */
function wrappedFile(relativePath, data) {
  return path.posix.join(
    path.posix.dirname(relativePath),
    toPosixPath(data.file_ref),
  );
}

/** The types whose body goes to Canvas, with the files it links to and shows. */
const WITH_BODY = new Set(['page', 'assignment', 'discussion']);

/**
 * A warning for each published page that links to or shows a file an
 * unpublished file item wraps. The two are one file on Canvas, with one lock,
 * which is the publish state of the item: the page is there for students and
 * its file is not. The website has no such lock and builds the file in for the
 * page.
 *
 * An item that says `published: true` in a module that is unpublished is left
 * out: Canvas hides it with the module, and its file is not locked.
 *
 * A file dropped into a folder without a wrapper is a file item itself, and
 * unpublished when its folder lists it under `unpublished_files`. A link to it
 * is a link to that item, which the website drops as it drops one to an
 * unpublished page. An image goes with it, and leaves a gap in the page rather
 * than words without a link, so that gets a warning of its own. So does an image
 * out of an unpublished module, which only Canvas shows.
 */
function closedFiles(modules, courseDir, projectRoot) {
  const { hidesFile, hidesItem } = createVisibility({
    projectDir: projectRoot,
    courseDir,
  });
  const wrappers = new Map();
  const dropped = new Set();
  const pages = [];
  for (const item of modules.flatMap((mod) => flattenItems(mod.items))) {
    const { canvasType, relativePath } = item;
    if (canvasType !== 'file' && !WITH_BODY.has(canvasType)) continue;
    if (!relativePath?.endsWith('.md')) {
      if (relativePath && hidesFile(relativePath)) dropped.add(relativePath);
      continue;
    }
    let raw;
    let data;
    try {
      raw = fs.readFileSync(path.join(courseDir, relativePath), 'utf8');
      ({ data } = parseFrontmatter(raw));
    } catch {
      // `validate` names a file it cannot read as an error of its own.
      continue;
    }
    const hidden = hidesItem(relativePath, data);
    if (canvasType !== 'file') {
      if (!hidden) pages.push({ relativePath, raw });
      continue;
    }
    if (!hidden || publishedValue(data) === true) continue;
    if (typeof data.file_ref !== 'string') continue;
    const ref = wrappedFile(relativePath, data);
    if (!wrappers.has(ref)) wrappers.set(ref, relativePath);
  }

  return pages.flatMap(({ relativePath, raw }) => [
    ...extractFileReferences(raw, relativePath)
      .map((ref) => nameIn(wrappers, ref))
      .filter(Boolean)
      .map((ref) => {
        const wrapper = wrappers.get(ref);
        return (
          `${relativePath}: links to or shows ${ref}, which the unpublished ` +
          `file item ${wrapper} wraps. The two are one file on Canvas, so ` +
          'students cannot open it from this page either, while the website ' +
          `gives it to every visitor. Publish ${wrapper}, or link to that ` +
          'item instead of to the file: then the website leaves the link ' +
          'out, and on Canvas the file stays closed.'
        );
      }),
    ...extractFileReferences(raw, relativePath, { images: true })
      .map((ref) => nameIn(dropped, ref))
      .filter(Boolean)
      .map((ref) =>
        listedUnpublished(courseDir, ref)
          ? `${relativePath}: shows ${ref}, an unpublished file that is an ` +
            'item itself. The image and the item are one file on Canvas, so ' +
            'students do not see it on this page either, and the website and ' +
            'the exports leave it out. Publish it (`npx coursewright publish ' +
            `${quotedForShell(ref)}\`), or show a copy of it from a \`_files/\` folder, which ` +
            'is no item.'
          : `${relativePath}: shows ${ref}, an item of an unpublished ` +
            'module. The website and the exports leave the image out with ' +
            'the module, while students see it on this page on Canvas. ' +
            'Publish the module, or show a copy of the file from a `_files/` ' +
            'folder, which is no item.',
      ),
  ]);
}

/** Whether a folder lists a file in it under `unpublished_files`. */
function listedUnpublished(courseDir, relativePath) {
  const folder = path.join(courseDir, path.posix.dirname(relativePath));
  return Boolean(
    readPublishState(folder)?.unpublishedFiles.has(
      path.posix.basename(relativePath),
    ),
  );
}

/** The names a folder lists as unpublished files and does not hold. */
function missingFiles(courseDir, folder) {
  const absolute = path.join(courseDir, folder);
  const names = readPublishState(absolute)?.unpublishedFiles ?? [];
  return [...names]
    .filter((name) => !fs.existsSync(path.join(absolute, name)))
    .map(
      (name) =>
        `${folder}/_category_.json: unpublished_files names ${name}, and ` +
        'there is no such file. Name it as it is called now, or take it out.',
    );
}

module.exports = { itemsByFile, publishWarnings };
