const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const manifest = require('../../vscode/package.json');
const {
  cliEntryPoint,
  courseWorkspaceRoot,
  isCourseProject,
} = require('../../vscode/helpers');
const { tempDir } = require('../helpers/temp-dir');

/**
 * What wakes the extension before anything is clicked. Until it is awake
 * `coursewright.canvasInUse` is unset, and the palette hides the Canvas
 * commands of a course that uses Canvas. The extension-host smoke test shows
 * the host doing it; this holds the events to what the extension takes for a
 * course.
 */

const files = manifest.activationEvents.map((event) => {
  const [kind, file] = event.split(':');
  assert.equal(kind, 'workspaceContains', event);
  return file;
});

/** Whether VS Code wakes the extension in a window with this folder open. */
const wakes = (folder) =>
  files.some((file) => fs.existsSync(path.join(folder, file)));

function folderWith(names) {
  const folder = tempDir('cw-ext-activation-');
  for (const name of names) {
    fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    fs.writeFileSync(path.join(folder, name), '{}');
  }
  return folder;
}

describe('VS Code extension: what wakes it', () => {
  it('asks for a file by its path, never with a search of the folder', () => {
    // A pattern with a wildcard has VS Code search every folder anyone opens.
    for (const file of files) assert.match(file, /^[\w./-]+$/);
  });

  it('is a folder that holds a course, in each layout of one', () => {
    for (const names of [
      ['course.config.yml', 'package.json'],
      ['course.config.yml', 'cli/index.js', 'update-from-upstream.sh'],
      // A 1.x course without its config file, which the extension serves still.
      ['cli/index.js', 'update-from-upstream.sh', 'package.json'],
    ]) {
      const folder = folderWith(names);
      assert.ok(wakes(folder), names.join(', '));
      assert.ok(
        isCourseProject(folder) || cliEntryPoint(folder),
        'the extension takes it for a course',
      );
      const other = folderWith(['package.json']);
      assert.equal(courseWorkspaceRoot([other, folder]), folder);
    }
  });

  it('is no other folder, one with a CLI of its own or around a course included', () => {
    for (const names of [
      [],
      ['package.json', 'cli/index.js'],
      ['my-course/course.config.yml', 'my-course/course/index.md'],
      ['course/index.md'],
    ]) {
      assert.ok(!wakes(folderWith(names)), names.join(', '));
    }
  });

  it('knows a 1.x course by a file every release of the template had', () => {
    const shipped = JSON.stringify(
      require('../../lib/migrate/legacy-1.10.0.json'),
    );
    for (const file of files) assert.ok(shipped.includes(`"${file}"`), file);
  });
});
