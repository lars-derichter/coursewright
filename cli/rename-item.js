const fs = require('fs');
const path = require('path');
const {
  prompt,
  pad,
  refusePathAsName,
  refuseTakenName,
  slugOrRefuse,
  createRL,
  setCategory,
} = require('./module-utils');
const {
  getItems,
  printItems,
  selectModule,
  selectTargetDir,
  resolveItemPath,
} = require('./item-utils');
const { applyRenames } = require('./course-changes');
const { reportResult } = require('./result');
const { writeMarkdown } = require('../lib/convert/format-markdown');
const {
  parseFrontmatter,
  serializeFrontmatter,
} = require('../lib/convert/frontmatter');

/**
 * Core rename: renames a file or subsection folder inside targetDir,
 * updating the frontmatter title (.md) or _category_.json label (folder).
 * Returns the new entry name.
 *
 * Async because rewriting the title re-serialises the whole file through
 * `writeMarkdown`, which formats it first — otherwise renaming an item is
 * enough on its own to leave the file in a shape `npm run format` disagrees
 * with.
 */
async function renameEntry(targetDir, entryName, newName) {
  refusePathAsName(newName, 'rename-item');
  const newSlug = slugOrRefuse(newName, 'rename-item');
  const oldPath = path.join(targetDir, entryName);
  const isDirectory = fs.statSync(oldPath).isDirectory();
  const prefixMatch = entryName.match(/^(\d+)/);
  const prefix = prefixMatch ? parseInt(prefixMatch[1], 10) : 0;

  if (isDirectory) {
    // Subsection: rename folder and update _category_.json
    const newFolderName = `${pad(prefix)}-${newSlug}`;
    const newPath = path.join(targetDir, newFolderName);
    refuseTakenName(targetDir, entryName, newFolderName, 'rename-item');

    if (newFolderName !== entryName) {
      fs.renameSync(oldPath, newPath);
    }

    setCategory(newPath, (category) => ({
      label: newName,
      position: category.position ?? prefix,
    }));

    return newFolderName;
  }

  // File: rename and update frontmatter title if markdown
  const ext = path.extname(entryName);
  const newFileName = `${pad(prefix)}-${newSlug}${ext}`;
  const newPath = path.join(targetDir, newFileName);
  refuseTakenName(targetDir, entryName, newFileName, 'rename-item');

  if (ext === '.md') {
    // Update frontmatter title
    const raw = fs.readFileSync(oldPath, 'utf8');
    const parsed = parseFrontmatter(raw, oldPath);
    const updated = serializeFrontmatter(
      { ...parsed.data, title: newName },
      parsed.content,
    );
    await writeMarkdown(oldPath, updated, undefined, raw);
  }

  if (newFileName !== entryName) {
    fs.renameSync(oldPath, newPath);
  }

  return newFileName;
}

async function renameItem(options = {}) {
  // Non-interactive mode (VS Code): --path and --name provided
  if (options.path && options.name) {
    const itemPath = resolveItemPath(options.path, 'rename-item');
    const targetDir = path.dirname(itemPath);
    const oldEntryName = path.basename(itemPath);
    const newEntryName = await renameEntry(
      targetDir,
      oldEntryName,
      options.name,
    );
    await applyRenames([
      {
        fromDir: targetDir,
        renames: [{ from: oldEntryName, to: newEntryName }],
      },
    ]);
    console.log(
      `[rename-item] Renamed ${path.basename(itemPath)} -> ${newEntryName}`,
    );
    reportResult({
      renamed: { from: itemPath, to: path.join(targetDir, newEntryName) },
    });
    return;
  }

  const rl = createRL({ command: 'rename-item', flags: '--path and --name' });

  console.log('[rename-item] Rename an item\n');

  const { modulePath } = await selectModule(rl);
  const targetDir = await selectTargetDir(rl, modulePath);
  const items = getItems(targetDir);

  if (items.length === 0) {
    rl.close();
    console.log('[rename-item] No items found.');
    return;
  }

  printItems(items);

  const sourceStr = await prompt(rl, 'Item to rename (number)');
  const sourcePrefix = parseInt(sourceStr, 10);
  const item = items.find((i) => i.prefix === sourcePrefix);

  if (!item) {
    rl.close();
    console.error(
      `[rename-item] Error: No item found with number ${sourceStr}.`,
    );
    process.exit(1);
  }

  const newName = await prompt(rl, 'New name');
  rl.close();

  if (!newName) {
    console.error('[rename-item] Error: Name is required.');
    process.exit(1);
  }

  const newEntryName = await renameEntry(targetDir, item.name, newName);
  await applyRenames([
    { fromDir: targetDir, renames: [{ from: item.name, to: newEntryName }] },
  ]);
  console.log(`[rename-item] Renamed ${item.name} -> ${newEntryName}`);
  reportResult({
    renamed: {
      from: path.join(targetDir, item.name),
      to: path.join(targetDir, newEntryName),
    },
  });
}

module.exports = renameItem;
module.exports._renameEntry = renameEntry;
