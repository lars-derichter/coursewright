const fs = require('fs');
const path = require('path');
const { prompt, createRL } = require('./module-utils');
const {
  getItems,
  printItems,
  selectModule,
  selectTargetDir,
  readPage,
  resolveItemPath,
} = require('./item-utils');
const { refuseClosingGap, renumberSequential } = require('./renumber');
const { writeMarkdown } = require('../lib/convert/format-markdown');
const { replaceBody } = require('../lib/convert/frontmatter');
const { displayTitle } = require('../lib/convert/course-scanner');
const { moveAssets, planAssetCarry } = require('../lib/convert/carry-assets');
const {
  footnoteDefinitions,
  linkDefinitions,
  usedDefinitions,
} = require('../lib/convert/definitions');
const { relinkMarkdown } = require('../lib/convert/relink');
const { insideCourse } = require('../lib/convert/relink-files');
const { RefusalError } = require('../lib/errors');
const { posixFromDisk } = require('../lib/paths/posix');
const { applyRenames } = require('./course-changes');
const { COURSE_DIR } = require('./module-utils');
const { _reportAssets: reportAssets } = require('./movetomodule-item');
const { visible } = require('../lib/visible-text');

/**
 * The blank lines at either end of a body, gone. What matters when two bodies
 * are joined is where the text starts and stops, not how each file was padded.
 * Indentation on the first line survives, so a body opening with an indented
 * code block still opens with one.
 */
function trimBlankLines(body) {
  return body.replace(/^(?:[ \t]*\n)+/, '').replace(/\s+$/, '');
}

/**
 * The body of the source as it reads from the folder of the target: every
 * relative address in it starts from the folder the page is in, so a body that
 * goes to another folder has each written anew (`relinkMarkdown`, as for a page
 * that moves). Nothing changes for two pages of one folder, or outside
 * `course/`.
 */
function bodyFrom(source, sourcePath, targetPath, courseDir) {
  const [from, to] = [sourcePath, targetPath].map((file) =>
    posixFromDisk(path.relative(courseDir, file)),
  );
  if (!insideCourse(from) || !insideCourse(to)) return source.content;
  if (path.posix.dirname(from) === path.posix.dirname(to)) {
    return source.content;
  }
  return relinkMarkdown(source.content, from, to, (at) => at).text;
}

/** The lines of a file before its body, which a line of the body comes after. */
const linesAbove = ({ raw, content }) =>
  raw.slice(0, raw.length - content.length).split('\n').length - 1;

/**
 * Refuse two pages that cannot be one: a page has one definition for a label,
 * `[r]: _files/p.png`, and one text for a footnote, and the first of two wins.
 * Merged all the same, every image of the second page behind `[r]` showed the
 * file of the first, and nothing said so.
 *
 * So does text in brackets in one page that the other has a definition for,
 * which would be a link in the merged page.
 *
 * The labels could be given new names instead. That rewrites what the author
 * typed in every place that uses one, also where only the parser of the website
 * can say whether it is a use, and a place missed is the same silent mistake
 * again. A refusal changes nothing, and names the lines to change.
 *
 * @param {object} target - As `readPage` gives it, with its `file` for a line.
 * @param {object} source - The same, and its `body` as it reads in the target.
 */
function refuseClashingLabels(target, source) {
  const at = (page, { line, raw }) =>
    `  ${page.file}:${linesAbove(page) + line}: ${visible(raw.split('\n')[0])}`;
  const typed = ({ raw }) =>
    visible(/^ {0,3}(\[(?:\\.|[^[\]\\])+\])/.exec(raw)[1]);
  const problems = [];

  const ours = linkDefinitions(target.content);
  const theirs = linkDefinitions(source.body);
  // As they are typed in the source, for the line that names one.
  const written = linkDefinitions(source.content);
  const firstOf = (definitions) =>
    new Map([...definitions].reverse().map((each) => [each.label, each]));
  const [mine, yours] = [firstOf(ours), firstOf(theirs)];
  for (const [label, theirOwn] of yours) {
    const own = mine.get(label);
    if (!own) continue;
    if (own.href === theirOwn.href && own.title === theirOwn.title) continue;
    const shown = written[theirs.indexOf(theirOwn)] ?? theirOwn;
    problems.push(
      `the two pages both define the label ${typed(own)}, each for another ` +
        'address, and a page uses the first definition of a label for every ' +
        'link and image under it:\n' +
        `${at(target, own)}\n${at(source, shown)}`,
    );
  }

  const notes = firstOf(footnoteDefinitions(target.content));
  for (const [label, theirOwn] of firstOf(
    footnoteDefinitions(source.content),
  )) {
    const own = notes.get(label);
    if (!own || own.raw === theirOwn.raw) continue;
    problems.push(
      `the two pages both define the footnote [${visible(label)}], and a page ` +
        'shows the first note of a label in every place that refers to it:\n' +
        `${at(target, own)}\n${at(source, theirOwn)}`,
    );
  }

  const newTo = (definitions, known) =>
    definitions.filter(({ label }) => !known.has(label));
  for (const [page, body, other, definitions] of [
    [target, target.content, source, newTo(theirs, mine)],
    [source, source.body, target, newTo(ours, yours)],
  ]) {
    for (const used of usedDefinitions(body, definitions)) {
      const shown =
        other === source ? (written[theirs.indexOf(used)] ?? used) : used;
      problems.push(
        `${typed(used)} is text in ${page.file}, which has no definition for ` +
          'it, and would be a link in the merged page, which has this one:\n' +
          at(other, shown),
      );
    }
  }

  if (problems.length === 0) return;
  throw new RefusalError(
    `[merge-items] Error: ${problems.join('\n')}\n` +
      'Give the label another name in one of the two files, where it is ' +
      'defined and in each place that uses it, then merge again. Nothing was ' +
      'changed.',
  );
}

/**
 * Core merge logic: append the source body under a heading naming the source,
 * delete the source, renumber.
 *
 * The heading is the seam. The source's own title used to travel along inside
 * its body as an H1 and marked where the merged-in material began; with the
 * title living in frontmatter and no H1 in a page body, that marker goes with
 * the deleted file and the two pages' prose runs together. So the merge writes
 * the source's title in as a level-2 heading: level 1 is the page heading,
 * which comes from the target's frontmatter, so a section inside the page is
 * `##`, the level the old H1 was shifted to in a whole-course export anyway.
 * The title comes from the source's frontmatter, or from its filename when it
 * carries none (`displayTitle`, the same fallback the scanner uses).
 *
 * Either body may be empty, since a scaffolded page is frontmatter and nothing
 * else. An empty section is dropped rather than padded out: an empty target
 * yields the heading first, and an empty source yields the heading with nothing
 * under it, which says the page was merged in and had no content, rather than
 * losing its name silently.
 *
 * Async because the merged file goes out through `writeMarkdown`, which formats
 * it first. Joining two bodies is exactly the moment stray blank lines and an
 * unwrapped paragraph appear, and leaving them would show up as an edit in the
 * author's next `npm run format`.
 *
 * The two need not share a folder: with `--source` and `--target`, and from
 * the Course Manager, any two pages can be merged. The gap is the source's, so
 * its folder is the one that is checked and renumbered, and the target's own is
 * left as it is. The addresses in the body of the source are written from
 * the folder of the target (`bodyFrom`), and from another module the binaries
 * that only the source shows come along to the `_files/` of the target's, as
 * they do with a page that `movetomodule-item` moves, by the same plan
 * (`planAssetCarry`): a wrapper's own binary is not among them, since a merge
 * leaves its `file_ref` behind.
 *
 * Two pages with one label for two addresses are refused before anything is
 * written (`refuseClashingLabels`).
 *
 * @param {string} targetPath - Absolute path to the target file (keeps frontmatter).
 * @param {string} sourcePath - Absolute path to the source file (appended under its title, then deleted).
 * @param {object} [options]
 * @param {string} [options.courseDir] - Injection point for tests.
 * @param {string} [options.file]      - Injection point for tests.
 */
async function _mergeFiles(targetPath, sourcePath, options = {}) {
  const { courseDir, file } = options;
  const course = courseDir ?? COURSE_DIR;
  const sourceDir = path.dirname(sourcePath);
  refuseClosingGap(sourceDir, getItems(sourceDir), path.basename(sourcePath));
  const target = readPage(targetPath, 'merge-items');
  const source = readPage(sourcePath, 'merge-items');
  const named = (at) => `course/${posixFromDisk(path.relative(course, at))}`;
  target.file = named(targetPath);
  source.file = named(sourcePath);
  source.body = bodyFrom(source, sourcePath, targetPath, course);
  refuseClashingLabels(target, source);
  // Before anything moves: the plan reads every path as it is now.
  const assets = planAssetCarry(sourcePath, path.dirname(targetPath), {
    courseDir: course,
  });
  assets.moves = assets.moves.filter(({ fileRef }) => !fileRef);
  assets.collisions = assets.collisions.filter(({ fileRef }) => !fileRef);

  const sourceTitle =
    source.data.title || displayTitle(path.basename(sourcePath, '.md'));

  // Target body, the source's title as a section heading, source body, with
  // one blank line between whichever of the three there are. The empty string
  // a nameless file would leave behind is dropped by the same filter, because
  // `##` on its own is a heading with nothing in it.
  const merged = [
    trimBlankLines(target.content),
    sourceTitle ? `## ${sourceTitle}` : '',
    trimBlankLines(source.body),
  ]
    .filter((section) => section !== '')
    .join('\n\n');

  // Write merged content back to target (keeps target's frontmatter)
  const result = replaceBody(target.raw, `\n${merged}\n`);
  await writeMarkdown(targetPath, result, undefined, target.raw);
  console.log(
    `[merge-items] Merged content into ${visible(path.basename(targetPath))}`,
  );

  // The source file goes; the row keyed by its path stays. A merge leaves the
  // Canvas page behind it untouched and live, and that row is the only record
  // that it is the author's to delete: without one the planner pairs the page
  // with no local file and no base, and writes it back into `course/` as a new
  // item — undoing the merge on the next sync — while `--prune-canvas`, whose
  // candidates are base rows, has nothing to offer. Kept, the page is reported
  // under `Orphaned on Canvas` and a prune can remove it.

  // Delete source file
  fs.unlinkSync(sourcePath);
  console.log(`[merge-items] Deleted ${visible(path.basename(sourcePath))}`);

  // Renumber remaining items. A merge closes the gap the source left, so it
  // can slide a sibling sharing that slug onto the source's own path — the
  // same collision `delete-item` has, settled the same way: the batch names
  // the deleted source, and the sync state's listener gives its row up before
  // it carries the renames.
  const renames = renumberSequential(sourceDir, getItems);
  const batches = [
    { fromDir: sourceDir, deleted: path.basename(sourcePath), renames },
  ];
  // The binaries last, as `movetomodule-item` has them: the relink below then
  // writes each address in the target for the place its file has now.
  const carried = moveAssets(assets, { courseDir: course });
  if (carried.batch) batches.push(carried.batch);
  // A link at the source has nothing left to point at: its content is now a
  // section of the target, and which heading a link should land on is the
  // author's call, so the linking files are named rather than rewritten
  // (`removed` and `mergedInto`). The target is named as it was before the
  // renumber, which can have moved it: a sibling of the source, or a page in
  // a subsection beside it.
  await applyRenames(batches, {
    tag: 'merge-items',
    removed: sourcePath,
    mergedInto: targetPath,
    courseDir,
    file,
  });
  if (renames.length > 0) {
    console.log('[merge-items] Renumbered remaining items:');
    for (const r of renames) {
      console.log(`  ${visible(r.from)} -> ${visible(r.to)}`);
    }
  }
  reportAssets(assets, carried, [], 'merge-items');
}

async function mergeItems(options) {
  const opts = options || {};

  // Non-interactive mode (VS Code): --source and --target provided; requires
  // --yes since there is no prompt to confirm, and a merge deletes the source.
  if (opts.source && opts.target) {
    if (!opts.yes) {
      console.error(
        '[merge-items] Error: --source and --target require --yes to confirm ' +
          'deleting the source.',
      );
      process.exit(1);
    }
    const sourcePath = resolveItemPath(opts.source, 'merge-items');
    const targetPath = resolveItemPath(opts.target, 'merge-items');

    if (sourcePath === targetPath) {
      console.error(
        '[merge-items] Error: Source and target must be different files.',
      );
      process.exit(1);
    }
    if (
      path.extname(sourcePath) !== '.md' ||
      path.extname(targetPath) !== '.md'
    ) {
      console.error(
        '[merge-items] Error: Both files must be markdown (.md) files.',
      );
      process.exit(1);
    }

    await _mergeFiles(targetPath, sourcePath);
    return;
  }

  // Interactive mode
  const rl = createRL({
    command: 'merge-items',
    flags: '--source, --target and --yes',
  });

  console.log('[merge-items] Merge two items in a module\n');

  const { modulePath } = await selectModule(rl);
  const targetDir = await selectTargetDir(rl, modulePath);
  const items = getItems(targetDir);

  if (items.length < 2) {
    rl.close();
    console.log('[merge-items] Need at least two items to merge.');
    return;
  }

  printItems(items);

  const targetStr = await prompt(
    rl,
    'Target item (keeps frontmatter, receives content) (number)',
  );
  const targetPrefix = parseInt(targetStr, 10);
  const targetItem = items.find((i) => i.prefix === targetPrefix);

  if (!targetItem) {
    rl.close();
    console.error(
      `[merge-items] Error: No item found with number ${targetStr}.`,
    );
    process.exit(1);
  }
  if (targetItem.isDirectory || path.extname(targetItem.name) !== '.md') {
    rl.close();
    console.error('[merge-items] Error: Target must be a markdown (.md) file.');
    process.exit(1);
  }

  const sourceStr = await prompt(
    rl,
    'Source item (appended under its title, then deleted) (number)',
  );
  const sourcePrefix = parseInt(sourceStr, 10);
  const sourceItem = items.find((i) => i.prefix === sourcePrefix);

  if (!sourceItem) {
    rl.close();
    console.error(
      `[merge-items] Error: No item found with number ${sourceStr}.`,
    );
    process.exit(1);
  }
  if (sourceItem.isDirectory || path.extname(sourceItem.name) !== '.md') {
    rl.close();
    console.error('[merge-items] Error: Source must be a markdown (.md) file.');
    process.exit(1);
  }
  if (sourcePrefix === targetPrefix) {
    rl.close();
    console.error(
      '[merge-items] Error: Source and target must be different items.',
    );
    process.exit(1);
  }

  const confirm = await prompt(
    rl,
    `Merge ${visible(sourceItem.name)} into ${visible(targetItem.name)}? (y/N)`,
    'N',
  );
  rl.close();

  if (confirm.toLowerCase() !== 'y') {
    console.log('[merge-items] Cancelled.');
    return;
  }

  const targetPath = path.join(targetDir, targetItem.name);
  const sourcePath = path.join(targetDir, sourceItem.name);

  await _mergeFiles(targetPath, sourcePath);
}

module.exports = mergeItems;
module.exports._mergeFiles = _mergeFiles;
