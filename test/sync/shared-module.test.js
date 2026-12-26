const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page: item } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A module folder called `shared` (S-61 of the engine review). `course/_files/`
 * goes up under the Canvas folder `shared`, which is also where the files of
 * such a module go, and Canvas keeps one file per folder and name.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (ref) => `---\ntitle: Welcome\n---\n\n![logo](${ref})\n`;
const TREE = {
  '01-intro/01-welcome.md': page('../_files/logo.png'),
  '_files/logo.png': 'of the course',
};

describe('a module folder named shared', () => {
  for (const name of ['push', 'sync']) {
    it(`stops a ${name} before anything goes to Canvas`, async (t) => {
      const course = filesCourse(t, {
        ...TREE,
        'shared/logo.png': 'of the module',
      });
      await assert.rejects(course.run(name), {
        name: 'RefusalError',
        message: /course\/shared\/.*Nothing was sent to Canvas/s,
      });
      assert.deepEqual(course.canvas.requests(), []);
      assert.deepEqual(course.canvas.fileList(), ['icons/note.svg']);
    });
  }

  it('stops a push for another module, which can send a shared file', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      'shared/logo.png': 'of the module',
    });
    await assert.rejects(course.run('push', { module: ['01-intro'] }), {
      name: 'RefusalError',
    });
  });

  for (const name of ['pull', 'status']) {
    it(`is a warning in a ${name}, which sends nothing`, async (t) => {
      const course = filesCourse(
        t,
        { ...TREE, 'shared/logo.png': 'of the module' },
        { modules: [{ id: 5, name: 'Intro', items: [] }] },
      );
      const output = await course.run(name);
      assert.match(output, /course\/shared\/.*01-shared/s);
    });
  }

  it('meets nothing once it has a number', async (t) => {
    const course = filesCourse(t, {
      ...TREE,
      '02-shared/logo.png': 'of the module',
    });
    await course.run('push');
    assert.deepEqual(course.canvas.fileList(), [
      '02-shared/logo.png',
      'icons/note.svg',
      'shared/logo.png',
    ]);
  });
});

describe('a command that names a module Shared', () => {
  it('gives it a number, so its files stay apart', (t) => {
    const project = cliProject(t, {
      'course/01-intro/01-welcome.md': item('Welcome'),
    });
    const made = project.run('new-module', '--name', 'Shared');
    assert.equal(made.status, 0, made.output);
    assert.match(made.output, /Created 02-shared\//);

    const args = ['--module', '01-intro', '--name', 'Shared'];
    const renamed = project.run('rename-module', ...args);
    assert.equal(renamed.status, 0, renamed.output);
    assert.match(renamed.output, /01-intro -> 01-shared/);
  });
});

describe('a Canvas module named Shared', () => {
  it('is pulled into a folder with a number', async (t) => {
    const course = filesCourse(
      t,
      {},
      { modules: [{ id: 5, name: 'Shared', items: [] }] },
    );
    await course.run('pull');
    assert.deepEqual(course.folders(), ['01-shared']);
  });
});
