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

  /** A wrapper that is no item is the author's too, and names its file. */
  const NO_ITEM = {
    'under an internal name': ['01-start/_doc.md', '../02-old/_files/doc.pdf'],
    'in a folder nested too deep': [
      '01-start/02-part/project/doc.md',
      '../../../02-old/_files/doc.pdf',
    ],
  };
  for (const [name, [file, ref]] of Object.entries(NO_ITEM)) {
    it(`leaves a module folder for a wrapper ${name}`, async (t) => {
      const course = await without(
        t,
        {
          '01-start/01-one.md': page('One'),
          '02-old/01-page.md': page('Old page'),
          '02-old/_files/doc.pdf': 'pdf',
          [file]: wrapper('Doc', ref),
        },
        '02-old',
      );
      const output = await course.run('sync', { pruneLocal: true });
      assert.equal(course.read('02-old/_files/doc.pdf'), 'pdf');
      assert.ok(
        output.includes(
          `02-old (shown-elsewhere): 02-old holds 02-old/_files/doc.pdf, which ${file} names in \`file_ref\``,
        ),
        output,
      );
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

/**
 * The ways to show a file that nothing counted: a push uploads for none of them,
 * and a page showed nothing in the place of the file once a prune had taken it.
 */
describe('a prune of a file that something else in the course shows', () => {
  const shows = (ref) => page('Shows', `![plan](${ref})`);
  const BY_REFERENCE = (ref) =>
    page('One', `![plan][p] and [the plan][p]\n\n[p]: ${ref} "Plan"`);
  /** Who shows it, and the text with its own path to `02-b/_files/x.png`. */
  const SEEN = {
    'an image that takes its address from a definition': [
      '01-a/01-one.md',
      BY_REFERENCE('../02-b/_files/x.png'),
    ],
    'an .mdx page': ['01-a/02-tabs.mdx', shows('../02-b/_files/x.png')],
    'an .mdx page that imports it': [
      '01-a/02-tabs.mdx',
      `import x from '../02-b/_files/x.png';\n\n<img src={x} />\n`,
    ],
    'the home page': ['index.md', shows('02-b/_files/x.png')],
    'a page that names it through the website': [
      '01-a/01-one.md',
      shows('@site/course/02-b/_files/x.png'),
    ],
    'a video on a page': [
      '01-a/01-one.md',
      page('One', '<video src="../02-b/_files/x.png"></video>'),
    ],
    'the still of a video': [
      '01-a/01-one.md',
      page(
        'One',
        '<video poster="../02-b/_files/x.png" src="https://example.com/a.mp4"></video>',
      ),
    ],
    'a version of a picture': [
      '01-a/01-one.md',
      page(
        'One',
        '<picture><source srcset="https://example.com/a.png, ../02-b/_files/x.png 2x">' +
          '<img src="https://example.com/a.png" alt=""></picture>',
      ),
    ],
    'an object': [
      '01-a/01-one.md',
      page('One', '<object data="../02-b/_files/x.png"></object>'),
    ],
    'an embed': [
      '01-a/01-one.md',
      page('One', '<embed src="../02-b/_files/x.png">'),
    ],
  };
  const UNSEEN = {
    'a page in a folder nested too deep': [
      '01-a/02-sub/project/notes.md',
      shows('../../../02-b/_files/x.png'),
    ],
    'a file whose name starts with `_`': [
      '01-a/_draft.md',
      shows('../02-b/_files/x.png'),
    ],
    'a draft whose frontmatter cannot be read': [
      '01-a/_draft.md',
      '---\ntitle: [unfinished\n---\n\n![plan](../02-b/_files/x.png)\n',
    ],
  };

  for (const [name, [file, text]] of Object.entries({ ...SEEN, ...UNSEEN })) {
    it(`leaves the folder it is in on a local prune: ${name}`, async (t) => {
      const course = await without(
        t,
        {
          '01-a/01-one.md': page('One'),
          '01-a/02-sub/01-sub.md': page('Sub'),
          '02-b/01-two.md': page('Two', '![x](_files/x.png)'),
          '02-b/_files/x.png': 'png',
          [file]: text,
        },
        '02-b',
      );
      const output = await course.run('sync', { pruneLocal: true });
      assert.equal(course.read('02-b/_files/x.png'), 'png');
      assert.ok(
        output.includes(
          `02-b (shown-elsewhere): 02-b holds 02-b/_files/x.png, which ${file} shows`,
        ),
        output,
      );
      assert.equal(process.exitCode, 1);
    });
  }

  /** The file is on Canvas for a page that no longer shows it. */
  async function noLongerShown(t, [file, text]) {
    const course = filesCourse(t, {
      '01-a/01-one.md': page('One'),
      '01-a/02-sub/01-sub.md': page('Sub'),
      '02-b/01-two.md': page('Two', '![x](_files/x.png)'),
      '02-b/_files/x.png': 'png',
      [file]: text,
    });
    await course.run('push');
    const { canvas_file_id: id } = course.state().files['02-b/_files/x.png'];
    course.write('02-b/01-two.md', page('Two'));
    return { course, id };
  }

  for (const [name, by] of Object.entries(SEEN)) {
    it(`leaves it on Canvas: ${name}`, async (t) => {
      const { course, id } = await noLongerShown(t, by);
      for (const options of [{}, { pruneCanvas: true }]) {
        const output = await course.run('push', options);
        assert.doesNotMatch(output, /Orphaned|pruned|embedded file/, output);
        assert.ok(course.canvas.file(id));
      }
      assert.ok(course.state().files['02-b/_files/x.png']);
    });
  }

  for (const [name, by] of Object.entries(UNSEEN)) {
    it(`deletes it from Canvas, where nobody sees it, and says so: ${name}`, async (t) => {
      const { course, id } = await noLongerShown(t, by);
      const why =
        `, which only ${by[0]} shows, and neither Canvas nor the website has ` +
        'that page';
      const output = await course.run('push', { pruneCanvas: true });
      assert.ok(output.includes(`02-b/_files/x.png ("x.png")${why}`), output);
      assert.equal(course.canvas.file(id), undefined);
      assert.equal(course.read('02-b/_files/x.png'), 'png');
    });
  }

  it('reads no markdown file under `_files/`, which is a download', async (t) => {
    const { course, id } = await noLongerShown(t, [
      '01-a/_files/readme.md',
      shows('../../02-b/_files/x.png'),
    ]);
    const output = await course.run('push', { pruneCanvas: true });
    assert.doesNotMatch(output, /readme/);
    assert.equal(course.canvas.file(id), undefined);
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

describe('a local prune of more than one thing that uses the files of the other', () => {
  /** Two modules that go, and one that stays, with files that use each other. */
  const FIRST = {
    '01-start/01-doc.md': wrapper('Doc', '../02-old/_files/doc.pdf'),
    '01-start/_files/plan.pdf': 'plan',
  };
  const SECOND = {
    '02-old/01-page.md': page('Old page', '[p](../01-start/_files/plan.pdf)'),
    '02-old/_files/doc.pdf': 'pdf',
  };
  const STAYS = { '03-stay/01-page.md': page('Stay') };
  const GONE = ['01-start', '02-old'];

  const CASES = {
    'each other': { ...FIRST, ...SECOND, ...STAYS },
    'the later one': {
      ...FIRST,
      '02-old/01-page.md': page('Old page'),
      '02-old/_files/doc.pdf': 'pdf',
      ...STAYS,
    },
    'the earlier one': { ...SECOND, ...FIRST, ...STAYS },
  };
  delete CASES['the earlier one']['01-start/01-doc.md'];
  CASES['the earlier one']['01-start/01-page.md'] = page('Start');

  for (const [name, tree] of Object.entries(CASES)) {
    for (const command of ['pull', 'sync']) {
      it(`deletes two modules in one run that use a file of ${name}, ${command}`, async (t) => {
        const course = await without(t, tree, GONE);
        const output = await course.run(command, { pruneLocal: true });
        assert.deepEqual(course.folders(), ['03-stay'], output);
        assert.doesNotMatch(output, /Skipped/);
        assert.equal(process.exitCode, 0);
        assert.doesNotMatch(await course.run('status'), /Orphaned locally/);
      });
    }
  }

  it('leaves both when a page that stays shows a file of one', async (t) => {
    const course = await without(
      t,
      {
        ...FIRST,
        ...SECOND,
        '03-stay/01-page.md': page('Stay', '[p](../01-start/_files/plan.pdf)'),
      },
      GONE,
    );
    const output = await course.run('sync', { pruneLocal: true });
    assert.deepEqual(course.folders(), ['01-start', '02-old', '03-stay']);
    // The first for that page, and the second for the first, which stays.
    assert.match(
      output,
      /- 01-start \(shown-elsewhere\): .*plan\.pdf, which 03-stay\/01-page\.md shows/,
    );
    assert.match(
      output,
      /- 02-old \(shown-elsewhere\): .*doc\.pdf, which 01-start\/01-doc\.md names/,
    );
  });

  it('leaves a module for one that stays for work git has no copy of', async (t) => {
    const course = await without(t, CASES['the later one'], GONE);
    const output = await course.run('sync', {
      pruneLocal: true,
      gitDirty: {
        available: true,
        paths: new Set(['01-start', '01-start/01-doc.md']),
        files: new Set(['01-start/01-doc.md']),
        reason: null,
      },
    });
    assert.deepEqual(course.folders(), ['01-start', '02-old', '03-stay']);
    assert.match(output, /- 01-start \(git-dirty\)/);
    assert.match(
      output,
      /- 02-old \(shown-elsewhere\): .*01-start\/01-doc\.md/,
    );
  });

  it('deletes a file that only a page of a module that goes shows', async (t) => {
    const course = await without(
      t,
      {
        '01-start/01-plan.pdf': 'plan',
        '01-start/02-page.md': page('Start'),
        '02-old/01-page.md': page('Old page', '[p](../01-start/01-plan.pdf)'),
      },
      ['01-start/01-plan.pdf', '02-old'],
    );
    const output = await course.run('sync', { pruneLocal: true });
    assert.deepEqual(course.folders(), ['01-start'], output);
    assert.ok(!course.has('01-start/01-plan.pdf'));
    assert.equal(process.exitCode, 0, output);
  });

  it('deletes a module whose file only a page shows that goes by itself', async (t) => {
    const course = await without(
      t,
      {
        '01-start/01-page.md': page('Start', '[d](../02-old/_files/doc.pdf)'),
        '01-start/02-page.md': page('Other'),
        '02-old/01-page.md': page('Old page'),
        '02-old/_files/doc.pdf': 'pdf',
      },
      ['01-start/01-page.md', '02-old'],
    );
    const output = await course.run('sync', { pruneLocal: true });
    assert.deepEqual(course.folders(), ['01-start'], output);
    assert.equal(process.exitCode, 0, output);
  });
});
