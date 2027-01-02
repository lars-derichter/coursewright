const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');
const { placesApart } = require('../helpers/lock-lines');

/**
 * What a run says of the name and the folder that a file gets, on Canvas or here,
 * and that a dry run and a `status` say before it, with no request for it.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const category = (label, position) =>
  `${JSON.stringify({ label, position, customProps: { published: true } })}\n`;
const page = (title, body = 'Text.') =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;
const wrapper = (title, ref) =>
  `---\ntitle: ${title}\ncanvas_type: file\nfile_ref: ${ref}\n` +
  'published: true\n---\n';

const MODULES = {
  '01-start/_category_.json': category('Start', 1),
  '02-two/_category_.json': category('Two', 2),
  '01-start/01-basics.md': page('Basics'),
  '02-two/01-more.md': page('More'),
};

/** The section under a title, its lines and what is said below them. */
function section(text, title) {
  const lines = text.split('\n');
  const start = lines.indexOf(title);
  if (start < 0) return null;
  const end = lines.findIndex((line, i) => i > start && !line.startsWith(' '));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

const gets = (course) =>
  course.canvas
    .requests()
    .map(({ method, url }) => `${method} ${url}`)
    .filter((each) => each.startsWith('GET'));

/**
 * The dry run, the `status` and the run of a command: nothing is written before
 * the run, nothing is asked that the run does not ask, and they say the same.
 */
async function threeOf(course, command) {
  const dry = await course.run(command, { dryRun: true });
  assert.deepEqual(course.canvas.writes(), []);
  const asked = gets(course);
  const status = await course.run('status');
  assert.deepEqual(course.canvas.writes(), []);
  const out = await course.run(command);
  assert.equal(process.exitCode, 0, out);
  const answered = new Set(gets(course));
  assert.deepEqual(
    asked.filter((each) => !answered.has(each)),
    [],
  );
  assert.deepEqual(placesApart(dry, out), []);
  return { dry, status, out };
}

describe('a file that changed on both sides, under a new item from Canvas', () => {
  const DOCX = '01-start/_files/pw.docx';
  const ITEMS =
    'https://canvas.example.com/api/v1/courses/4242/modules/1000/items';

  /** Somebody uploads to Canvas under a name, and puts the file in the module. */
  async function theirs(course, bytes) {
    const body = new FormData();
    body.append('file', new Blob([bytes]), 'pw.docx');
    const sent = await fetch(
      'https://canvas.example.com/upload?folder=01-start%2F_files&name=pw.docx',
      { method: 'POST', body },
    );
    const { id } = await sent.json();
    const made = await fetch(ITEMS, {
      method: 'POST',
      body: JSON.stringify({
        module_item: { type: 'File', title: 'Theirs', content_id: id },
      }),
    });
    await fetch(`${ITEMS}/${(await made.json()).id}`, {
      method: 'PUT',
      body: JSON.stringify({ module_item: { published: true } }),
    });
    return id;
  }

  async function shown(t) {
    const course = filesCourse(t, {
      ...MODULES,
      '01-start/01-basics.md': page('Basics', '[It](_files/pw.docx)'),
      [DOCX]: 'before',
    });
    await course.run('push');
    return course;
  }

  it('is kept twice in a sync, and each new name is said before it', async (t) => {
    const course = await shown(t);
    const id = await theirs(course, 'of a colleague');
    course.write(DOCX, 'edited here');
    const { dry, status, out } = await threeOf(course, 'sync');

    const beside = `01-start/_files/pw-${id}.docx`;
    assert.equal(course.read(DOCX), 'edited here');
    assert.equal(course.read(beside), 'of a colleague');
    assert.deepEqual(
      course.canvas.fileList().filter((name) => name.endsWith('.docx')),
      [beside, DOCX],
    );
    assert.deepEqual(
      section(out, 'Kept here beside another file of that name'),
      [
        `  - ${beside}, for 01-start/02-theirs.md: "pw.docx" from Canvas ` +
          `(Canvas file ${id}), beside ${DOCX}`,
        '  The file here stayed as it is: a file that is new from Canvas is not ' +
          'written over another one of its name. Compare the two. To be rid of ' +
          'one, take out the page link or the file item that names it, and the ' +
          'file with it.',
      ],
    );
    assert.match(
      section(out, 'Given another name on Canvas')[0],
      new RegExp(
        `- ${beside}: went from the name pw\\.docx to pw-${id}\\.docx`,
      ),
    );
    for (const preview of [dry, status]) {
      assert.deepEqual(
        section(
          preview,
          'Would be kept here beside another file of that name',
        )[0],
        `  - ${beside}, for 01-start/02-theirs.md: would be "pw.docx" from ` +
          `Canvas (Canvas file ${id}), beside ${DOCX}`,
      );
      assert.match(
        section(preview, 'Would be given another name on Canvas')[0],
        new RegExp(
          `- ${beside}: would go from the name pw\\.docx to pw-${id}\\.docx`,
        ),
      );
      // It is not gone over: it has made place by then.
      assert.doesNotMatch(preview, /A file of that name is on Canvas already/);
    }
    await course.run('sync');
    assert.deepEqual(course.canvas.writes(), []);
  });

  it('is named by a pull and its dry run as well', async (t) => {
    const course = await shown(t);
    const id = await theirs(course, 'of a colleague');
    course.write(DOCX, 'edited here');
    const dry = await course.run('pull', { dryRun: true });
    assert.ok(!course.has(`01-start/_files/pw-${id}.docx`));
    const out = await course.run('pull');
    assert.deepEqual(placesApart(dry, out), []);
    assert.match(
      out,
      new RegExp(`pw-${id}\\.docx, for 01-start/02-theirs\\.md`),
    );
    assert.equal(course.read(DOCX), 'edited here');
  });

  for (const bytes of ['mine', 'from them']) {
    const what = bytes === 'mine' ? 'the same' : 'other';
    it(`hangs on the contents of a file that Canvas has no record of: ${what}`, async (t) => {
      const course = filesCourse(t, MODULES);
      await course.run('push');
      const id = await theirs(course, bytes);
      course.write(DOCX, 'mine');
      const { dry, out } = await threeOf(course, 'sync');
      assert.match(
        dry,
        new RegExp(
          `pw-${id}\\.docx, for .*, if that file has other contents than here`,
        ),
      );
      assert.equal(
        course.has(`01-start/_files/pw-${id}.docx`),
        bytes !== 'mine',
      );
      assert.equal(out.includes('Kept here beside'), bytes !== 'mine');
    });
  }
});

describe('a file that goes to a folder where its name is taken', () => {
  /** A page moves with its picture, and a new one takes the old place. */
  async function moved(t, { more = 0, place = '02-two/_files' } = {}) {
    const course = filesCourse(t, {
      ...MODULES,
      '01-start/13-map.md': page('Map', '![m](_files/map.png)'),
      '01-start/_files/map.png': 'map one',
    });
    await course.run('push');
    for (let n = 0; n < more; n += 1) {
      course.canvas.addFile({ folder: 'Old', name: `${n}.pdf`, bytes: 'x' });
    }
    course.canvas.addFile({ folder: place, name: 'map.png', bytes: 'theirs' });
    course.remove('01-start/13-map.md');
    course.write('02-two/05-map.md', page('Map', '![m](_files/map.png)'));
    course.write('02-two/_files/map.png', 'map one');
    course.write('01-start/_files/map.png', 'map two');
    course.write('01-start/14-new.md', page('New', '![m](_files/map.png)'));
    return course;
  }

  it('has the name that Canvas gives it in the preview', async (t) => {
    const course = await moved(t);
    const { dry, status, out } = await threeOf(course, 'sync');
    assert.match(out, /02-two\/_files there, as map-1\.png, because/);
    for (const preview of [dry, status]) {
      assert.match(
        section(preview, 'Would be moved to another folder on Canvas')[0],
        /^ {2}- 02-two\/_files\/map\.png: would go from 01-start\/_files to 02-two\/_files there, as map-1\.png, because/,
      );
      assert.doesNotMatch(preview, /number behind its name/);
    }
    assert.ok(course.canvas.fileList().includes('02-two/_files/map-1.png'));
  });

  it('may get a number where the preview has not read the folder', async (t) => {
    // The list of the course has so many pages that the run reads the one folder
    // that an upload goes to, and not the one this file goes to.
    const course = await moved(t, { more: 420 });
    const { dry, out } = await threeOf(course, 'sync');
    assert.match(out, /as map-1\.png/);
    assert.doesNotMatch(dry, /map-1\.png/);
    assert.match(
      section(dry, 'Would be moved to another folder on Canvas')[1],
      /Where a file of its name is in that folder already, it gets a number behind its name\./,
    );
  });

  it('keeps its name where nothing has it', async (t) => {
    const course = await moved(t, { place: 'Elsewhere' });
    const { dry, out } = await threeOf(course, 'sync');
    for (const text of [dry, out]) {
      assert.match(text, /to 02-two\/_files there, because/);
      assert.doesNotMatch(text, /number behind its name/);
    }
  });
});

describe('a file that goes where a page sent one of its name before', () => {
  // Seed 3339 of the lock fuzz. The page goes first and sends a.docx to a folder
  // it names by its path, and the item that comes from c.docx has that file go to
  // the same folder, which the run asks for then.
  const A = '01-start/_files/a.docx';
  const C = '02-two/_files/c.docx';
  const ITEM = '01-start/02-word.md';

  it('has the number in the preview that Canvas gives it', async (t) => {
    const course = filesCourse(t, {
      ...MODULES,
      [ITEM]: wrapper('Word', '../02-two/_files/c.docx'),
      '02-two/02-word.md': wrapper('Two', '_files/c.docx'),
      // The folder is there, so it has an id that the preview learns later.
      '02-two/01-more.md': page('More', '[b](../01-start/_files/b.docx)'),
      '01-start/_files/b.docx': 'b',
      [A]: 'a',
      [C]: 'c',
    });
    await course.run('push');
    course.write(
      '01-start/01-basics.md',
      page('Basics', '[a](_files/a.docx) [c](../02-two/_files/c.docx)'),
    );
    course.write(ITEM, wrapper('Word', '_files/a.docx'));
    const { dry, status, out } = await threeOf(course, 'push');
    const said = `as a-1.docx, because ${C} goes up`;
    assert.match(
      section(out, 'Moved to another folder on Canvas')[0],
      new RegExp(`- ${A}: went from 02-two/_files to .* there, ${said}`),
    );
    for (const preview of [dry, status]) {
      assert.match(
        section(preview, 'Would be moved to another folder on Canvas')[0],
        new RegExp(`- ${A}: would go from .* there, ${said}`),
      );
    }
  });
});

describe('a file that every item on it leaves, under the name of another', () => {
  // Seed 3679 of the lock fuzz. The first item sends own.docx to a folder that it
  // names by its path, and the last one to leave a.docx finds it there and has the
  // run delete what it leaves.
  const FIRST = '01-start/00-first.md';
  const NEXT = '02-two/02-next.md';

  it('is no file that stays on Canvas, in the preview either', async (t) => {
    for (const command of ['push', 'sync']) {
      const course = filesCourse(t, {
        ...MODULES,
        [FIRST]: wrapper('First', '_files/a.docx'),
        '01-start/02-word.md': wrapper('Word', '_files/a.docx'),
        [NEXT]: wrapper('Next', '../01-start/_files/a.docx'),
        // The folder is there, so it has an id that the preview learns later.
        '02-two/01-more.md': page('More', '[b](../01-start/_files/b.docx)'),
        '01-start/_files/a.docx': 'a',
        '01-start/_files/b.docx': 'b',
        '01-start/_files/own.docx': 'own',
      });
      await course.run('push');
      const row = course.state().modules['01-start'].items[FIRST];
      const old = row.canvas_id;
      course.write(
        FIRST,
        wrapper('First', '_files/own.docx').replace(': true', ': false'),
      );
      course.write(NEXT, wrapper('Next', '../01-start/_files/own.docx'));
      course.write('01-start/_files/a.docx', 'v2');
      const { dry, status, out } = await threeOf(course, command);
      assert.notEqual(String(course.canvas.file(old)?.id), String(old));
      for (const text of [dry, status, out]) {
        assert.doesNotMatch(text, /nother (folder|name) on Canvas/);
        assert.doesNotMatch(text, /eft on Canvas/);
      }
    }
  });
});

describe('a file that gets another name in the folder it is in', () => {
  const closed = (title, ref) =>
    wrapper(title, ref).replace('published: true', 'published: false');
  const FIRST = '01-start/02-first.md';
  const WORD = '01-start/03-word.md';
  const A = '01-start/_files/a.docx';
  const B = '01-start/_files/b.docx';
  const theirs = (name) => ({
    folder: '01-start/_files',
    name,
    bytes: 'theirs',
    published: false,
  });

  it('may get a number where the preview has not read the folder', async (t) => {
    const course = filesCourse(t, {
      ...MODULES,
      [FIRST]: closed('First', '_files/b.docx'),
      [WORD]: closed('Word', '_files/b.docx'),
      [A]: 'a',
      [B]: 'b',
    });
    await course.run('push');
    course.canvas.addFile(theirs('a.docx'));
    course.write(WORD, closed('Word', '_files/a.docx'));
    course.write(B, 'new b');
    const { dry, status, out } = await threeOf(course, 'sync');
    assert.match(
      section(out, 'Given another name on Canvas')[0],
      /a\.docx: went from the name b\.docx to a-1\.docx there/,
    );
    for (const preview of [dry, status]) {
      assert.match(
        section(preview, 'Would be given another name on Canvas').join('\n'),
        /a\.docx: would go from the name b\.docx to a\.docx there.*\n.*Where a file of that name is in that folder already, it gets a number behind its name\./,
      );
    }
  });

  it('goes up under that name in the preview as well, over no file of somebody', async (t) => {
    const course = filesCourse(t, {
      ...MODULES,
      [WORD]: closed('Word', '_files/a.docx'),
      [A]: 'a',
      [B]: 'b',
    });
    await course.run('push');
    const { id } = course.canvas.addFile(theirs('b.docx'));
    course.write(WORD, closed('Word', '_files/b.docx'));
    course.write(FIRST, wrapper('First', '_files/a.docx'));
    const { dry, status, out } = await threeOf(course, 'sync');
    assert.match(out, /went from the name a\.docx to b-1\.docx there/);
    assert.equal(course.canvas.file(id).bytes.toString(), 'theirs');
    for (const preview of [dry, status]) {
      assert.match(preview, /would go from the name a\.docx to b-1\.docx/);
      assert.doesNotMatch(preview, /A file of that name is on Canvas already/);
    }
  });

  it('keeps the name it got when the file that was in its way leaves after it', async (t) => {
    const C = '02-two/_files/c.docx';
    const course = filesCourse(t, {
      ...MODULES,
      [FIRST]: closed('First', '../02-two/_files/c.docx'),
      [WORD]: wrapper('Word', '_files/b.docx'),
      '02-two/02-own.md': closed('Own', '_files/c.docx'),
      '01-start/01-basics.md': page('Basics', `[C](../${C})`),
      [B]: 'b',
      [C]: 'c',
    });
    await course.run('push');
    course.write(FIRST, closed('First', '_files/b.docx'));
    course.write(WORD, wrapper('Word', '../02-two/_files/c.docx'));
    course.write(B, 'new b');
    await threeOf(course, 'push');
  });
});

describe('a file item that goes to a file of its name in another module', () => {
  const ITEM = '01-start/10-doc.md';
  const NEW = '02-two/_files/doc.docx';
  const AHEAD = 'Would be in another folder on Canvas than here';
  const SAID = 'In another folder on Canvas than here';

  async function pointed(t, more = {}) {
    const course = filesCourse(t, {
      ...MODULES,
      [NEW]: 'two',
      '01-start/_files/doc.docx': 'old',
      [ITEM]: wrapper('Doc', '_files/doc.docx'),
      ...more,
    });
    await course.run('push');
    const { canvas_id: id } = course.state().modules['01-start'].items[ITEM];
    course.write(ITEM, wrapper('Doc', '../02-two/_files/doc.docx'));
    return { course, id };
  }

  it('is said to stay in the folder of another file, where one is in it', async (t) => {
    const { course, id } = await pointed(t, {
      '01-start/01-basics.md': page('Basics', '[It](_files/own.pdf)'),
      '01-start/_files/own.pdf': 'own',
    });
    const { dry, status, out } = await threeOf(course, 'push');
    assert.match(section(out, SAID)[0], /: in 01-start\/_files, for /);
    for (const preview of [dry, status]) {
      assert.equal(
        section(preview, AHEAD)[0],
        `  - ${NEW} (Canvas file ${id}): would stay in the folder that ` +
          `01-start/_files/own.pdf is in, for ${ITEM}`,
      );
    }
  });

  it('is said to stay where it is, unless that is its own folder', async (t) => {
    const { course, id } = await pointed(t);
    const { dry, out } = await threeOf(course, 'push');
    assert.match(section(out, SAID)[0], /: in 01-start\/_files, for /);
    assert.equal(
      section(dry, AHEAD)[0],
      `  - ${NEW} (Canvas file ${id}): would stay in the folder it is in ` +
        `now, for ${ITEM}, unless that is 02-two/_files`,
    );
  });

  it('is not named when its file is with the others of that module', async (t) => {
    const { course } = await pointed(t, {
      [ITEM]: wrapper('Doc', '../02-two/_files/doc.docx'),
      '02-two/01-more.md': page('More', '[It](_files/own.pdf)'),
      '02-two/_files/own.pdf': 'own',
    });
    course.write(NEW, 'two and a half');
    const { dry, out } = await threeOf(course, 'push');
    for (const text of [dry, out]) assert.doesNotMatch(text, /another folder/);
  });
});
