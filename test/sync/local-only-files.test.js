const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A module was deleted on Canvas, and its folder here holds a file no sync has
 * ever read (S-59 of the engine review). A prune took the folder with the file
 * in it, and nothing said so.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title) => `---\ntitle: ${title}\npublished: true\n---\n\nx\n`;
const TREE = {
  '01-a/01-one.md': page('One'),
  '02-b/01-two.md': page('Two'),
  '02-b/02-sub/01-three.md': page('Three'),
  '02-b/02-sub/_files/plan.png': 'png',
  '02-b/_category_.json': '{ "label": "B" }\n',
};

/** A course in step whose second module was then deleted on Canvas. */
async function withoutModule(t, extra) {
  const course = filesCourse(t, { ...TREE, ...extra });
  await course.run('push');
  const { canvas_module_id: id } = course.state().modules['02-b'];
  course.canvas.dropModule(id);
  return course;
}

const HELD = {
  'in a folder nested too deep': [
    '02-b/02-sub/project/src/notes.md',
    '02-b/02-sub/project/',
  ],
  'a draft kept out of every output': [
    '02-b/_draft-notes.md',
    '02-b/_draft-notes.md',
  ],
  'in a folder of drafts in a subfolder': [
    '02-b/02-sub/_drafts/01-idea.md',
    '02-b/02-sub/_drafts/',
  ],
};

describe('a local prune of a module that holds a file no sync reads', () => {
  for (const [name, [file, shown]] of Object.entries(HELD)) {
    for (const command of ['pull', 'sync']) {
      it(`leaves the folder and says why: ${name}, ${command}`, async (t) => {
        const course = await withoutModule(t, { [file]: 'mine' });
        const output = await course.run(command, { pruneLocal: true });
        assert.equal(course.read(file), 'mine');
        assert.match(
          output,
          new RegExp(`Skipped\\n {2}- 02-b \\(holds-local-only\\): .*${shown}`),
        );
        assert.equal(process.exitCode, 1);
        assert.ok(course.state().modules['02-b'], 'and keeps its rows');
      });
    }
  }

  it('says nothing of it without the flag', async (t) => {
    const course = await withoutModule(t, { '02-b/_draft-notes.md': 'mine' });
    assert.doesNotMatch(await course.run('pull'), /Skipped/);
    assert.equal(process.exitCode, 0);
  });

  it('deletes the folder once the file is out of it', async (t) => {
    const course = await withoutModule(t, { '02-b/_draft-notes.md': 'mine' });
    await course.run('pull', { pruneLocal: true });
    course.remove('02-b/_draft-notes.md');
    process.exitCode = 0;
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/01-two.md'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });

  it('deletes a folder that holds the assets of its pages and what a system drops', async (t) => {
    const course = await withoutModule(t, {
      '02-b/.DS_Store': 'x',
      '02-b/02-sub/empty/.DS_Store': 'x',
      '02-b/02-sub/kept/.gitkeep': '',
      '02-b/_files/unused.png': 'x',
    });
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/_files/unused.png'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });
});

/**
 * One level down the delete is a subfolder's, after its text header and its
 * items went on Canvas. The executor looks into the folder before it deletes
 * it, and has to count there what the gather counts in a module.
 */
describe('a local prune of a subfolder that holds a file no sync reads', () => {
  /** A course in step whose subfolder then lost its header and its page. */
  async function withoutSubfolder(t, extra) {
    const course = filesCourse(t, { ...TREE, ...extra });
    await course.run('push');
    const { items } = course.state().modules['02-b'];
    for (const itemPath of ['02-b/02-sub', '02-b/02-sub/01-three.md']) {
      course.canvas.dropItem(items[itemPath].module_item_id);
    }
    return course;
  }

  // Each with what the line names: a folder no sync reads stands for all in it,
  // as it does where a whole module stays.
  const LEFT = {
    'a draft kept out of every output': '02-b/02-sub/_draft-notes.md',
    'a file whose name starts with a dot': '02-b/02-sub/.notes',
    'in a folder of drafts': '02-b/02-sub/_drafts/01-idea.md',
    'in a folder nested too deep': '02-b/02-sub/project/src/notes.md',
    'an asset in a folder nested too deep': '02-b/02-sub/project/_files/a.png',
  };
  for (const [name, file] of Object.entries(LEFT)) {
    it(`leaves the folder and names the file: ${name}`, async (t) => {
      const course = await withoutSubfolder(t, { [file]: 'mine' });
      const output = await course.run('pull', { pruneLocal: true });
      assert.equal(course.read(file), 'mine');
      assert.match(
        output,
        new RegExp(
          `02-b/02-sub \\(folder-not-empty\\): 02-b/02-sub/ holds ${file.split('/').slice(0, 3).join('/')}`,
        ),
      );
      assert.equal(process.exitCode, 1);
      assert.throws(() => course.read('02-b/02-sub/01-three.md'), /ENOENT/);
    });
  }

  it('deletes a subfolder that holds its assets and what a system drops', async (t) => {
    const course = await withoutSubfolder(t, {
      '02-b/02-sub/.DS_Store': 'x',
      '02-b/02-sub/_category_.json': '{ "label": "Sub" }\n',
      '02-b/02-sub/empty/.gitkeep': '',
    });
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/02-sub/_files/plan.png'), /ENOENT/);
    assert.throws(() => course.read('02-b/02-sub/.DS_Store'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });
});

/**
 * A page shows an image that is in another module's `_files/`. That module was
 * deleted on Canvas, and the prune took the image with the folder: the page
 * that stays showed nothing, and no later run said so.
 */
describe('a local prune of a module that holds a file a page elsewhere shows', () => {
  const SHARED = {
    '01-a/01-one.md': `---\ntitle: One\npublished: true\n---\n\n![x](../02-b/_files/x.png)\n`,
    '02-b/01-two.md': page('Two'),
    '02-b/_files/x.png': 'png',
  };
  async function withoutModule(t) {
    const course = filesCourse(t, SHARED);
    await course.run('push');
    course.canvas.dropModule(course.state().modules['02-b'].canvas_module_id);
    return course;
  }

  for (const command of ['pull', 'sync']) {
    it(`leaves the folder and names the page and the file, ${command}`, async (t) => {
      const course = await withoutModule(t);
      const output = await course.run(command, { pruneLocal: true });
      assert.equal(course.read('02-b/_files/x.png'), 'png');
      assert.equal(course.read('02-b/01-two.md'), page('Two'));
      assert.match(
        output,
        /Skipped\n {2}- 02-b \(shown-elsewhere\): .*02-b\/_files\/x\.png.*01-a\/01-one\.md/,
      );
      assert.equal(process.exitCode, 1);
    });
  }

  it('deletes the folder once the page shows the file from another place', async (t) => {
    const course = await withoutModule(t);
    await course.run('pull', { pruneLocal: true });
    course.write('01-a/_files/x.png', 'png');
    course.write(
      '01-a/01-one.md',
      SHARED['01-a/01-one.md'].replace('../02-b/', ''),
    );
    process.exitCode = 0;
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/_files/x.png'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });

  it('says nothing of it without the flag', async (t) => {
    const course = await withoutModule(t);
    assert.doesNotMatch(await course.run('pull'), /Skipped/);
    assert.equal(process.exitCode, 0);
  });
});

/**
 * The same one level down: the text header and the item of a subfolder went on
 * Canvas, and a page that stays shows an image in the subfolder's `_files/`
 * (S-65 of the engine review).
 */
describe('a local prune of a subfolder that holds a file a page outside shows', () => {
  const shows = (title, ref) =>
    `---\ntitle: ${title}\npublished: true\n---\n\n![x](${ref})\n`;
  const SUBFOLDER = {
    '01-a/01-one.md': page('One'),
    '02-b/01-two.md': page('Two'),
    '02-b/02-sub/01-three.md': shows('Three', '_files/x.png'),
    '02-b/02-sub/_files/x.png': 'png',
  };
  const OUTSIDE = {
    'in another module': {
      '01-a/01-one.md': shows('One', '../02-b/02-sub/_files/x.png'),
    },
    'in the module itself': {
      '02-b/01-two.md': shows('Two', '02-sub/_files/x.png'),
    },
  };

  async function withoutItems(t, extra, gone = []) {
    const course = filesCourse(t, { ...SUBFOLDER, ...extra });
    await course.run('push');
    const { items } = course.state().modules['02-b'];
    for (const itemPath of [
      '02-b/02-sub',
      '02-b/02-sub/01-three.md',
      ...gone,
    ]) {
      course.canvas.dropItem(items[itemPath].module_item_id);
    }
    return course;
  }

  for (const [name, extra] of Object.entries(OUTSIDE)) {
    const [[shownIn]] = Object.entries(extra);
    for (const command of ['pull', 'sync']) {
      it(`leaves the folder and names the page and the file: ${name}, ${command}`, async (t) => {
        const course = await withoutItems(t, extra);
        const output = await course.run(command, { pruneLocal: true });
        assert.equal(course.read('02-b/02-sub/_files/x.png'), 'png');
        assert.match(
          output,
          new RegExp(
            'Skipped\\n {2}- 02-b/02-sub \\(shown-elsewhere\\): ' +
              `.*02-b/02-sub/_files/x\\.png.*${shownIn}`,
          ),
        );
        assert.equal(process.exitCode, 1);
        assert.throws(() => course.read('02-b/02-sub/01-three.md'), /ENOENT/);
      });
    }
  }

  it('deletes the folder once the page no longer shows the file', async (t) => {
    const course = await withoutItems(t, OUTSIDE['in another module']);
    await course.run('pull', { pruneLocal: true });
    course.write('01-a/01-one.md', page('One'));
    process.exitCode = 0;
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/02-sub/_files/x.png'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });

  it('deletes a folder whose files only its own pages show', async (t) => {
    const course = await withoutItems(t);
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/02-sub/_files/x.png'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });

  it('deletes the folder along with the page of the module that shows the file', async (t) => {
    const course = await withoutItems(t, OUTSIDE['in the module itself'], [
      '02-b/01-two.md',
    ]);
    await course.run('pull', { pruneLocal: true });
    assert.throws(() => course.read('02-b/01-two.md'), /ENOENT/);
    assert.throws(() => course.read('02-b/02-sub/_files/x.png'), /ENOENT/);
    assert.equal(process.exitCode, 0);
  });

  it('says nothing of it without the flag', async (t) => {
    const course = await withoutItems(t, OUTSIDE['in another module']);
    assert.doesNotMatch(await course.run('pull'), /Skipped/);
    assert.equal(process.exitCode, 0);
  });
});
