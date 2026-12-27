const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { plan } = require('../../lib/sync/plan');

/**
 * What a prune takes along that something else in the course still uses. The
 * file of a wrapper in another module went with the folder it was in, and a
 * changed file was then on neither side when its upload had failed in the same
 * run (`r2c` of the session on Windows of 26 December 2026).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body = 'x') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\npublished: true\n---\n`;

/**
 * A course in step, of which Canvas then lost what `gone` says: a module by its
 * folder, or items by their paths.
 */
async function without(t, tree, gone) {
  const course = filesCourse(t, tree);
  await course.run('push');
  const { modules } = course.state();
  for (const name of [gone].flat()) {
    if (modules[name]) course.canvas.dropModule(modules[name].canvas_module_id);
    else {
      const { items } = modules[name.split('/')[0]];
      course.canvas.dropItem(items[name].module_item_id);
    }
  }
  return course;
}

/** Have the bytes of every upload lost on the way, for one run. */
async function withoutUploads(run) {
  const live = global.fetch;
  global.fetch = async (url, init = {}) => {
    if (init.method === 'POST' && new URL(url).pathname === '/upload') {
      throw new TypeError('fetch failed');
    }
    return live(url, init);
  };
  try {
    return await run();
  } finally {
    global.fetch = live;
  }
}

describe('a local prune of a folder with the file of a wrapper elsewhere', () => {
  const MODULE = {
    '01-start/01-doc.md': wrapper('Doc', '../02-old/_files/doc.pdf'),
    '02-old/01-page.md': page('Old page'),
    '02-old/_files/doc.pdf': 'pdf',
  };
  const NAMED =
    /Skipped\n {2}- 02-old \(shown-elsewhere\): .*02-old\/_files\/doc\.pdf.*01-start\/01-doc\.md.*file_ref/;

  for (const command of ['pull', 'sync']) {
    it(`leaves a module folder and names the wrapper, ${command}`, async (t) => {
      const course = await without(t, MODULE, '02-old');
      const output = await course.run(command, { pruneLocal: true });
      assert.equal(course.read('02-old/_files/doc.pdf'), 'pdf');
      assert.match(output, NAMED);
      assert.equal(process.exitCode, 1);
      assert.doesNotMatch(await course.run('status'), /Could not read/);
    });
  }

  it('keeps bytes that this run could not send', async (t) => {
    const course = await without(t, MODULE, '02-old');
    course.write('02-old/_files/doc.pdf', 'new pdf');
    await withoutUploads(() => course.run('sync', { pruneLocal: true }));
    assert.equal(course.read('02-old/_files/doc.pdf'), 'new pdf');

    // And the next one sends them.
    await course.run('sync', { pruneLocal: true });
    const { canvas_id: id } =
      course.state().modules['01-start'].items['01-start/01-doc.md'];
    assert.equal(course.canvas.file(id).bytes.toString(), 'new pdf');
  });

  it('deletes it once the wrapper names a file in another place', async (t) => {
    const course = await without(t, MODULE, '02-old');
    await course.run('pull', { pruneLocal: true });
    course.write('01-start/_files/doc.pdf', 'pdf');
    course.write('01-start/01-doc.md', wrapper('Doc', '_files/doc.pdf'));
    process.exitCode = 0;
    await course.run('sync', { pruneLocal: true });
    assert.equal(course.has('02-old'), false);
    assert.equal(process.exitCode, 0);
  });

  const SUBFOLDER = {
    '01-start/01-doc.md': wrapper('Doc', '02-part/_files/doc.pdf'),
    '01-start/02-part/01-page.md': page('Part page'),
    '01-start/02-part/_files/doc.pdf': 'pdf',
  };
  const PART = ['01-start/02-part', '01-start/02-part/01-page.md'];

  it('leaves a subfolder for a wrapper outside it', async (t) => {
    const course = await without(t, SUBFOLDER, PART);
    const output = await course.run('sync', { pruneLocal: true });
    assert.equal(course.read('01-start/02-part/_files/doc.pdf'), 'pdf');
    assert.equal(course.has('01-start/02-part/01-page.md'), false);
    assert.match(
      output,
      /01-start\/02-part \(shown-elsewhere\): .*01-start\/01-doc\.md/,
    );
    assert.equal(process.exitCode, 1);
  });

  it('deletes a subfolder along with the wrapper that names its file', async (t) => {
    const course = await without(t, SUBFOLDER, [...PART, '01-start/01-doc.md']);
    await course.run('sync', { pruneLocal: true });
    assert.deepEqual(course.has('01-start/02-part'), false);
    assert.equal(process.exitCode, 0);
  });
});

/** Such a file is the item itself, and no folder goes for it to go with. */
describe('a local prune of a file without a wrapper that something else uses', () => {
  const USERS = {
    'the wrapper of another item': wrapper('Doc', '../02-old/02-doc.pdf'),
    'a page that links to it': page('Doc', '[doc](../02-old/02-doc.pdf)'),
  };
  for (const [name, text] of Object.entries(USERS)) {
    it(`leaves it for ${name}`, async (t) => {
      const course = await without(
        t,
        {
          '01-start/01-doc.md': text,
          '02-old/01-page.md': page('Old page'),
          '02-old/02-doc.pdf': 'pdf',
        },
        '02-old/02-doc.pdf',
      );
      const output = await course.run('sync', { pruneLocal: true });
      assert.equal(course.read('02-old/02-doc.pdf'), 'pdf');
      assert.match(
        output,
        /02-old\/02-doc\.pdf \(shown-elsewhere\): 01-start\/01-doc\.md /,
      );
      assert.equal(process.exitCode, 1);
    });
  }

  it('deletes it along with the page of its module that links to it', async (t) => {
    const course = await without(
      t,
      {
        '01-start/01-doc.pdf': 'pdf',
        '01-start/02-page.md': page('Page', '[doc](01-doc.pdf)'),
        '01-start/03-stays.md': page('Stays'),
      },
      ['01-start/01-doc.pdf', '01-start/02-page.md'],
    );
    await course.run('sync', { pruneLocal: true });
    assert.deepEqual(course.entries('01-start'), ['03-stays.md']);
    assert.equal(process.exitCode, 0);
  });
});

it('knows a folder that a page spells another way than the disk does', () => {
  const folder = '02-cafe\u0301';
  const itemPath = `${folder}/01-two.md`;
  const item = { title: 'x', canvasType: 'page', position: 1, localHash: 'x' };
  const { actions, skipped } = plan({
    base: {
      modules: {
        [folder]: {
          canvas_module_id: 2,
          name: 'Café',
          position: 2,
          item_order: [itemPath],
          items: {
            [itemPath]: {
              canvas_type: 'page',
              canvas_id: 20,
              module_item_id: 200,
              local_hash: 'x',
            },
          },
        },
      },
    },
    local: {
      modules: [
        {
          folder: '01-a',
          name: 'A',
          position: 1,
          items: [
            {
              ...item,
              itemPath: '01-a/01-one.md',
              embeds: ['02-Caf\u00e9/_files/x.png'],
            },
          ],
        },
        { folder, name: 'Café', position: 2, items: [{ ...item, itemPath }] },
      ],
    },
    canvas: { modules: [] },
    policy: { write: { canvas: false, local: true }, pruneLocal: true },
  });
  assert.deepEqual(actions, []);
  assert.deepEqual(
    skipped.map(({ reason, moduleFolder }) => [reason, moduleFolder]),
    [['shown-elsewhere', folder]],
  );
});
