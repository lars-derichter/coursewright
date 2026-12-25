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

function validate(t, body) {
  const dir = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-address-')),
  );
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const page = `---\ntitle: One\n---\n\n${body}\n`;
  for (const [name, text] of Object.entries({
    ...FILES,
    'course/01-intro/01-one.md': page,
  })) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  const course = path.join(dir, 'course');
  const { errors, warnings } = validateModules(scanCourse(course), course, dir);
  return {
    errors,
    warnings: warnings.filter((line) => /website only/.test(line)),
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

  it('names every such address of a page in one warning', (t) => {
    const { warnings } = validate(
      t,
      '![l](/img/logo.png) [p](/plan.pdf) [again](/plan.pdf)',
    );
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /\(\/img\/logo\.png, \/plan\.pdf\)/);
  });

  it('says nothing about the home page, or an address in code', (t) => {
    const { errors, warnings } = validate(t, '[l](/) `![l](/img/none.png)`');
    assert.deepEqual([errors, warnings], [[], []]);
  });

  for (const [what, body, message] of [
    [
      'an image nothing has',
      '![l](/img/none.png)',
      /static\/ has no img\/none\.png/,
    ],
    ['a link nothing has', '[l](/none.pdf)', /static\/ has no none\.pdf/],
    [
      'an image of course/ alone',
      '![l](/_files/shared.png)',
      /static\/ has no/,
    ],
    ['a folder', '![l](/img)', /static\/ has no img/],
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
