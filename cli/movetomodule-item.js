const fs = require('fs');
const path = require('path');
const {
  prompt,
  pad,
  createRL,
  getExistingModules,
  printModules,
  COURSE_DIR,
  courseFolders,
  resolveOneModule,
} = require('./module-utils');
const {
  getItems,
  getSubsections,
  printItems,
  selectModule,
  selectTargetDir,
  resolveItemPath,
} = require('./item-utils');
const {
  inSequence,
  refuseKeptNames,
  refuseMakingRoom,
  renumberSequential,
  renumberUp,
  updateCategoryPosition,
} = require('./renumber');
const { applyRenames } = require('./course-changes');
const log = require('./logger');
const { nameIn } = require('../lib/paths/unicode-form');
const { reportResult } = require('./result');
const {
  fileRefsRewritten,
  moveAssets,
  planAssetCarry,
} = require('../lib/convert/carry-assets');
const { visible } = require('../lib/visible-text');

/**
 * Where a path is now, after a batch of sibling renames inside `dir` — the
 * path itself when it is one of the renamed entries, or rebased when it sits
 * under one. A path the renames never touched comes back unchanged.
 */
function followRenames(p, dir, renames) {
  for (const { from, to } of renames) {
    const before = path.join(dir, from);
    if (p === before) return path.join(dir, to);
    if (p.startsWith(before + path.sep)) {
      return path.join(dir, to) + p.slice(before.length);
    }
  }
  return p;
}

/**
 * What the source folder holds once the entry is in its new place, in order:
 * without it, or with it at its new position when it stays in that folder.
 */
function leftAfterMove(sourceDir, entryName, destDir, position) {
  const items = getItems(sourceDir);
  const others = items.filter(({ name }) => name !== entryName);
  if (sourceDir !== destDir) return others;
  const at = others.filter(({ prefix }) => prefix < position).length;
  return others.toSpliced(at, 0, { name: entryName });
}

/**
 * Core move: shift destination items to make room, move the file, renumber
 * the source directory to close the gap.
 *
 * Async because carrying the renames ends in the relinker, which formats every
 * page it rewrites.
 */
async function moveEntry(sourceDir, entryName, destDir, position) {
  // Where the entry started, for the result line: both names below are
  // re-derived as the renumbering goes.
  const originalPath = path.join(sourceDir, entryName);
  // Which of the entry's binaries go with it, decided before anything moves:
  // the plan reads every path as it is now. Only a move into another module
  // carries any, and nothing above that module's `_files/` is renamed by the
  // shift or the renumber below, so the plan's paths stay good throughout.
  const assets = planAssetCarry(path.join(sourceDir, entryName), destDir, {
    courseDir: COURSE_DIR,
  });
  const destItems = getItems(destDir);
  const landing = entryName.replace(/^\d+/, pad(position));
  refuseMakingRoom(destDir, destItems, position, landing);
  refuseKeptNames(
    sourceDir,
    getItems(sourceDir),
    inSequence(leftAfterMove(sourceDir, entryName, destDir, position)),
  );

  // Make room at destination
  const destRenames = destItems.some((i) => i.prefix >= position)
    ? renumberUp(destDir, destItems, position)
    : [];

  // A same-module move can put the source inside destDir, where the shift
  // above just renamed it: the subsection holding the entry, or the entry
  // itself when source and destination are one directory. Re-derive the
  // source path so the rename below never works from a name the shift has
  // already taken off the disk.
  const entryPath = followRenames(
    path.join(sourceDir, entryName),
    destDir,
    destRenames,
  );
  sourceDir = path.dirname(entryPath);
  entryName = path.basename(entryPath);

  const newName = entryName.replace(/^\d+/, pad(position));
  const destPath = path.join(destDir, newName);

  // The shift is already on disk, so every exit from here on — the refusal
  // below included — must carry what landed into the sync state, or the next
  // push reads each shifted entry as a delete plus a create.
  const batches = [{ fromDir: destDir, renames: destRenames }];

  if (fs.existsSync(destPath)) {
    await applyRenames(batches);
    console.error(
      `[movetomodule] Error: ${visible(newName)} already exists in the destination.`,
    );
    process.exit(1);
  }

  let sourceRenames;
  try {
    fs.renameSync(entryPath, destPath);
    // Batches stay in the order the renames happened, so the row lands in the
    // destination module rather than in the slot the shift above has vacated.
    batches.push({
      fromDir: sourceDir,
      toDir: destDir,
      renames: [{ from: entryName, to: newName }],
    });

    // A moved subsection keeps its own _category_.json; align its position to
    // the new prefix (renumberUp/renumberSequential only fix the other entries).
    if (fs.statSync(destPath).isDirectory()) {
      updateCategoryPosition(destDir, newName, position);
    }

    // Renumber source to close gap
    sourceRenames = renumberSequential(sourceDir, getItems);
    batches.push({ fromDir: sourceDir, renames: sourceRenames });
  } catch (err) {
    await applyRenames(batches);
    throw err;
  }

  // The binaries last, once the entry is safely in its new place, so a failed
  // move never leaves them in a module the item never reached. Their batch is
  // the last of the four; the module `_files/` folders are outside every
  // renumber above, so the composition is the same in any order.
  const carried = moveAssets(assets, { courseDir: COURSE_DIR });
  if (carried.batch) batches.push(carried.batch);
  const rewritten = fileRefsRewritten(assets.wrappers, batches, COURSE_DIR);

  await applyRenames(batches);

  // Closing the source gap can in turn rename destDir itself — a move into a
  // subsection of the same module — so the reported path is re-derived the
  // same way the source path was above.
  const finalPath = followRenames(destPath, sourceDir, sourceRenames);
  reportResult({ moved: { from: originalPath, to: finalPath } });
  console.log(
    `[movetomodule] Moved ${visible(entryName)} -> ${visible(path.relative(process.cwd(), finalPath))}`,
  );
  if (sourceRenames.length > 0) {
    console.log('[movetomodule] Renumbered source:');
    for (const r of sourceRenames) {
      console.log(`  ${visible(r.from)} -> ${visible(r.to)}`);
    }
  }
  reportAssets(assets, carried, rewritten);
}

/**
 * Say which binaries went along, which stayed and why, and what the next push
 * does for a moved wrapper that names its binary from another place now. With
 * the `tag` of the command that moved them: `merge-items` takes along what a
 * page from another module shows, and says it in these words.
 */
function reportAssets(assets, carried, rewritten, tag = 'movetomodule') {
  const { sourceModule, destModule } = assets;
  const failed = new Set(carried.failed.map((f) => f.asset));
  for (const { asset } of assets.moves) {
    if (failed.has(asset)) continue;
    const dir = path.posix.dirname(asset);
    console.log(
      `[${tag}] Moved ${visible(asset)} along to ${visible(destModule)}/${visible(dir)}/`,
    );
  }
  for (const { asset, error } of carried.failed) {
    log.warn(
      `[${tag}] Could not move ${visible(sourceModule)}/${visible(asset)} along ` +
        `(${visible(error.message)}); it stays where it is and the links to it are ` +
        'repointed.',
    );
  }
  for (const { asset } of assets.collisions) {
    log.warn(
      `[${tag}] ${visible(destModule)}/${visible(asset)} already exists, so ` +
        `${visible(sourceModule)}/${visible(asset)} stays where it is and the links to it are ` +
        'repointed.',
    );
  }
  // No warning: the item keeps the Canvas file it has. The push sends nothing
  // where it knows that Canvas has these bytes: from a page or another file item
  // on the same binary, or from the file itself where the item is unpublished.
  // For a published item alone on its binary they go up once more over that same
  // file, in the folder it is in, and Canvas keeps the id of a file for the same
  // bytes under the same name. Which it is takes the sync state and Canvas.
  for (const { wrapper, from, to } of rewritten) {
    console.log(
      `[${tag}] ${visible(wrapper)}: file_ref changes from ${visible(from)} to ${visible(to)}, ` +
        'which is the same file here. An item that is on Canvas keeps the ' +
        'file it has there, so the links to it keep working. The next push ' +
        'moves the item, and may send the file once more, which changes ' +
        'nothing there while the contents are the same.',
    );
  }
}

async function moveToModule(options = {}) {
  // Non-interactive mode (VS Code): --path and --to-module provided
  if (options.path && options.toModule) {
    const itemPath = resolveItemPath(options.path, 'movetomodule');
    let destDir;
    try {
      destDir = path.join(
        COURSE_DIR,
        resolveOneModule(options.toModule, courseFolders()),
      );
    } catch (err) {
      // The resolver's words, with the one this command has always used for
      // a destination nothing answers to.
      const message = err.message.replace(
        /^Module not found/,
        'Destination module not found',
      );
      console.error(`[movetomodule] Error: ${message}`);
      process.exit(1);
    }
    if (options.toSubsection) {
      // By name among the subsections there are, and never as a path: an item
      // in `_files/`, two folders deep or in another module is out of the
      // course or out of the module it was sent to. A shell completes a folder
      // name with a slash, so one at the end is let through.
      const subsections = getSubsections(destDir);
      const wanted = nameIn(
        new Set(subsections),
        options.toSubsection.replace(/[\\/]+$/, ''),
      );
      if (wanted === undefined) {
        const there =
          subsections.length > 0
            ? `has ${visible(subsections.join(', '))}.`
            : 'has none; leave out --to-subsection to move it to the root.';
        console.error(
          '[movetomodule] Error: Destination subsection not found: ' +
            `${visible(options.toSubsection)}. ${visible(path.basename(destDir))} ${there}`,
        );
        process.exit(1);
      }
      destDir = path.join(destDir, wanted);
      // A folder in a subsection is one level deeper than a module takes: the
      // scan would skip it, and everything in it would read as deleted. The
      // Course Manager keeps to the same rule by never offering the choice.
      if (fs.statSync(itemPath).isDirectory()) {
        console.error(
          `[movetomodule] Error: ${visible(path.basename(itemPath))} is a subsection, ` +
            'and a subsection cannot be nested inside another subsection. To ' +
            'move it to the root of the module, leave out --to-subsection.',
        );
        process.exit(1);
      }
    }
    const destItems = getItems(destDir);
    const defaultPos =
      destItems.length > 0 ? destItems[destItems.length - 1].prefix + 1 : 1;
    const position = options.position
      ? parseInt(options.position, 10)
      : defaultPos;
    if (isNaN(position) || position < 1 || position > 99) {
      console.error(
        '[movetomodule] Error: Position must be a number between 1 and 99.',
      );
      process.exit(1);
    }
    await moveEntry(
      path.dirname(itemPath),
      path.basename(itemPath),
      destDir,
      position,
    );
    return;
  }

  const rl = createRL({
    command: 'movetomodule-item',
    flags: '--path and --to-module',
  });

  console.log('[movetomodule] Move an item to a different module\n');

  // Source selection
  console.log('--- Source ---');
  const source = await selectModule(rl);
  const sourceDir = await selectTargetDir(rl, source.modulePath);
  const sourceItems = getItems(sourceDir);

  if (sourceItems.length === 0) {
    rl.close();
    console.log('[movetomodule] No items to move.');
    return;
  }

  printItems(sourceItems);

  const itemStr = await prompt(rl, 'Item to move (number)');
  const itemPrefix = parseInt(itemStr, 10);
  const item = sourceItems.find((i) => i.prefix === itemPrefix);

  if (!item) {
    rl.close();
    console.error(
      `[movetomodule] Error: No item found with number ${itemStr}.`,
    );
    process.exit(1);
  }

  // Destination selection
  console.log('\n--- Destination ---');
  const modules = getExistingModules();
  printModules(modules);

  const destModuleStr = await prompt(rl, 'Destination module (number)');
  const destModulePrefix = parseInt(destModuleStr, 10);
  const destMod = modules.find((m) => m.prefix === destModulePrefix);

  if (!destMod) {
    rl.close();
    console.error(
      `[movetomodule] Error: No module found with number ${destModuleStr}.`,
    );
    process.exit(1);
  }

  const destModulePath = path.join(COURSE_DIR, destMod.folderName);
  // A subsection only fits in the module root, so there is nothing to ask.
  const destDir = item.isDirectory
    ? destModulePath
    : await selectTargetDir(rl, destModulePath);
  const destItems = getItems(destDir);

  const defaultPos =
    destItems.length > 0 ? destItems[destItems.length - 1].prefix + 1 : 1;
  let position;
  while (true) {
    const posStr = await prompt(rl, 'Position in destination', pad(defaultPos));
    position = parseInt(posStr, 10);
    if (!isNaN(position) && position >= 1 && position <= 99) break;
    console.log(
      '  Position must be a number between 1 and 99. Please try again.',
    );
  }
  rl.close();

  await moveEntry(sourceDir, item.name, destDir, position);
}

module.exports = moveToModule;
module.exports._moveEntry = moveEntry;
module.exports._reportAssets = reportAssets;
