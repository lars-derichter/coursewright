const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const { filesCourse } = require('../helpers/files-course');
const { fakeResponse } = require('../helpers/canvas-mock');

/**
 * What a line says a conflict, a run that was cut off and a file that was
 * skipped leave behind, and what the next run does with it (the live checks of
 * 26 December).
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const CATEGORY = '01-a/_category_.json';
const ITEM = '01-a/01-item.md';
const PAGE = '01-a/02-page.md';
const OPEN_MODULE =
  '{ "label": "A", "position": 1, "customProps": { "published": true } }\n';
const markdown = (title, more = '') =>
  `---\ntitle: ${title}\n${more}published: true\n---\n\nText.\n`;
const wrapper = (name, title = 'Item') =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: _files/${name}\n` +
  'published: true\n---\n';

async function pushed(t, more = {}) {
  const course = filesCourse(t, {
    [CATEGORY]: OPEN_MODULE,
    [ITEM]: wrapper('old.docx'),
    [PAGE]: markdown('Page'),
    '01-a/_files/old.docx': 'old',
    '01-a/_files/new.docx': 'new',
    ...more,
  });
  await course.run('push');
  return course;
}
const rowOf = (course, at) => course.state().modules['01-a'].items[at];

/** Have a request get another answer than Canvas gives, until it is called. */
function answering(isIt, answer) {
  const live = global.fetch;
  global.fetch = (url, init = {}) =>
    isIt(init.method ?? 'GET', new URL(url).pathname)
      ? answer(() => live(url, init))
      : live(url, init);
  return () => {
    global.fetch = live;
  };
}
/** Canvas carried it out, and the connection dropped before the answer. */
const lost = async (carryOut) => {
  await carryOut();
  const err = new TypeError('fetch failed');
  err.cause = Object.assign(new Error('reset'), { code: 'ECONNRESET' });
  throw err;
};

/** The line about one path, under a heading that starts with these words. */
function lineOf(output, heading, at) {
  const lines = output.split('\n');
  const from = lines.findIndex((line) => line.startsWith(heading));
  const found = lines
    .slice(from + 1)
    .find((line) => line.startsWith(`  - ${at}`));
  return (from >= 0 && found) || `no such line in\n${output}`;
}

describe('the line of a conflict that the version here won', () => {
  const conflict = (output, at = ITEM) =>
    lineOf(output, 'Conflicts resolved', at);

  it('says what became of a file that was renamed in Canvas', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = await pushed(t);
      const { canvas_id: id } = rowOf(course, ITEM);
      course.canvas.file(id).name = 'renamed.docx';
      course.write(ITEM, wrapper('new.docx'));
      const dry = await course.run(command, { dryRun: true });
      assert.match(
        conflict(dry),
        /It would go to another file on Canvas, and the one it is on, "renamed\.docx" \(Canvas file \d+\), would be left as it is there\.$/,
      );
      assert.match(
        lineOf(dry, 'Would be left on Canvas (renamed there', '"renamed'),
        /which 01-a\/01-item\.md is on now; it was "old\.docx"$/,
      );
      const output = await course.run(command);
      assert.match(
        conflict(output),
        /It is on another file on Canvas now, and the one it was on, "renamed\.docx" \(Canvas file \d+\), was left as it is there\.$/,
      );
      assert.ok(course.canvas.file(id));
      mock.restoreAll();
    }
  });

  it('says that the file it was on was deleted', async (t) => {
    const course = await pushed(t);
    const { canvas_id: id, module_item_id: item } = rowOf(course, ITEM);
    course.canvas.retitleItem(item, 'Retitled');
    course.write(ITEM, wrapper('new.docx', 'Mine'));
    assert.match(
      conflict(await course.run('push', { dryRun: true })),
      /the one it is on, "old\.docx" \(Canvas file \d+\), would be deleted there\.$/,
    );
    assert.match(
      conflict(await course.run('push')),
      /the one it was on, "old\.docx" \(Canvas file \d+\), was deleted there\.$/,
    );
    assert.equal(course.canvas.file(id), undefined);
  });

  it('says that the change in Canvas was overwritten', async (t) => {
    const course = await pushed(t);
    course.canvas.editPage(rowOf(course, PAGE).page_url, { body: '<p>T</p>' });
    course.write(PAGE, markdown('Page').replace('Text', 'My text'));
    assert.match(
      conflict(await course.run('push', { dryRun: true }), PAGE),
      /What was changed in Canvas would be overwritten there\.$/,
    );
    assert.match(
      conflict(await course.run('push'), PAGE),
      /What was changed in Canvas was overwritten there\.$/,
    );
  });

  it('says what a module is called that was renamed on both sides', async (t) => {
    for (const [conflicts, name] of [
      ['local', 'Here'],
      ['canvas', 'There'],
    ]) {
      const course = await pushed(t);
      const id = course.state().modules['01-a'].canvas_module_id;
      await fetch(
        `https://canvas.example.com/api/v1/courses/4242/modules/${id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ module: { name: 'There' } }),
        },
      );
      course.write(CATEGORY, OPEN_MODULE.replace('"A"', '"Here"'));
      const options = { conflict: conflicts };
      const say = (words) =>
        new RegExp(`\\. It ${words} called "${name}" on both sides`);
      const dry = await course.run('sync', { ...options, dryRun: true });
      assert.match(conflict(dry, '01-a'), say('would be'));
      const output = await course.run('sync', options);
      assert.match(conflict(output, '01-a'), say('is'));
      mock.restoreAll();
    }
  });
});

describe('the line of an item whose request got no answer', () => {
  const NEXT =
    /^\[push\] What this run did is recorded, and the next run does the rest\.$/m;

  /** The push that adds one file, cut at the first POST to such a path. */
  async function cut(t, at, text, path) {
    const course = await pushed(t);
    course.write(at, text);
    let done = false;
    const restore = answering((method, asked) => {
      if (done || method !== 'POST' || !path.test(asked)) return false;
      done = true;
      return true;
    }, lost);
    const output = await course.run('push');
    restore();
    assert.ok(done);
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;
    assert.match(output, NEXT);
    return { course, line: lineOf(output, '[push] 1 error', at) };
  }

  for (const [type, path, menu] of [
    ['page', /\/pages$/, 'Pages'],
    ['assignment', /\/assignments$/, 'Assignments'],
    ['discussion', /\/discussion_topics$/, 'Discussions'],
  ]) {
    it(`says that the next run looks for the ${type}`, async (t) => {
      const text = markdown('New', `canvas_type: ${type}\n`);
      const { course, line } = await cut(t, '01-a/03-new.md', text, path);
      assert.match(
        line,
        new RegExp(
          `\\(ECONNRESET\\)\\. Canvas may have made the ${type} all the same\\. ` +
            `The next push or sync looks for it under ${menu} and takes it ` +
            'for this one, or makes another where it cannot tell which one it ' +
            'is, and says which of the two it did\\.$',
        ),
      );
      await course.run('push');
      assert.equal(course.canvas.count('POST', path), 0, 'it takes it up');
      assert.equal(process.exitCode, 0);
    });
  }

  for (const [what, at, text] of [
    ['a page', '01-a/03-new.md', markdown('New')],
    [
      'a link',
      '01-a/03-new.md',
      markdown(
        'New',
        'canvas_type: external_url\nexternal_url: https://example.com\n',
      ),
    ],
    ['a file item', '01-a/03-new.md', wrapper('new.docx', 'New')],
    ['a file item that goes to another file', ITEM, wrapper('new.docx')],
  ]) {
    it(`says that the next run finds the module item of ${what}`, async (t) => {
      const { course, line } = await cut(t, at, text, /\/items$/);
      assert.match(
        line,
        /\(ECONNRESET\)\. Canvas may have put it in the module all the same\. The next run finds it there then\.$/,
      );
      await course.run('push');
      assert.equal(course.canvas.count('POST', /\/items$/), 0, 'it finds it');
      assert.equal(process.exitCode, 0);
    });
  }

  it('says that the next run finds a module', async (t) => {
    const course = await pushed(t);
    course.write('02-b/01-new.md', markdown('New'));
    const restore = answering(
      (method, path) => method === 'POST' && path.endsWith('/modules'),
      lost,
    );
    const output = await course.run('push');
    restore();
    assert.match(
      lineOf(output, '[push] 2 errors', '02-b:'),
      /Canvas may have made the module all the same\. The next run finds it then\.$/,
    );
    await course.run('push');
    assert.equal(course.canvas.count('POST', /\/modules$/), 0);
  });

  it('says so of a server that failed, and not of a request it refused', async (t) => {
    for (const [status, may] of [
      [502, true],
      [403, false],
    ]) {
      const course = await pushed(t);
      course.write('01-a/03-new.md', markdown('New'));
      const restore = answering(
        (method, path) => method === 'POST' && path.endsWith('/pages'),
        () => fakeResponse({ message: 'no' }, { status }),
      );
      const output = await course.run('push');
      restore();
      assert.equal(output.includes('may have made the page'), may, output);
      assert.match(output, NEXT);
      mock.restoreAll();
    }
  });
});

it('names the old module item that a run could not remove', async (t) => {
  const course = await pushed(t);
  const { module_item_id: item, canvas_id: id } = rowOf(course, ITEM);
  course.write(ITEM, wrapper('new.docx'));
  const restore = answering(
    (method, path) => method === 'DELETE' && path.endsWith(`/items/${item}`),
    () => fakeResponse({ message: 'no' }, { status: 403 }),
  );
  const output = await course.run('push');
  restore();
  assert.doesNotMatch(output, /renamed/);
  const { canvas_id: now } = rowOf(course, ITEM);
  assert.match(
    lineOf(output, '[push] 1 error', ITEM),
    new RegExp(
      `it is in the module on its new file \\(Canvas file ${now}\\), but its ` +
        `old module item ${item}, on Canvas file ${id}, could not be removed .*The ` +
        'next `push` or `sync` removes that module item',
    ),
  );
  process.exitCode = 0;
  const next = await course.run('push');
  assert.match(
    next,
    /Canvas: 1 old module item removed\n {4}- 01-a\/01-item\.md$/m,
  );
});

describe('a publish state of Canvas that could not be written here', () => {
  /** A `_category_.json` that is read and not written: a link to another. */
  const linked = (t, course) => {
    const at = course.path(CATEGORY);
    const target = `${at}.linked`;
    fs.renameSync(at, target);
    try {
      fs.symlinkSync(target, at, 'file');
    } catch {
      t.skip('symlinks need Developer Mode on Windows');
      return false;
    }
    return true;
  };

  it('says where the key of a module goes', async (t) => {
    const course = await pushed(t);
    const { canvas_module_id: id } = course.state().modules['01-a'];
    if (!linked(t, course)) return;
    course.canvas.publishModule(id, false);
    const output = await course.run('pull');
    assert.match(
      lineOf(output, 'Skipped', '01-a (publish'),
      /Write `"published": false` under `customProps` in 01-a\/_category_\.json by hand, then run again\.$/,
    );
    assert.equal(course.read(CATEGORY), OPEN_MODULE);
  });

  it('says so for a page and for a file without a wrapper', async (t) => {
    const bare = '01-a/03-bare.docx';
    const course = await pushed(t, {
      [PAGE]: '---\n{ title: Page, published: true }\n---\n\nText.\n',
      [bare]: 'bare',
    });
    if (!linked(t, course)) return;
    for (const at of [PAGE, bare]) {
      course.canvas.publishItem(rowOf(course, at).module_item_id, false);
    }
    const output = await course.run('pull');
    assert.match(
      lineOf(output, 'Skipped', PAGE),
      /Write `published: false` in the frontmatter of 01-a\/02-page\.md by hand, then run again\.$/,
    );
    assert.match(
      lineOf(output, 'Skipped', bare),
      /Put "03-bare\.docx" in the list `unpublished_files` under `customProps` in 01-a\/_category_\.json by hand, then run again\.$/,
    );
  });
});
