const { filesCourse } = require('./files-course');

const PAGE = '01-week/01-page.md';
const WEEK = JSON.stringify({
  label: 'Week',
  position: 1,
  customProps: { published: true },
});

/** The text of a file with one published page in it, `Page`. */
const page = (text) => `---\ntitle: Page\npublished: true\n---\n\n${text}\n`;

/**
 * A course whose one page an earlier version pushed, which sent other HTML for
 * the same markdown: Canvas holds that HTML and the sync state is the one that
 * push wrote. The push is this version's own, with the body of the request
 * swapped on its way to the fake.
 *
 * @param {object} t - The test context.
 * @param {string} text - The body of the page, in markdown.
 * @param {string} html - What the earlier version sent for it.
 * @param {object} [tree] - More files, by their path under `course/`.
 */
async function sentBefore(t, text, html, tree = {}) {
  const course = filesCourse(t, {
    '01-week/_category_.json': WEEK,
    [PAGE]: page(text),
    ...tree,
  });
  const live = global.fetch;
  global.fetch = (url, init = {}) => {
    const isPage = init.method === 'POST' && /\/pages$/.test(String(url));
    if (!isPage) return live(url, init);
    const request = JSON.parse(init.body);
    if (request.wiki_page.title !== 'Page') return live(url, init);
    request.wiki_page.body = html;
    return live(url, { ...init, body: JSON.stringify(request) });
  };
  try {
    await course.run('push');
  } finally {
    global.fetch = live;
  }
  const bodyNow = () => course.canvas.page('page').body;
  if (bodyNow() !== html) throw new Error(`Canvas holds ${bodyNow()}`);
  return { ...course, page: PAGE, bodyNow };
}

module.exports = { PAGE, page, sentBefore };
