const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A run can die once Canvas has carried out the write of a page and before the
 * sync state says so. Canvas then holds what is here, and only the row does not
 * know.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-start/01-page.md';
const OTHER = '02-more/01-other.md';
const category = (label, position) =>
  `{ "label": "${label}", "position": ${position}, "customProps": { "published": true } }\n`;
const page = (title, text) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${text}\n`;
const tree = () => ({
  '01-start/_category_.json': category('Start', 1),
  // Written in a way a pull would write otherwise.
  [PAGE]: page('Page', '* one\n* two ![x](_files/x.png)'),
  '01-start/_files/x.png': 'old',
  '02-more/_category_.json': category('More', 2),
  [OTHER]: page('Other', 'Text'),
});

const rowOf = (course, itemPath = PAGE) =>
  course.state().modules[itemPath.split('/')[0]].items[itemPath];
const shaped = (calls) =>
  calls.map(({ method, url }) => {
    const { pathname } = new URL(url);
    return `${method} ${pathname.replace('/api/v1/courses/4242', '').replace('/api/v1', '')}`;
  });
const written = (course) => shaped(course.canvas.writes());

describe('A page that a run sent before it died', () => {
  for (const name of ['push', 'sync', 'pull']) {
    it(`is not touched by the next ${name}, on either side`, async (t) => {
      const course = filesCourse(t, tree());
      await course.run('push');
      const text = page('Page', '* one\n* three ![x](_files/x.png)');
      course.write(PAGE, text);
      assert.match(await course.die('push', 1), /^PUT .*\/pages\//);

      const output = await course.run(name);

      assert.deepEqual(written(course), []);
      assert.equal(course.read(PAGE), text);
      assert.doesNotMatch(output, /[Cc]onflict|Left alone/);
      const seen = await course.run('status');
      assert.match(seen, /Nothing to do/);
      assert.equal(process.exitCode, 0);
    });
  }

  // Canvas gives the address in a `<source srcset>` a `verifier` and keeps no
  // `srcset` of an `<img>` (`p8-g2-probe-api`).
  const PICTURE = (ref) =>
    `<picture><source srcset="${ref}" /><img src="_files/x.png" srcset="_files/x.png 2x" alt="" /></picture>`;
  for (const name of ['push', 'sync', 'pull']) {
    it(`is not touched by the next ${name} with a \`srcset\` in it either`, async (t) => {
      const course = filesCourse(t, tree());
      course.write(PAGE, page('Page', `One\n\n${PICTURE('_files/x.png')}`));
      await course.run('push');
      assert.match(await course.run('status'), /Nothing to do/);
      course.write(PAGE, page('Page', `Two\n\n${PICTURE('_files/x.png')}`));
      assert.match(await course.die('push', 1), /^PUT .*\/pages\//);

      const output = await course.run(name);

      assert.equal(process.exitCode, 0, output);
      assert.deepEqual(written(course), []);
      assert.doesNotMatch(output, /[Cc]onflict|Skipped/);
    });
  }

  it('is still another page once somebody changed a `srcset` in Canvas', async (t) => {
    const course = filesCourse(t, tree());
    course.write(PAGE, page('Page', `One\n\n${PICTURE('_files/x.png')}`));
    await course.run('push');
    course.write(PAGE, page('Page', `Two\n\n${PICTURE('_files/x.png')}`));
    await course.die('push', 1);
    const { body } = course.canvas.page('page');
    const theirs = body.replace(
      /(<source srcset=")[^"]*/,
      '$1https://example.org/theirs.png',
    );
    assert.notEqual(theirs, body);
    course.canvas.editPage('page', { body: theirs });

    const output = await course.run('push');

    assert.match(output, /Conflicts resolved/);
  });

  it('costs no request beyond the reads of the run', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write(PAGE, page('Page', 'New ![x](_files/x.png)'));
    await course.die('push', 1);

    await course.run('push');

    assert.deepEqual(shaped(course.canvas.requests()), [
      'GET /modules',
      'GET /modules/1000/items',
      'GET /pages',
      'GET /pages/page',
      'GET /modules/1001/items',
    ]);
  });

  it('still gets a later change to its image', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write('01-start/_files/x.png', 'new');
    // The request for the file, its bytes and the page.
    assert.match(await course.die('push', 3), /^PUT .*\/pages\//);

    await course.run('push');
    assert.deepEqual(written(course), []);
    course.write('01-start/_files/x.png', 'newer');
    await course.run('push');

    assert.deepEqual(course.shown('page'), ['newer']);
  });

  it('is known when it moved to a folder with an image of that name', async (t) => {
    const course = filesCourse(t, {
      ...tree(),
      '02-more/_files/x.png': 'other',
      [OTHER]: page('Other', '![x](_files/x.png)'),
    });
    await course.run('push');
    course.move(PAGE, '02-more/02-page.md');
    // It goes to its new module once its body names the file of that folder.
    let at = 1;
    let died;
    const before = course.state();
    const row = structuredClone(before.modules['01-start'].items[PAGE]);
    do {
      died = await course.die('push', at);
      at += 1;
    } while (died && !/\/pages\//.test(died) && at < 5);
    assert.match(died, /\/pages\//);

    await course.run('push');

    assert.deepEqual(course.shown('page'), ['other']);
    assert.notEqual(
      rowOf(course, '02-more/02-page.md').canvas_hash,
      row.canvas_hash,
    );
    course.write('02-more/_files/x.png', 'another');
    await course.run('push');
    assert.deepEqual(course.shown('page'), ['another']);
  });

  it('is known by a title that reached the item as well', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write(PAGE, page('Renamed', 'New'));
    await course.die('push', 1);
    assert.match(await course.die('push', 2), /^PUT .*\/items\//);

    await course.run('push');

    assert.deepEqual(written(course), []);
    assert.equal(rowOf(course).title, 'Renamed');
  });

  it('gets its title on the item when the run died before that', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write(PAGE, page('Renamed', 'New'));
    await course.die('push', 1);

    await course.run('push');

    assert.equal(course.canvas.items(1000)[0].title, 'Renamed');
    assert.equal(rowOf(course).title, 'Renamed');
  });

  it('is known by what Canvas makes of the addresses in it', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write(
      PAGE,
      page('Page', '[o](../02-more/01-other.md) ![x](_files/x.png)'),
    );
    await course.die('push', 1);
    const { body } = course.canvas.page('page');
    const id = /files\/(\d+)/.exec(body)[1];
    // As in the recording `p7b-g9b-push`: the addresses with their host, the
    // file with a verifier, and what they lead to beside them.
    const host = 'https://canvas.example.com';
    course.canvas.editPage('page', {
      body:
        `<p><a href="${host}/courses/4242/pages/other" ` +
        `data-api-endpoint="${host}/api/v1/courses/4242/pages/other" ` +
        'data-api-returntype="Page">o</a> ' +
        `<img src="${host}/courses/4242/files/${id}/preview?verifier=abc" ` +
        'alt="x" loading="lazy" ' +
        `data-api-endpoint="${host}/api/v1/courses/4242/files/${id}" ` +
        'data-api-returntype="File"></p>\n',
    });

    await course.run('push');

    assert.deepEqual(written(course), []);
  });

  it('keeps the name somebody gave its item in Canvas', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    const { id } = course.canvas.items(1000)[0];
    await fetch(
      `https://canvas.example.com/api/v1/courses/4242/modules/1000/items/${id}`,
      {
        method: 'PUT',
        body: JSON.stringify({ module_item: { title: 'Renamed there' } }),
      },
    );

    const output = await course.run('push');

    assert.deepEqual(written(course), []);
    assert.match(output, /Left alone/);
    assert.equal(course.canvas.items(1000)[0].title, 'Renamed there');
  });

  it('is left alone once somebody changed it in Canvas after that', async (t) => {
    const course = filesCourse(t, tree());
    await course.run('push');
    course.write('01-start/_files/x.png', 'new');
    await course.die('push', 3);
    const { body } = course.canvas.page('page');
    course.canvas.editPage('page', { body: `${body}<p>More</p>` });

    const output = await course.run('push');

    assert.deepEqual(written(course), []);
    assert.match(output, /Left alone/);
    assert.match(course.canvas.page('page').body, /More/);
  });
});

/**
 * The markdown of a body leaves out what markdown cannot say: the colour of a
 * `<span>`, the class of a `<div>`, the `target` of a link. A change of only
 * that is a change of the page all the same, and Canvas does not have it.
 */
describe('A change here that the markdown of the page does not show', () => {
  const coloured = (colour, text = 'word') =>
    page('Page', `A <span style="color: ${colour};">${text}</span> here.`);
  const start = () => ({
    '01-start/_category_.json': category('Start', 1),
    [PAGE]: coloured('red'),
  });

  for (const name of ['push', 'sync']) {
    it(`reaches a page somebody saved in the editor of Canvas, in a ${name}`, async (t) => {
      const course = filesCourse(t, start());
      await course.run('push');
      // The same page in other HTML, as the editor of Canvas leaves it.
      const { body } = course.canvas.page('page');
      course.canvas.editPage('page', { body: `${body.trim()}\n\n` });
      course.write(PAGE, coloured('blue'));

      await course.run(name);

      assert.match(course.canvas.page('page').body, /color: blue/);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('reaches a page that an earlier run sent without it', async (t) => {
    const course = filesCourse(t, start());
    await course.run('push');
    course.write(PAGE, coloured('red', 'other'));
    assert.match(await course.die('push', 1), /^PUT .*\/pages\//);
    course.write(PAGE, coloured('blue', 'other'));

    await course.run('push');

    assert.match(course.canvas.page('page').body, /color: blue/);
  });

  for (const [what, before, after] of [
    [
      'class',
      '<div class="a">\n\nText\n\n</div>',
      '<div class="b">\n\nText\n\n</div>',
    ],
    [
      'target',
      'A <a href="https://example.com/" target="_blank">link</a>.',
      'A <a href="https://example.com/">link</a>.',
    ],
  ]) {
    it(`reaches such a page when only a ${what} changed`, async (t) => {
      const course = filesCourse(t, {
        ...start(),
        [PAGE]: page('Page', before),
      });
      await course.run('push');
      course.write(PAGE, page('Page', `${before}\n\nMore`));
      await course.die('push', 1);
      course.write(PAGE, page('Page', `${after}\n\nMore`));

      await course.run('push');

      assert.deepEqual(written(course).slice(-1), ['PUT /pages/7000']);
    });
  }

  it('is no reason to send a page that was sent whole', async (t) => {
    const course = filesCourse(t, start());
    await course.run('push');
    course.write(PAGE, coloured('blue', 'other'));
    await course.die('push', 1);
    course.canvas.reset();

    await course.run('push');

    assert.deepEqual(written(course), []);
  });
});

describe('An assignment and a discussion that a run sent before it died', () => {
  const ASSIGNMENT = '01-start/02-task.md';
  const TOPIC = '01-start/03-talk.md';
  const task = (text) =>
    `---\ntitle: Task\ncanvas_type: assignment\npublished: true\n` +
    `points_possible: 10\nsubmission_types:\n  - online_upload\n` +
    `due_at: 2027-01-10T10:00:00Z\n---\n\n${text}\n`;
  const talk = (text) =>
    `---\ntitle: Talk\ncanvas_type: discussion\npublished: true\n` +
    `discussion_type: threaded\n---\n\n${text}\n`;
  for (const [what, file, made] of [
    ['assignment', ASSIGNMENT, task],
    ['discussion', TOPIC, talk],
  ]) {
    it(`leave nothing to do for an ${what}`, async (t) => {
      const course = filesCourse(t, { ...tree(), [file]: made('* one') });
      await course.run('push');
      course.write(file, made('* two'));
      assert.match(await course.die('push', 1), /^PUT /);

      const output = await course.run('sync');

      assert.deepEqual(written(course), []);
      assert.equal(course.read(file), made('* two'));
      assert.doesNotMatch(output, /[Cc]onflict/);
    });
  }

  it('get a setting that changed here since', async (t) => {
    const course = filesCourse(t, { ...tree(), [ASSIGNMENT]: task('one') });
    await course.run('push');
    course.write(ASSIGNMENT, task('two'));
    await course.die('push', 1);
    course.write(
      ASSIGNMENT,
      task('two').replace('points_possible: 10', 'points_possible: 20'),
    );

    await course.run('push');

    const id = rowOf(course, ASSIGNMENT).canvas_id;
    assert.equal(course.canvas.assignment(id).points_possible, 20);
  });
});

describe('An image that went up before the run died', () => {
  const NEW = '01-start/_files/new.png';
  const both = () => ({
    '01-start/_category_.json': category('Start', 1),
    [PAGE]: page('Page', '![n](_files/new.png)'),
    '01-start/02-second.md': page('Second', '![n](_files/new.png)'),
  });

  for (const at of [2, 3, 4]) {
    it(`reaches each page that shows it, after write ${at}`, async (t) => {
      const course = filesCourse(t, both());
      await course.run('push');
      course.write(NEW, 'new');
      await course.die('push', at);

      await course.run('push');

      assert.deepEqual(course.shown('page'), ['new']);
      assert.deepEqual(course.shown('second'), ['new']);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('does not go up again', async (t) => {
    const course = filesCourse(t, both());
    await course.run('push');
    course.write(NEW, 'new');
    // The page never got there.
    await course.die('push', 3, {}, { lost: true });

    await course.run('push');

    assert.deepEqual(written(course), ['PUT /pages/7000', 'PUT /pages/7001']);
  });

  it('reaches a page Canvas refused in the run that sent it', async (t) => {
    const course = filesCourse(t, both());
    await course.run('push');
    course.write(NEW, 'new');
    const live = global.fetch;
    global.fetch = async (url, init = {}) =>
      init.method === 'PUT' && /\/pages\/7001$/.test(url)
        ? new Response('{"message":"no"}', { status: 400 })
        : live(url, init);
    try {
      await course.run('push');
    } finally {
      global.fetch = live;
    }
    process.exitCode = 0;

    await course.run('push');

    assert.deepEqual(course.shown('second'), ['new']);
  });
});
