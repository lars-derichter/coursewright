const fs = require('fs');
const path = require('path');
const {
  COURSE_DIR,
  prompt,
  getExistingModules,
  resolveOneModule,
  pad,
  refusePathAsName,
  refuseTakenName,
  slugOrRefuse,
  createRL,
  printModules,
  setCategory,
} = require('./module-utils');
const { applyRenames } = require('./course-changes');
const { visible } = require('../lib/visible-text');

async function renameModule(options = {}) {
  let sourceModule;
  let newName;

  if (options.module && options.name) {
    // Non-interactive mode (VS Code)
    const modules = getExistingModules();
    try {
      const folder = resolveOneModule(
        options.module,
        modules.map((m) => m.folderName),
      );
      sourceModule = modules.find((m) => m.folderName === folder);
    } catch (err) {
      console.error(`[rename-module] Error: ${err.message}`);
      process.exit(1);
    }
    newName = options.name;
  } else {
    const rl = createRL({
      command: 'rename-module',
      flags: '--module and --name',
    });

    console.log('[rename-module] Rename a course module\n');

    const modules = getExistingModules();

    if (modules.length === 0) {
      rl.close();
      console.log('[rename-module] No modules found.');
      return;
    }

    printModules(modules);

    const sourceStr = await prompt(rl, 'Module to rename (number)');
    const sourcePrefix = parseInt(sourceStr, 10);
    sourceModule = modules.find((m) => m.prefix === sourcePrefix);

    if (!sourceModule) {
      rl.close();
      console.error(
        `[rename-module] Error: No module found with number ${sourceStr}.`,
      );
      process.exit(1);
    }

    newName = await prompt(rl, 'New name');
    rl.close();

    if (!newName) {
      console.error('[rename-module] Error: Name is required.');
      process.exit(1);
    }
  }

  refusePathAsName(newName, 'rename-module');
  const newSlug = slugOrRefuse(newName, 'rename-module');
  const newFolderName = `${pad(sourceModule.prefix)}-${newSlug}`;
  const oldFolder = path.join(COURSE_DIR, sourceModule.folderName);
  const newFolder = path.join(COURSE_DIR, newFolderName);
  refuseTakenName(
    COURSE_DIR,
    sourceModule.folderName,
    newFolderName,
    'rename-module',
  );

  // Rename folder
  if (newFolderName !== sourceModule.folderName) {
    fs.renameSync(oldFolder, newFolder);
  }

  // Update _category_.json
  setCategory(newFolder, {
    label: newName,
    ...(fs.existsSync(path.join(newFolder, '_category_.json'))
      ? {}
      : { position: sourceModule.prefix }),
  });

  await applyRenames([
    {
      fromDir: COURSE_DIR,
      renames: [{ from: sourceModule.folderName, to: newFolderName }],
    },
  ]);

  console.log(
    `[rename-module] Renamed ${visible(sourceModule.folderName)} -> ${visible(newFolderName)}`,
  );
}

module.exports = renameModule;
