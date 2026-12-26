const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { convertHtml } = require('../../lib/convert/html-to-markdown');
const { rootAddressesOf } = require('../../lib/convert/site-links');
const { page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * An address from the root of the website in a page Canvas has. It comes back
 * with the host of Canvas in front, in the answer to the push already, and a
 * pull of the page has to write it as the page has it. The bodies are the
 * shape Canvas gave them on a live course on 26 December 2026 (`p6b-g2-push`
 * and `p6b-g4-pull`), as the fake course does by itself, with the attributes
 * Canvas adds to an image.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-a/01-one.md';
const HOST = 'https://canvas.example.com';
const SENTENCE = '<p>A sentence a colleague added in Canvas.</p>';

/** What the rich content editor makes of the page when a colleague saves it. */
function colleagueAdds(course, html = SENTENCE) {
  const body = course.canvas
    .page('one')
    .body.replace(/(<img [^>]*?)\s*\/?>/g, '$1 loading="lazy">');
  course.canvas.editPage('one', { body: `${body}${html}` });
}

async function pushed(t, body) {
  const course = filesCourse(t, { [PAGE]: page('One', body) });
  await course.run('push');
  return course;
}

describe('an address from the root of the website, back from Canvas', () => {
  it('is the address of the page, with the edit of a colleague', async (t) => {
    const body =
      '![l](/img/logo.png)\n\n[p](/plan.pdf)\n\n![m](/_files/logo.png)';
    const course = await pushed(t, body);
    assert.match(
      course.canvas.page('one').body,
      /<img src="https:\/\/canvas\.example\.com\/img\/logo\.png"/,
    );
    colleagueAdds(course);
    await course.run('pull');
    assert.equal(
      course.read(PAGE),
      page('One', `${body}\n\nA sentence a colleague added in Canvas.`).replace(
        'title: One\n',
        'title: One\ncanvas_type: page\n',
      ),
    );

    for (const command of ['status', 'sync', 'push', 'pull']) {
      const before = course.read(PAGE);
      const output = await course.run(command);
      assert.deepEqual(course.canvas.writes(), [], output);
      assert.equal(course.read(PAGE), before);
      assert.equal(process.exitCode, 0, output);
    }
  });

  it('changes nothing in a page nobody changed in Canvas', async (t) => {
    const course = await pushed(t, '![l](/img/logo.png)   \n[p](/plan.pdf)');
    const before = course.read(PAGE);
    const state = course.state();
    for (const command of ['status', 'pull', 'sync']) {
      const output = await course.run(command);
      assert.equal(course.read(PAGE), before, output);
      assert.deepEqual(course.canvas.writes(), []);
      assert.deepEqual(course.state().modules, state.modules);
    }
  });

  for (const [what, body, pattern] of [
    ['a query and a place', '[p](/plan.pdf?a=1&b=2#page=3)', null],
    ['an escape', '[p](/my%20plan.pdf)', null],
    ['a space', '[p](</my plan.pdf>)', '[p](/my%20plan.pdf)'],
    ['a title', '![l](/img/logo.png "Logo")', null],
    ['an image in a link', '[![l](/img/logo.png)](/plan.pdf)', null],
    ['the home page', '[h](/)', null],
    ['a page', '[h](/01-a/02-two)', null],
    ['a reference', '[p][r]\n\n[r]: /plan.pdf', '[p](/plan.pdf)'],
    [
      'a tag markdown has a form for',
      '<a href="/plan.pdf">p</a>',
      '[p](/plan.pdf)',
    ],
    [
      'tags a pull keeps',
      '<details><summary><a href="/plan.pdf">p</a> <img src="/img/l.png" alt="l"></summary>\n\nB\n\n</details>',
      '<summary><a href="/plan.pdf">p</a> <img src="/img/l.png" alt="l"',
    ],
    ['a video', '<video src="/v.mp4" controls>\nNo video.\n</video>', null],
    ['a frame', '<iframe src="/demo.html?a=1#b"></iframe>', null],
    ['a sound', '<audio src="/s.mp3" controls>\nNo sound.\n</audio>', null],
    [
      'the sources and the captions of a video',
      '<video controls>\n<source src="/v.mp4" type="video/mp4"><source src="/v.webm"><track src="/v.vtt" kind="captions">No video.\n</video>',
      '<source src="/v.mp4" type="video/mp4" /><source src="/v.webm" /><track src="/v.vtt" kind="captions" />',
    ],
    [
      'a video with a still',
      '<video src="/v.mp4" poster="/p.png">\nNo video.\n</video>',
      null,
    ],
    [
      'a frame in a block that opens',
      '<details>\n<summary>S</summary>\n\n<iframe src="/demo.html"></iframe>\n\n</details>',
      '<iframe src="/demo.html"></iframe>',
    ],
    ['a table', '| a |\n| --- |\n| ![l](/img/l.png) |', '![l](/img/l.png)'],
  ]) {
    it(`is the address of the page: ${what}`, async (t) => {
      const course = await pushed(t, body);
      colleagueAdds(course);
      await course.run('pull');
      const pulled = course.read(PAGE);
      assert.ok(pulled.includes(pattern ?? body), pulled);
      assert.ok(!pulled.includes(HOST), pulled);
      assert.match(pulled, /A sentence/);
    });
  }

  it('stays as Canvas gives it when the page never had it', async (t) => {
    const course = await pushed(t, '![l](/img/logo.png)\n\n`[c](/code.pdf)`');
    const others = [
      `${HOST}/img/other.png`,
      `${HOST}/code.pdf`,
      `${HOST}/img/logo.png?size=2`,
      'https://example.org/img/logo.png',
    ];
    colleagueAdds(
      course,
      others.map((address) => `<p><a href="${address}">x</a></p>`).join(''),
    );
    await course.run('pull');
    for (const address of others) {
      assert.ok(course.read(PAGE).includes(`[x](${address})`), address);
    }
    assert.match(course.read(PAGE), /!\[l\]\(\/img\/logo\.png\)/);
  });

  it('stays as Canvas gives it in a player the page never had', async (t) => {
    const course = await pushed(
      t,
      '<video src="/v.mp4"></video>\n\n`<video src="/code.mp4">`',
    );
    const others = [
      `${HOST}/other.mp4`,
      `${HOST}/code.mp4`,
      `${HOST}/courses/4242/files/7/download`,
      `${HOST}/media_objects_iframe/m-1?type=video`,
    ];
    colleagueAdds(
      course,
      others.map((address) => `<iframe src="${address}"></iframe>`).join(''),
    );
    await course.run('pull');
    for (const address of others) {
      assert.ok(course.read(PAGE).includes(`src="${address}"`), address);
    }
    assert.match(course.read(PAGE), /<video src="\/v\.mp4">/);
  });

  it('stays as Canvas gives it in a page that is not here yet', async (t) => {
    const course = await pushed(t, '[p](/plan.pdf)');
    course.canvas.editPage('one', {
      body: `<p><a href="${HOST}/plan.pdf">p</a></p>`,
    });
    const elsewhere = filesCourse(
      t,
      {},
      {
        pages: [course.canvas.page('one')],
        modules: [
          {
            id: 10,
            name: 'A',
            published: true,
            items: [
              {
                id: 11,
                title: 'One',
                type: 'Page',
                page_url: 'one',
                published: true,
              },
            ],
          },
        ],
      },
    );
    await elsewhere.run('pull');
    assert.match(
      elsewhere.read(PAGE),
      /\[p\]\(https:\/\/canvas\.example\.com\/plan\.pdf\)/,
    );
  });

  it('leaves braces escaped for a course that reads its pages as MDX', () => {
    const rootResolver = rootAddressesOf('![l](/img/logo.png)', HOST);
    const { markdown } = convertHtml(
      `<p><img src="${HOST}/img/logo.png" alt="a {b}"></p>`,
      { escapeBraces: true, rootResolver },
    );
    assert.equal(markdown.trim(), '![a \\{b\\}](/img/logo.png)');
  });
});
