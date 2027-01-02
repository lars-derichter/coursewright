const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/**
 * A create that got no answer. A module, a link or a text header: Canvas made it,
 * unpublished as it makes everything, and the run has no id for it. The sync
 * state keeps that it was sent (`unanswered_creates`), so the next run takes
 * the one on Canvas for the one here, whichever command it is, and publishes it
 * where the file says so: nobody chose the state it has on Canvas. What it does
 * with a page, an assignment or a discussion is further down.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const MODULE = '01-start/_category_.json';
const LINK = '01-start/01-link.md';
const SUB = '01-start/02-sub';
const PAGE = `${SUB}/01-page.md`;
const TREE = {
  [MODULE]:
    '{ "label": "Start", "position": 1, "customProps": { "published": true } }\n',
  [LINK]:
    '---\ntitle: Link\ncanvas_type: external_url\n' +
    'external_url: https://example.org/\npublished: true\n---\n',
  [`${SUB}/_category_.json`]:
    '{ "label": "Sub", "customProps": { "published": true } }\n',
  [PAGE]: '---\ntitle: Page\npublished: true\n---\n\nText.\n',
};

/** The POST of a first push that makes each: the module, the link, the header. */
const LOST = { module: 1, link: 2, header: 3 };
const KEY = { module: '01-start', link: LINK, header: SUB };

/** A first push whose create of one of them got no answer. */
async function lost(t, what) {
  const course = filesCourse(t, TREE);
  const { output } = await course.unanswered('push', LOST[what]);
  assert.match(
    output,
    /Canvas may have (made the module|put it in the module)/,
  );
  process.exitCode = 0;
  return course;
}

const moduleId = (course) =>
  course.state().modules['01-start'].canvas_module_id;
const onCanvas = (course) =>
  course.canvas
    .items(moduleId(course))
    .map(({ type, title, published }) => `${type} ${title} ${published}`);
const WANTED = [
  'ExternalUrl Link true',
  'SubHeader Sub true',
  'Page Page true',
];
/** The items here: what the module folder holds, and its subsection. */
const local = (course) => [
  ...course.entries('01-start').filter((name) => !name.startsWith('_')),
  ...course.entries(SUB).filter((name) => !name.startsWith('_')),
];
const HERE = ['01-link.md', '02-sub', '01-page.md'];

describe('a create that got no answer', () => {
  for (const what of ['link', 'header']) {
    for (const command of ['sync', 'push']) {
      it(`is found by the next ${command}, and published as it says here: ${what}`, async (t) => {
        const course = await lost(t, what);
        assert.deepEqual(Object.keys(course.state().unanswered_creates), [
          KEY[what],
        ]);
        const preview = await course.run(command, { dryRun: true });
        assert.doesNotMatch(preview, /marked unpublished|none was recorded/);
        const output = await course.run(command);
        assert.equal(process.exitCode, 0, output);
        assert.deepEqual(onCanvas(course), WANTED, output);
        assert.deepEqual(local(course), HERE);
        assert.match(course.read(LINK), /^published: true$/m);
        assert.match(
          course.read(`${SUB}/_category_.json`),
          /"published": true/,
        );
        assert.doesNotMatch(output, /marked unpublished|none was recorded/);
        assert.equal(course.state().unanswered_creates, undefined);
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }
  }

  for (const command of ['sync', 'push']) {
    it(`is found by the next ${command}, and published as it says here: module`, async (t) => {
      const course = await lost(t, 'module');
      assert.deepEqual(Object.keys(course.state().unanswered_creates), [
        KEY.module,
      ]);
      const output = await course.run(command);
      assert.equal(process.exitCode, 0, output);
      assert.equal(course.canvas.module(moduleId(course)).published, true);
      assert.deepEqual(onCanvas(course), WANTED, output);
      assert.match(course.read(MODULE), /"published": true/);
      assert.doesNotMatch(output, /marked unpublished|none was recorded/);
      assert.equal(course.state().unanswered_creates, undefined);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('keeps what the file says through a pull, and the sync after it publishes', async (t) => {
    const course = await lost(t, 'link');
    const pulled = await course.run('pull');
    assert.match(course.read(LINK), /^published: true$/m);
    assert.doesNotMatch(pulled, /marked unpublished/);
    assert.deepEqual(local(course), HERE);
    await course.run('sync');
    assert.deepEqual(onCanvas(course), WANTED);
    assert.equal(course.state().unanswered_creates, undefined);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is said in a status, which writes nothing', async (t) => {
    const course = await lost(t, 'link');
    const before = JSON.stringify(course.state());
    const status = await course.run('status');
    assert.equal(JSON.stringify(course.state()), before);
    assert.doesNotMatch(status, /marked unpublished|1 item created/);
    assert.match(status, /01-start\/01-link\.md/);
  });

  it('leaves the order alone in a pull, and says which command sets it', async (t) => {
    const course = await lost(t, 'link');
    const before = onCanvas(course);
    const pulled = await course.run('pull');
    assert.match(
      pulled,
      /01-start: left as it is: an item whose create got no answer is on Canvas behind the items made after it/,
    );
    assert.deepEqual(local(course), HERE);
    assert.deepEqual(onCanvas(course), before);
    assert.deepEqual(Object.keys(course.state().unanswered_creates), [LINK]);
  });

  it('takes nothing for its own when the file here is gone', async (t) => {
    const course = await lost(t, 'link');
    course.remove(LINK);
    const output = await course.run('sync');
    // The one on Canvas is a stranger then, and comes down as any other.
    assert.match(output, /Locally: 1 item created/);
    assert.equal(course.state().unanswered_creates, undefined);
  });

  describe('of the place in a module of a page that was made', () => {
    // The page has its row, and its place in the module is behind the items
    // that were made after it: no file here is numbered after that.
    const FIRST = '01-start/01-first.md';
    const PAGES = {
      [MODULE]: TREE[MODULE],
      [FIRST]: '---\ntitle: First\npublished: true\n---\n\nText.\n',
      '01-start/02-link.md': TREE[LINK],
      '01-start/03-last.md':
        '---\ntitle: Last\npublished: true\n---\n\nText.\n',
    };
    const ORDER = [
      'Page First true',
      'ExternalUrl Link true',
      'Page Last true',
    ];
    const FILES = ['01-first.md', '02-link.md', '03-last.md'];
    const files = (course) =>
      course.entries('01-start').filter((name) => !name.startsWith('_'));

    for (const command of ['sync', 'push']) {
      it(`is set by the next ${command}, which takes the order here`, async (t) => {
        const course = filesCourse(t, PAGES);
        // The module, the page, and then its place in the module.
        await course.unanswered('push', 3);
        process.exitCode = 0;
        assert.deepEqual(Object.keys(course.state().unanswered_creates), [
          FIRST,
        ]);
        assert.notDeepEqual(onCanvas(course), ORDER);
        const preview = await course.run(command, { dryRun: true });
        assert.match(preview, /01-start: module reordered/);
        assert.doesNotMatch(preview, /renamed/);
        const output = await course.run(command);
        assert.match(
          output,
          /01-start: took the local order: an item whose create got no answer was found on Canvas/,
        );
        assert.deepEqual(onCanvas(course), ORDER, output);
        assert.deepEqual(files(course), FILES);
        assert.equal(course.state().unanswered_creates, undefined);
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }

    it('is left by a pull, which renames no file for it', async (t) => {
      const course = filesCourse(t, PAGES);
      await course.unanswered('push', 3);
      process.exitCode = 0;
      const pulled = await course.run('pull');
      assert.doesNotMatch(pulled, /renamed/);
      assert.deepEqual(files(course), FILES);
      await course.run('sync');
      assert.deepEqual(onCanvas(course), ORDER);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  });

  it('leaves a state without the mark as it was', async (t) => {
    const course = filesCourse(t, TREE);
    await course.run('push');
    assert.equal('unanswered_creates' in course.state(), false);
  });
});

/**
 * A page, an assignment or a discussion whose create got no answer is in no
 * module, and a colleague can have one of the same title. The mark has the ids
 * that title had before the create, so the next run knows which one came of it.
 */
describe('the create of a page, an assignment or a discussion', () => {
  const FIRST = '01-start/01-first.md';
  const LOST = '01-start/02-lost.md';
  const TITLE = 'Lost one';
  const KINDS = {
    page: { extra: '', list: 'pages', text: 'body', name: 'title' },
    assignment: {
      extra: 'canvas_type: assignment\npoints: 10\n',
      list: 'assignments',
      text: 'description',
      name: 'name',
    },
    discussion: {
      extra: 'canvas_type: discussion\n',
      list: 'discussion_topics',
      text: 'message',
      name: 'title',
    },
  };
  const typed = (type, title = TITLE, text = 'Sent.') =>
    `---\ntitle: ${title}\n${KINDS[type].extra}published: true\n---\n\n${text}\n`;
  const treeOf = (type) => ({
    [MODULE]: TREE[MODULE],
    [FIRST]: '---\ntitle: First\npublished: true\n---\n\nText.\n',
    [LOST]: typed(type),
    '01-start/03-last.md': '---\ntitle: Last\npublished: true\n---\n\nText.\n',
  });
  /** What a colleague makes in Canvas, in no module. */
  async function byHand(type, title = TITLE) {
    const { list, name, text } = KINDS[type];
    const fields = { [name]: title, [text]: '<p>Theirs.</p>', published: true };
    const wrapped = { page: 'wiki_page', assignment: 'assignment' }[type];
    const answer = await fetch(
      `https://canvas.example.com/api/v1/courses/4242/${list}`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(wrapped ? { [wrapped]: fields } : fields),
      },
    );
    const made = await answer.json();
    return made.page_id ?? made.id;
  }
  /** Everything the course has of the type under the title, with its text. */
  async function there(course, type) {
    const { list, name, text } = KINDS[type];
    const answer = await fetch(
      `https://canvas.example.com/api/v1/courses/4242/${list}?per_page=100`,
    );
    return (await answer.json())
      .filter((each) => each[name] === TITLE)
      .map((each) => ({
        id: each.page_id ?? each.id,
        url: each.url,
        text: type === 'page' ? course.canvas.page(each.url).body : each[text],
        published: each.published,
      }));
  }
  /** What the module of the course holds under that title. */
  const placed = (course) =>
    course.canvas
      .items(moduleId(course))
      .filter(({ title }) => title === TITLE);
  /** A course on Canvas that the page of the create is new in. */
  async function ready(t, type, theirs = () => {}) {
    const course = filesCourse(t, treeOf(type));
    course.remove(LOST);
    await course.run('push');
    const id = await theirs();
    course.write(LOST, typed(type));
    return { course, id };
  }
  /** The same after a push whose create got no answer. */
  async function sent(t, type, theirs) {
    const { course, id } = await ready(t, type, theirs);
    const { output } = await course.unanswered('push', 1);
    assert.match(output, new RegExp(`may have made the ${type} all the same`));
    assert.match(
      output,
      new RegExp(`could not make the ${type} 01-start/02-lost\\.md: `),
    );
    assert.doesNotMatch(output, /create-canvas-item failed/);
    process.exitCode = 0;
    return { course, id };
  }
  const ORDER = ['First', TITLE, 'Last'];
  const order = (course) =>
    course.canvas.items(moduleId(course)).map(({ title }) => title);

  for (const type of Object.keys(KINDS)) {
    for (const command of ['push', 'sync']) {
      it(`is taken up by the next ${command}: ${type}`, async (t) => {
        const { course } = await sent(t, type);
        const before = await there(course, type);
        assert.equal(before.length, 1);
        assert.deepEqual(course.state().unanswered_creates, {
          [LOST]: { type, title: TITLE, seen: [] },
        });
        course.write(LOST, typed(type, TITLE, 'Edited since.'));

        for (const preview of [
          await course.run('status'),
          await course.run(command, { dryRun: true }),
        ]) {
          assert.match(
            preview,
            new RegExp(
              'Would be adopted .*\\n {2}- 01-start/02-lost\\.md: ' +
                `${type} "Lost one", taken for the one an earlier run made without ` +
                'getting an answer, at https',
            ),
          );
          assert.match(preview, /Canvas: 1 item updated/);
          assert.equal(course.canvas.writes().length, 0);
        }

        const output = await course.run(command);
        assert.equal(process.exitCode, 0, output);
        assert.match(output, /^Adopted .*\n {2}- 01-start\/02-lost\.md/m);
        const after = await there(course, type);
        assert.deepEqual(
          after.map(({ id }) => id),
          before.map(({ id }) => id),
          output,
        );
        assert.match(JSON.stringify(after), /Edited since/);
        assert.equal(after[0].published, true);
        assert.equal(placed(course).length, 1);
        assert.equal(placed(course)[0].published, true);
        assert.deepEqual(order(course), ORDER);
        assert.equal(course.state().unanswered_creates, undefined);
        assert.match(await course.run('status'), /Nothing to do/);
      });
    }

    it(`is never one that was there before: ${type}`, async (t) => {
      const { course, id: theirs } = await sent(t, type, () => byHand(type));
      assert.deepEqual(course.state().unanswered_creates[LOST].seen, [
        String(theirs),
      ]);
      const own = (await there(course, type)).find(({ id }) => id !== theirs);
      const output = await course.run('sync');
      assert.match(output, /^Adopted /m);
      const all = await there(course, type);
      assert.equal(all.length, 2, output);
      assert.match(all.find(({ id }) => id === theirs).text, /Theirs/);
      assert.equal(
        course.state().modules['01-start'].items[LOST].canvas_id,
        own.id,
      );
    });

    it(`may be a colleague's, and it says so: ${type}`, async (t) => {
      // The request never arrived, and somebody made one of that title since.
      const { course } = await ready(t, type);
      const live = global.fetch;
      global.fetch = (url, init) => {
        if (init?.method !== 'POST') return live(url, init);
        throw Object.assign(new TypeError('fetch failed'), {
          cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
        });
      };
      await course.run('push');
      global.fetch = live;
      process.exitCode = 0;
      const theirs = await byHand(type);

      const same =
        ` {2}An? ${type} that somebody else made in Canvas under that title ` +
        'after that run would look the same\\.';
      for (const preview of [
        await course.run('status'),
        await course.run('push', { dryRun: true }),
      ]) {
        assert.match(
          preview,
          new RegExp(
            `taken for the one [^\\n]*\\n${same} Open it before the run, ` +
              "which writes the file here over it: if it is somebody else's, " +
              'give it another title in Canvas first\\.',
          ),
        );
      }
      const output = await course.run('push');
      assert.match(
        output,
        new RegExp(
          `taken for the one [^\\n]*\\n${same} The file here was written over ` +
            `it\\. ${
              type === 'page'
                ? 'The history of a page in Canvas keeps the text it had before'
                : 'Canvas shows no earlier text of an assignment or a discussion'
            }`,
        ),
      );
      const all = await there(course, type);
      assert.deepEqual(
        all.map(({ id }) => id),
        [theirs],
      );
      assert.doesNotMatch(all[0].text, /Theirs/);
    });

    it(`is made again where two came since, which it names: ${type}`, async (t) => {
      const { course } = await sent(t, type);
      const { list } = KINDS[type];
      await byHand(type);
      const before = await there(course, type);
      assert.equal(before.length, 2);
      const at = before.map(({ id, url }) => {
        const where = type === 'page' ? `pages/${url}` : `${list}/${id}`;
        return ` {6}${type} "Lost one", in no module, at https://canvas\\.example\\.com/courses/4242/${where}`;
      });
      const named = (heading, makes) =>
        new RegExp(
          `^${heading}\\n {2}- 01-start/02-lost\\.md: nothing says which of ` +
            `these that run made, so ${makes} another\\. Delete what nobody ` +
            `wants under \\w+ in Canvas:\\n${at.join('\\n')}$`,
          'm',
        );
      const dry = await course.run('push', { dryRun: true });
      assert.match(
        dry,
        named(
          'Would be made after an earlier run got no answer',
          'the run makes',
        ),
      );
      const output = await course.run('push');
      assert.match(
        output,
        named('Made after an earlier run got no answer', 'this run made'),
      );
      const after = await there(course, type);
      assert.equal(after.length, 3);
      assert.match(JSON.stringify(after), /Theirs/);
      assert.equal(placed(course).length, 1);
      assert.equal(course.state().unanswered_creates, undefined);
    });
  }

  it('is made where the request never arrived, and it says so', async (t) => {
    const course = filesCourse(t, treeOf('page'));
    // The module, its publish state, the first page, its item, then this one.
    await course.die('push', 5, {}, { lost: true });
    assert.deepEqual(Object.keys(course.state().unanswered_creates), [LOST]);
    const says =
      /01-start\/02-lost\.md: Canvas has no page "Lost one" that the earlier run can have made, so (the run makes|this run made) it\./;
    assert.match(await course.run('status'), says);
    assert.match(await course.run('push'), says);
    assert.equal((await there(course, 'page')).length, 1);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  for (const type of Object.keys(KINDS)) {
    it(`makes one of it, wherever the run was cut off: ${type}`, async (t) => {
      let cuts = 0;
      for (const lost of [false, true]) {
        for (let at = 1; ; at += 1) {
          const { course, id: theirs } = await ready(t, type, () =>
            byHand(type),
          );
          const died = await course.die('push', at, {}, { lost });
          if (!died) break;
          cuts += 1;
          const output = await course.run('push');
          const where = `${died}, number ${at}, ${lost ? 'not sent' : 'sent'}`;
          assert.equal(process.exitCode, 0, `${where}\n${output}`);
          const all = await there(course, type);
          assert.equal(all.length, 2, `${where}\n${output}`);
          assert.match(all.find(({ id }) => id === theirs).text, /Theirs/);
          assert.equal(placed(course).length, 1, where);
          assert.equal(course.state().unanswered_creates, undefined, where);
        }
      }
      assert.ok(cuts >= 4, `only ${cuts} cuts`);
    });
  }

  it('leaves no mark when Canvas refused it', async (t) => {
    const course = filesCourse(t, treeOf('page'));
    const live = global.fetch;
    global.fetch = async (url, init = {}) => {
      if (init.method === 'POST' && String(init.body).includes(TITLE)) {
        if (new URL(url).pathname.endsWith('/pages')) {
          return new Response('{"message":"no"}', { status: 400 });
        }
      }
      return live(url, init);
    };
    const output = await course.run('push');
    global.fetch = live;
    assert.match(output, /could not make the page 01-start\/02-lost\.md/);
    assert.doesNotMatch(output, /may have made/);
    assert.equal(course.state().unanswered_creates, undefined);
  });

  it('is found under the title it was sent with', async (t) => {
    const { course } = await sent(t, 'page', () => byHand('page', 'New title'));
    course.write(LOST, typed('page', 'New title'));
    const output = await course.run('push');
    assert.match(output, /^Adopted /m);
    assert.match(course.canvas.page('new-title').body, /Theirs/);
    assert.equal(course.canvas.page('lost-one').title, 'New title');
    assert.equal((await there(course, 'page')).length, 0);
  });

  it('is named and left where the file is of another type now', async (t) => {
    const { course, id } = await sent(t, 'page', () => byHand('assignment'));
    course.write(LOST, typed('assignment'));
    const output = await course.run('push');
    assert.match(
      output,
      /02-lost\.md: it was sent as a page then, and the file here is an assignment now, so this run made that\. Delete what nobody wants under Pages in Canvas:\n {6}page "Lost one", in no module, at \S+\/pages\/lost-one$/m,
    );
    assert.match(course.canvas.assignment(id).description, /Theirs/);
    assert.equal((await there(course, 'assignment')).length, 2);
  });

  it('waits where Canvas does not list what it has', async (t) => {
    const { course } = await sent(t, 'discussion');
    course.canvas.failList('discussion_topics');
    for (const [command, options] of [
      ['status', {}],
      ['push', { dryRun: true }],
      ['push', {}],
    ]) {
      const output = await course.run(command, options);
      assert.match(
        output,
        /02-lost\.md \(perhaps-made\): an earlier run got no answer when it made this discussion, and Canvas would not list its discussions, so nothing says whether it is there\./,
      );
      assert.doesNotMatch(output, /item created/);
      assert.equal(process.exitCode, 1);
      process.exitCode = 0;
    }
    course.canvas.failList('discussion_topics', { after: 99 });
    await course.run('push');
    assert.equal((await there(course, 'discussion')).length, 1);
  });

  it('is made again where nothing says what was there before', async (t) => {
    const course = filesCourse(t, treeOf('discussion'));
    course.canvas.failList('discussion_topics');
    await course.unanswered('push', 4);
    process.exitCode = 0;
    assert.deepEqual(course.state().unanswered_creates, {
      [LOST]: { type: 'discussion', title: TITLE },
    });
    course.canvas.failList('discussion_topics', { after: 99 });
    const output = await course.run('push');
    assert.match(
      output,
      /02-lost\.md: Canvas did not say then what it had under that title, so nothing says whether this is what that run made, and this run made another\./,
    );
    assert.equal((await there(course, 'discussion')).length, 2);
  });

  it('asks for a list once, and not where the run has read it', async (t) => {
    const course = filesCourse(t, treeOf('discussion'));
    await course.run('push');
    const lists = (pattern) => course.canvas.count('GET', pattern);
    // The question of a first push has read the pages once as well.
    assert.equal(lists(/\/pages\?/), 2);
    assert.equal(lists(/\/discussion_topics\?/), 1);
    course.write('01-start/04-more.md', typed('page', 'More'));
    course.write('01-start/05-more.md', typed('page', 'More still'));
    await course.run('push');
    assert.equal(lists(/\/pages\?/), 1);
    assert.equal(lists(/\/discussion_topics\?/), 1);
  });

  it('is taken by a sync from the module a colleague put it in', async (t) => {
    const { course } = await sent(t, 'page', () => byHand('page'));
    const [theirs, own] = await there(course, 'page');
    for (const { url } of [theirs, own]) {
      await fetch(
        `https://canvas.example.com/api/v1/courses/4242/modules/${moduleId(course)}/items`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            module_item: { type: 'Page', title: TITLE, page_url: url },
          }),
        },
      );
    }
    const output = await course.run('sync');
    assert.match(course.canvas.page(theirs.url).body, /Theirs/, output);
    assert.equal(
      course.state().modules['01-start'].items[LOST].page_url,
      own.url,
    );
    assert.equal((await there(course, 'page')).length, 2);
  });

  it('has the pages that link to it lead there', async (t) => {
    const course = filesCourse(t, {
      ...treeOf('page'),
      [FIRST]:
        '---\ntitle: First\npublished: true\n---\n\n[Lost](02-lost.md)\n',
    });
    await course.unanswered('push', 4);
    process.exitCode = 0;
    await course.run('push');
    await course.run('push');
    assert.match(course.canvas.page('first').body, /\/pages\/lost-one/);
    assert.match(await course.run('status'), /Nothing to do/);
  });

  it('is left by a pull, which asks for no list', async (t) => {
    const { course } = await sent(t, 'discussion');
    const before = JSON.stringify(course.state());
    const output = await course.run('pull');
    assert.doesNotMatch(output, /dopted|perhaps-made|got no answer/);
    assert.equal(course.canvas.count('GET', /discussion_topics/), 0);
    assert.equal(JSON.stringify(course.state()), before);
  });
});
