const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');

/**
 * An address from the site's root (`/img/logo.png`) or through Docusaurus's
 * `@site/` alias, in `validate`, which the deploy workflow runs before the
 * build (C-31 of the engine review). What each comes to was read off a build of
 * this project with Docusaurus 3.10: the ones that pass here are the ones that
 * build, but for a route of the site, which `validate` refers to the file.
 */

const FILES = {
  'course.config.yml': 'title: Test\n',
  'course/index.md': '---\ntitle: Home\nslug: /\n---\n\nHi\n',
  'course/_files/shared.png': 'png',
  'course/_files/pack.md': 'A pack',
  'course/01-intro/02-other.md': '---\ntitle: Other\n---\n\nHi\n',
  'static/img/logo.png': 'png',
  'static/plan.pdf': 'pdf',
  'static/my file.zip': 'zip',
  'static/demo.html': '<p>Demo</p>',
  'static/LICENSE': 'text',
  'evaluations/key.pdf': 'pdf',
};

function validate(t, body, { file: pageFile = '01-one.md', config } = {}) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-address-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const page = `---\ntitle: One\n---\n\n${body}\n`;
  for (const [name, text] of Object.entries({
    ...FILES,
    ...(config && { 'course.config.yml': config }),
    [`course/01-intro/${pageFile}`]: page,
  })) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const course = path.join(dir, 'course');
  const { errors, warnings } = validateModules(scanCourse(course), course, dir);
  return {
    errors,
    warnings: warnings.filter((line) => /works on the website only/.test(line)),
    rootOnly: warnings.filter((line) => /root of its address/.test(line)),
  };
}

describe('validateModules: an address from the root of the site', () => {
  for (const [what, body] of [
    ["an image in the project's static/", '![l](/img/logo.png)'],
    ["an image in the package's static/", '![l](/img/favicon.ico)'],
    ['a link to a file in static/', '[l](/plan.pdf)'],
    ['a query and an anchor behind it', '[l](/plan.pdf?x=1#page=2)'],
    ['an escaped space', '[l](/my%20file.zip)'],
    ['an angle-bracketed address and a title', '[l](</my file.zip> "Zip")'],
    ['@site/static/', '![l](@site/static/img/logo.png)'],
    ['a web page through @site/', '[l](@site/static/demo.html)'],
    ['a file without an extension through @site/', '[l](@site/static/LICENSE)'],
    [
      'a file in course/ through @site/',
      '![l](@site/course/_files/shared.png)',
    ],
    ['a page from the course folder', '[l](/01-intro/02-other.md#hi)'],
    ['the home page', '[l](/index.md)'],
    ['a page from the project folder', '[l](/course/01-intro/02-other.md)'],
    ['a page through @site/', '[l](@site/course/01-intro/02-other.md)'],
  ]) {
    it(`passes ${what}, and says where it works`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.deepEqual(errors, []);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /^01-intro\/01-one\.md: .*website only/);
    });
  }

  // A page of the website alone never gets to Canvas or into an export.
  it('says nothing of Canvas to an .mdx page', (t) => {
    const { errors } = validate(t, '![l](/img/none.png)', {
      file: '05-more.mdx',
    });
    assert.deepEqual(errors, [
      '01-intro/05-more.mdx: broken image "/img/none.png": static/ has no img/none.png',
    ]);
  });

  it('names every such address of a page in one warning', (t) => {
    const { warnings } = validate(
      t,
      '![l](/img/logo.png) [p](/plan.pdf) [again](/plan.pdf)',
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /\(\/img\/logo\.png, \/plan\.pdf\)/);
  });

  // The words a push ends its line with, so the two never advise apart.
  for (const [what, body, advice] of [
    [
      'a file',
      '![l](/img/logo.png) [p](/plan.pdf) [d](pathname:///demo.html)',
      'Put the file in a _files/ folder of the course and name it from this page.',
    ],
    [
      'a page',
      '[l](/01-intro/02-other.md#hi) [m](/index.md)',
      "Link to the page's own .md file.",
    ],
    [
      'a file and a page',
      '![l](/img/logo.png) [l](/01-intro/02-other.md)',
      'Put the file in a _files/ folder of the course and name it from this ' +
        'page, and link to the page by its own .md file.',
    ],
  ]) {
    it(`says what to do about ${what}`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.deepEqual(errors, []);
      assert.equal(warnings.length, 1);
      assert.ok(
        warnings[0].endsWith(
          `Canvas and an export need the path from this page. ${advice}`,
        ),
        warnings[0],
      );
    });
  }

  it('says nothing about an address in code', (t) => {
    const { errors, warnings } = validate(t, '`[l](/) ![l](/img/none.png)`');
    assert.deepEqual([errors, warnings], [[], []]);
  });

  for (const [what, body, message] of [
    [
      'an image nothing has',
      '![l](/img/none.png)',
      /static\/ has no img\/none\.png, and with the file there the image would still not show on Canvas and in an export$/,
    ],
    ['a link nothing has', '[l](/none.pdf)', /static\/ has no none\.pdf/],
    [
      'an image of course/ alone',
      '![l](/_files/shared.png)',
      /static\/ has no/,
    ],
    ['a folder', '![l](/img)', /"\/img" is a folder and no image/],
    [
      '@site/ nothing has',
      '[l](@site/static/none.pdf)',
      /there is no static\/none\.pdf in the project/,
    ],
    [
      'a page nothing has',
      '[l](/01-intro/09-none.md)',
      /course\/ has no page 01-intro\/09-none\.md/,
    ],
    [
      'a markdown file that is no page',
      '[l](/_files/pack.md)',
      /course\/ has no page/,
    ],
    [
      'a web page in static/',
      '[l](/demo.html)',
      /write @site\/static\/demo\.html/,
    ],
    [
      'a file without an extension in static/',
      '[l](/LICENSE)',
      /without an extension for one of its pages; write @site\/static\/LICENSE/,
    ],
    ['a route', '[l](/intro/other)', /link to the page's file/],
    [
      '@site/ outside the site',
      '[l](@site/evaluations/key.pdf)',
      /resolves outside course\//,
    ],
    [
      'a climb out of static/',
      '[l](/../evaluations/key.pdf)',
      /resolves outside course\//,
    ],
    ['an escape that does not decode', '[l](/50%.md)', /malformed/],
  ]) {
    it(`is an error for ${what}`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.match(errors[0], /^01-intro\/01-one\.md: /);
      assert.match(errors[0], message);
      assert.deepEqual(warnings, []);
    });
  }
});

/**
 * A folder of `static/`, with its slash or without. An inline image that names
 * one has an error of its own (`test/cli/validate-empty-image.test.js`); of a
 * link and of an `<img>` it was said that the address has other capitals than
 * the file, or that `static/` has no such file.
 */
describe('validateModules: a site address that names a folder', () => {
  const said = (address, folder, what = 'link to') =>
    `01-intro/01-one.md: broken ${what} "${address}": ${folder} is a folder and ` +
    'no file; write the address of a file in it';

  for (const [what, body, message] of [
    ['a link', '[l](/img/)', said('/img/', 'static/img')],
    ['a link without the slash', '[l](/img)', said('/img', 'static/img')],
    ['a link in a tag', '<a href="/img/">l</a>', said('/img/', 'static/img')],
    [
      'an image in a tag',
      '<img src="/img/" alt="l">',
      said('/img/', 'static/img', 'image'),
    ],
    [
      'a link through @site/',
      '[l](@site/static/img/)',
      said('@site/static/img/', 'static/img in the project'),
    ],
    [
      'a link and an image in a tag',
      '[l](/img/) <img src="/img/" alt="l">',
      said('/img/', 'static/img'),
    ],
  ]) {
    it(`is one error for ${what}`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.deepEqual(errors, [message]);
      assert.deepEqual(warnings, []);
    });
  }

  it('still names the capitals of a folder written in others', (t) => {
    const { errors } = validate(t, '[l](/IMG/)');
    assert.equal(errors.length, 1);
    assert.match(
      errors[0],
      /"\/IMG\/" has other capitals than the name on disk, /,
    );
  });

  it('says nothing of a file in the folder', (t) => {
    assert.deepEqual(validate(t, '[l](/img/logo.png)').errors, []);
  });
});

/**
 * The same address in an HTML tag and behind a reference (defect g of the
 * review of phase 6). Docusaurus bundles neither: it stops the build on such a
 * link to a file, and writes an image in a tag as it is. An image behind a
 * reference is an inline one by then (src/plugins/remark-reference-images.js).
 * Read off builds with `/` and with `/cursus/` as the base address.
 */
describe('validateModules: a site address in HTML or in a reference', () => {
  const reference = (address) => `[l][r]\n\n[r]: ${address}`;
  const image = (address) => `![l][r]\n\n[r]: ${address}`;

  for (const [what, body] of [
    ['a page in a reference', reference('/01-intro/02-other.md')],
    [
      'a page through @site/ in a reference',
      reference('@site/course/01-intro/02-other.md'),
    ],
    ['an image in a reference', image('/img/logo.png')],
    [
      'an image through @site/ in a reference',
      image('@site/static/img/logo.png'),
    ],
    [
      'a file in HTML that opens in a new tab',
      '<a href="/plan.pdf" target="_blank">l</a>',
    ],
    [
      'a web page in HTML that opens in a new tab',
      "<a target='_blank' href='/demo.html'>l</a>",
    ],
  ]) {
    it(`passes ${what}`, (t) => {
      const { errors, warnings, rootOnly } = validate(t, body);
      assert.deepEqual(errors, []);
      assert.equal(warnings.length, 1);
      assert.deepEqual(rootOnly, []);
    });
  }

  it('says nothing about the home page, or a definition nothing uses', (t) => {
    const { errors, warnings, rootOnly } = validate(
      t,
      `<a href="/">l</a>\n\n${reference('/')}\n\n[unused]: /none.pdf`,
    );
    assert.deepEqual([errors, warnings, rootOnly], [[], [], []]);
  });

  for (const [what, body, options] of [
    ['an image in HTML', '<img src="/img/logo.png">'],
    [
      'a link in the HTML of an .mdx page',
      '<a href="/plan.pdf">l</a>',
      { file: '01-one.mdx' },
    ],
    [
      'a link in the HTML of a page read as MDX',
      '<a href="/plan.pdf">l</a>',
      { config: 'title: Test\nmarkdown:\n  mdx: true\n' },
    ],
  ]) {
    it(`warns that ${what} needs a site at its root`, (t) => {
      const { errors, rootOnly } = validate(t, body, options);
      assert.deepEqual(errors, []);
      assert.equal(rootOnly.length, 1);
      assert.match(rootOnly[0], /^01-intro\/01-one\.mdx?: .*\(\/(img|plan)/);
    });
  }

  for (const [what, body, message] of [
    ['a file in HTML', '<a href="/plan.pdf">l</a>', /\[text\]\(\/plan\.pdf\)/],
    [
      'a file in HTML that stays in the tab',
      '<a href="/plan.pdf" target="_self">l</a>',
      /\[text\]\(\/plan\.pdf\)/,
    ],
    [
      'a file in a reference',
      reference('/plan.pdf'),
      /\[text\]\(\/plan\.pdf\)/,
    ],
    [
      'a file in a reference in a table',
      `| a |\n| - |\n| [l][r] |\n\n[r]: /plan.pdf`,
      /\[text\]\(\/plan\.pdf\)/,
    ],
    [
      'a page in HTML',
      '<a href="/01-intro/02-other.md">l</a>',
      /\[text\]\(\/01-intro\/02-other\.md\)/,
    ],
    [
      'a web page in HTML',
      '<a href="/demo.html">l</a>',
      /write \[text\]\(@site\/static\/demo\.html\)/,
    ],
    [
      'a file without an extension in a reference',
      reference('/LICENSE'),
      /write \[text\]\(@site\/static\/LICENSE\)/,
    ],
    [
      '@site/ in HTML',
      '<a href="@site/static/plan.pdf">l</a>',
      /\[text\]\(@site\/static\/plan\.pdf\)/,
    ],
    [
      '@site/ in an image in HTML',
      '<img src="@site/static/img/logo.png">',
      /!\[alt\]\(@site\/static\/img\/logo\.png\)/,
    ],
    [
      '@site/ in a reference',
      reference('@site/static/plan.pdf'),
      /\[text\]\(@site\/static\/plan\.pdf\)/,
    ],
    ['a file nothing has, in HTML', '<a href="/none.pdf">l</a>', /has no none/],
    ['an image nothing has, in HTML', '<img src="/none.png">', /has no none/],
    ['an image nothing has, in a reference', image('/no.png'), /has no no/],
    ['a page nothing has, in a reference', reference('/09.md'), /no page 09/],
    ['a route in HTML', '<a href="/intro/other">l</a>', /the page's file/],
    [
      '@site/ outside the site, in HTML',
      '<a href="@site/evaluations/key.pdf">l</a>',
      /resolves outside course\//,
    ],
  ]) {
    it(`is an error for ${what}`, (t) => {
      const { errors, warnings } = validate(t, body);
      assert.equal(errors.length, 1, errors.join('\n'));
      assert.match(errors[0], /^01-intro\/01-one\.md(?::\d+)?: /);
      assert.match(errors[0], message);
      assert.deepEqual(warnings, []);
    });
  }
});
