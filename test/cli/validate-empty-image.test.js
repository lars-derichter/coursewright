const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');
const { tempDir } = require('../helpers/temp-dir');

/**
 * `![plan]()`: an image with no address, on which the build of the website
 * stops, "Markdown image with empty URL found in source file". Read off builds
 * with Docusaurus 3.10, as is that a link written so, `[plan]()`, passes.
 */

/** What is said of a course with one page, which holds `body`. */
function found(body, page = '01-a/01-one.md', others = {}) {
  const dir = tempDir('cw-empty-image-');
  const files = {
    'course.config.yml': 'title: Test\n',
    [`course/${page}`]: `---\ntitle: One\n---\n\n${body}\n`,
    ...others,
  };
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const courseDir = path.join(dir, 'course');
  return validateModules(scanCourse(courseDir), courseDir, dir);
}

const message = (image, page = '01-a/01-one.md') =>
  `${page}: the image ${image} has no address, and the website build stops ` +
  'on it. Write the address of its file there, or take the image away.';

describe('an image without an address', () => {
  for (const [what, body, image = '![plan]()'] of [
    ['inline', 'See ![plan]().'],
    ['with spaces for one', 'See ![plan](  ).', '![plan]( )'],
    ['with empty angle brackets', 'See ![plan](<>).', '![plan](<>)'],
    ['with a title alone', 'See ![plan](<> "Plan").', '![plan](<> "Plan")'],
    ['in a quote', '> See ![plan]().'],
    ['in a list item', '- One\n- ![plan]()'],
    ['in a table', '| A |\n| --- |\n| ![plan]() |'],
    ['in a link', '[![plan]()](https://example.org)'],
    ['in a file with Windows line ends', 'Text\r\n\r\n![plan]()\r\n'],
  ]) {
    it(`is one error ${what}`, () => {
      assert.deepEqual(found(body).errors, [message(image)]);
    });
  }

  // With the line of the definition, which is where the address belongs.
  for (const [what, body, image] of [
    ['a reference', 'See ![plan][p].\n\n[p]: <>', '![plan][p]'],
    ['a shortcut reference', 'See ![p].\n\n[p]: <>', '![p]'],
    ['a reference beside one inline', 'See ![p]. ![q](<>)\n\n[p]: <>', '![p]'],
  ]) {
    it(`is one error behind ${what}`, () => {
      assert.ok(
        found(body).errors.includes(message(image, '01-a/01-one.md:7')),
        found(body).errors.join('\n'),
      );
    });
  }

  it('is an error on a page of the website alone', () => {
    const page = '01-a/02-two.mdx';
    assert.deepEqual(found('See ![plan]().', page).errors, [
      message('![plan]()', page),
    ]);
  });

  it('is an error for each one', () => {
    assert.deepEqual(found('![a]() and ![b](<>)').errors, [
      message('![a]()'),
      message('![b](<>)'),
    ]);
  });

  for (const [what, body] of [
    ['in a code span', 'Write `![plan]()`.'],
    ['in a fence', '```md\n![plan]()\n```'],
    ['in an indented block of code', 'Text.\n\n    ![plan]()'],
    ['in a comment', '<!-- ![plan]() -->'],
    ['behind an escaped mark', '\\![plan]\\()'],
    ['for a link, which the build passes', 'See [plan]() and [plan](<>).'],
    ['for an image that has one', 'See ![plan](https://example.org/a.png).'],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(found(body).errors, []);
    });
  }
});

/**
 * `![plan](#top)` and `![plan](?x=1)`: the build looks for a file and finds the
 * folder of the page, "EISDIR" or "Can't resolve './'". Read off builds, as is
 * that an `<img>` and a link with such an address pass.
 */
describe('an image with only a fragment or a query for its address', () => {
  const noFile = (address, page = '01-a/01-one.md') =>
    `${page}: the address of an image, "${address}", names no file, and the ` +
    'website build stops on it. Write the address of its file there, or take ' +
    'the image away.';

  for (const [what, body, address, page] of [
    ['a fragment', 'See ![plan](#top).', '#top'],
    ['a fragment without a name', 'See ![plan](#).', '#'],
    ['a query', 'See ![plan](?x=1).', '?x=1'],
    ['a query and a fragment', 'See ![plan](?x#y).', '?x#y'],
    ['angle brackets', 'See ![plan](<#the top>).', '#the top'],
    ['a title', 'See ![plan](#top "Plan").', '#top'],
    ['a reference for its `#`', 'See ![plan](&num;top).', '#top'],
    ['the same twice', '![a](#top) and ![b](#top)', '#top'],
    ['a link around it', '[![plan](#top)](https://example.org)', '#top'],
    ['a page of the website alone', '![plan](#top)', '#top', '01-a/02-two.mdx'],
  ]) {
    it(`is one error with ${what}`, () => {
      assert.deepEqual(found(body, page).errors, [noFile(address, page)]);
    });
  }

  it('is an error with the line of the definition behind a reference', () => {
    assert.deepEqual(found('See ![plan][p].\n\n[p]: #top').errors, [
      noFile('#top', '01-a/01-one.md:7'),
    ]);
  });

  for (const [what, body] of [
    ['for a link', '[a](#top), [b](?x=1) and [c][r]\n\n[r]: #top\n\n## Top'],
    ['for an `<img>`', '<img src="#top" alt="a"> <img src="?x=1" alt="b">'],
    ['in code', '`![plan](#top)`\n\n```md\n![plan](?x=1)\n```'],
    ['in a comment', '<!-- ![plan](#top) -->'],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(found(body).errors, []);
    });
  }
});

/**
 * `![plan](/)` and `![plan](/img/)`: to the build an image in markdown is a
 * file, and the root of the website or a folder of `static/` is none, "EISDIR".
 * Read off builds, as is that an `<img>` with such an address passes.
 */
describe('an image whose address is a folder of the website', () => {
  const STATIC = { 'static/img/logo.png': 'png' };
  const folder = (address, page = '01-a/01-one.md') =>
    `${page}: "${address}" is a folder and no image, and the website build ` +
    'stops on it.';

  for (const [what, body, address] of [
    ['the root', 'See ![plan](/).', '/'],
    ['the root with a fragment', 'See ![plan](/#top).', '/#top'],
    ['a folder of static/', 'See ![plan](/img/).', '/img/'],
    ['one without its slash', 'See ![plan](/img).', '/img'],
    ['one through @site/', '![plan](@site/static/img/)', '@site/static/img/'],
    ['the same twice', '![a](/img/) and ![b](/img/)', '/img/'],
  ]) {
    it(`is one error for ${what}`, () => {
      assert.deepEqual(found(body, undefined, STATIC).errors, [
        folder(address),
      ]);
    });
  }

  it('is an error for the root in a course without static/', () => {
    assert.deepEqual(found('See ![plan](/).').errors, [folder('/')]);
  });

  it('is an error with the line of the definition behind a reference', () => {
    assert.deepEqual(
      found('See ![plan][p].\n\n[p]: /', undefined, STATIC).errors,
      [folder('/', '01-a/01-one.md:7')],
    );
  });

  it('is an error on a page of the website alone', () => {
    const page = '01-a/02-two.mdx';
    assert.deepEqual(found('![plan](/img/)', page, STATIC).errors, [
      folder('/img/', page),
    ]);
  });

  for (const [what, body] of [
    ['for a link to the home page', '[home](/)'],
    ['for an `<img>`', '<img src="/" alt="a">'],
    ['for an image in that folder', '![logo](/img/logo.png)'],
    ['in code', '`![plan](/)`'],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(found(body, undefined, STATIC).errors, []);
    });
  }
});

/**
 * `![plan](02-two.md)`: the build takes the page's file for the image and
 * passes, with a warning in its log that names no page. The website has the
 * source of the page where the image should be and shows none, Canvas gets the
 * address as typed, and a PDF export stops. Read off builds, for an `<img>` too.
 */
describe('an image whose address is a page', () => {
  const TWO = { 'course/01-a/02-two.md': '---\ntitle: Two\n---\n\nTwo.\n' };
  const isPage = (address, page = '01-a/01-one.md') =>
    `${page}: the address of an image, "${address}", is a page and no ` +
    'image: the website and Canvas show no image there, and a PDF export ' +
    `stops on it. Write the address of the image's file, or link to the ` +
    `page, as in [text](${address}).`;
  const ofImages = (body, others = TWO) => {
    const { errors, warnings } = found(body, undefined, others);
    return {
      errors,
      warnings: warnings.filter((line) => line.includes('no image')),
    };
  };

  for (const [what, body, address, line = ''] of [
    ['inline', 'See ![plan](02-two.md).', '02-two.md'],
    ['with a fragment', 'See ![plan](02-two.md#part).', '02-two.md#part'],
    ['twice', '![a](02-two.md) and ![b](02-two.md)', '02-two.md'],
    ['behind a reference', '![plan][p]\n\n[p]: 02-two.md', '02-two.md', ':7'],
    ['in an `<img>`', '<img src="02-two.md" alt="a">', '02-two.md'],
  ]) {
    it(`is one warning and no error ${what}`, () => {
      assert.deepEqual(ofImages(body), {
        errors: [],
        warnings: [isPage(address, `01-a/01-one.md${line}`)],
      });
    });
  }

  it('is a warning for a page of the website alone as well', () => {
    const others = { 'course/01-a/02-two.mdx': TWO['course/01-a/02-two.md'] };
    assert.deepEqual(ofImages('![plan](02-two.mdx)', others).warnings, [
      isPage('02-two.mdx'),
    ]);
  });

  it('stays an error for a page that is not there', () => {
    assert.deepEqual(ofImages('![plan](03-gone.md)'), {
      errors: [
        '01-a/01-one.md: broken image "03-gone.md" (resolved: 01-a/03-gone.md)',
      ],
      warnings: [],
    });
  });

  it('is the warning beside a link to the same page, which is right', () => {
    assert.deepEqual(ofImages('[a](02-two.md) ![b](02-two.md)'), {
      errors: [],
      warnings: [isPage('02-two.md')],
    });
  });

  for (const [what, body] of [
    ['for a link to the page', '[two](02-two.md)'],
    ['in code', '`![plan](02-two.md)`'],
  ]) {
    it(`is nothing ${what}`, () => {
      assert.deepEqual(ofImages(body), { errors: [], warnings: [] });
    });
  }
});
