const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { checkLinks } = require('../../cli/check-links');
const { scanCourse } = require('../../lib/convert/course-scanner');
const { rewriteImagePaths } = require('../../lib/export/preprocess');
const names = require('../../lib/paths/disk-names');
const { createVisibility } = require('../../lib/project/visibility');
const { _validateModules: validateModules } = require('../../cli/validate');
const { cliProject, page } = require('../helpers/cli-project');
const { filesCourse } = require('../helpers/files-course');

/**
 * A file in `_files/` whose name and whose address have an accented letter in
 * another Unicode form. A folder listing in each form is fed to the lookup, so
 * no disk takes part; for the commands `linux` makes this disk as strict as one
 * there: it finds a name in the form it was made with and in no other.
 */

const ONE = 'caf\u00e9';
const LOOSE = 'cafe\u0301';

function linux(t) {
  const lists = (file) => {
    const { dir, base } = path.parse(path.resolve(String(file)));
    if (base === '' || !/[^\0-\x7f]/.test(String(file))) return true;
    let listed;
    try {
      listed = readdirSync(dir);
    } catch {
      return true;
    }
    return listed.includes(base) && lists(dir);
  };
  const { readdirSync, existsSync, statSync, readFileSync } = fs;
  const strict = (original, missing) =>
    function (file, ...rest) {
      if (typeof file !== 'string' || lists(file)) {
        return original.call(fs, file, ...rest);
      }
      return missing(file);
    };
  const refuse = (file) => {
    throw Object.assign(new Error(`ENOENT: ${file}`), { code: 'ENOENT' });
  };
  t.mock.method(
    fs,
    'existsSync',
    strict(existsSync, () => false),
  );
  t.mock.method(fs, 'statSync', strict(statSync, refuse));
  t.mock.method(fs, 'readFileSync', strict(readFileSync, refuse));
}

describe('the lookup of a name on disk', () => {
  for (const listed of [ONE, LOOSE]) {
    for (const asked of [ONE, LOOSE]) {
      it(`finds ${escape(listed)} for ${escape(asked)}, as it is listed`, () => {
        const reader = names.diskNames((dir) =>
          dir === path.resolve('/c') ? ['a.png', listed] : [`${listed}.png`],
        );
        assert.equal(
          reader('/c', `${asked}/${asked}.png`),
          `${listed}/${listed}.png`,
        );
        assert.equal(
          reader('/c', `${asked}/${asked.toUpperCase()}.PNG`),
          `${listed}/${listed}.png`,
        );
      });
    }
  }

  it('gives a name in its own form where a folder has both', () => {
    const reader = names.diskNames(() => [ONE, LOOSE]);
    assert.equal(reader('/c', LOOSE), LOOSE);
    assert.equal(reader('/c', ONE), ONE);
  });

  it('says what is wrong with a spelling the disk does not open', () => {
    for (const [written, onDisk] of [
      [ONE, LOOSE],
      [LOOSE, ONE],
    ]) {
      const said = names.spellingMessage(written, onDisk);
      assert.ok(said.includes('caf\\u00e9'), said);
      assert.ok(said.includes('cafe\\u0301'), said);
    }
    assert.equal(names.spellingMessage(LOOSE, LOOSE), null);
    assert.equal(names.spellingMessage('gone', null), null);
  });

  // git on macOS commits the letter as one character whatever the disk has, so
  // that is the name on the machine that builds the website.
  it('goes by the name git keeps where the disk opens either form', () => {
    assert.equal(names.spellingMessage(ONE, LOOSE, { opens: true }), null);
    assert.match(
      names.spellingMessage(LOOSE, ONE, { opens: true }),
      /Type the accented letters of the address again/,
    );
  });
});

const about = (lines, text) => lines.filter((line) => line.includes(text));

describe('validate, on an address with a loose accent', () => {
  const TREE = {
    'course/01-a/01-one.md': page(
      'One',
      `[a](_files/${LOOSE}.pdf) ![b](_files/${LOOSE}.png) ` +
        `[c](/${LOOSE}.pdf) [d](/01-a/02-${LOOSE}.md)`,
    ),
    [`course/01-a/02-${ONE}.md`]: page('Two'),
    [`course/01-a/_files/${ONE}.pdf`]: 'pdf',
    [`course/01-a/_files/${ONE}.png`]: 'png',
    [`static/${ONE}.pdf`]: 'pdf',
  };
  for (const system of ['this disk', 'a disk like that of Linux']) {
    it(`says the same on ${system}`, (t) => {
      const { dir } = cliProject(t, TREE);
      if (system !== 'this disk') linux(t);
      const course = path.join(dir, 'course');
      const found = validateModules(scanCourse(course), course, dir);
      assert.equal(found.errors.length, 4, found.errors.join('\n'));
      assert.equal(about(found.errors, 'caf\\u00e9').length, 4);
      assert.deepEqual(about(found.errors, 'not found'), []);
      assert.deepEqual(about(found.warnings, 'nothing references'), []);
    });
  }
});

describe('validate, on a file with a loose accent and a typed address', () => {
  const TREE = {
    'course/01-a/01-one.md': page('One', `![b](_files/${ONE}.png)`),
    [`course/01-a/_files/${LOOSE}.png`]: 'png',
  };

  it('is an error where the disk does not open it', (t) => {
    const { dir } = cliProject(t, TREE);
    linux(t);
    const course = path.join(dir, 'course');
    const { errors } = validateModules(scanCourse(course), course, dir);
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /Give the file a name without accents/);
  });

  it('passes where it does', { skip: process.platform !== 'darwin' }, (t) => {
    const { status, output } = cliProject(t, TREE).run('validate');
    assert.equal(status, 0, output);
    assert.doesNotMatch(output, /nothing references/);
  });
});

describe('a file whose address is in the other form, on such a disk', () => {
  for (const [typed, named] of [
    [ONE, LOOSE],
    [LOOSE, ONE],
  ]) {
    const address = `_files/${typed}.png`;
    const file = `01-a/_files/${named}.png`;

    it(`is there for check-links and an export: ${escape(typed)}`, (t) => {
      const { dir } = cliProject(t, {
        'course/01-a/01-one.md': page('One', `![b](${address})`),
        [`course/${file}`]: 'png',
      });
      linux(t);
      const { broken } = checkLinks({ root: dir, roots: ['course'] });
      assert.deepEqual(broken, []);
      const images = new Map();
      rewriteImagePaths(
        `![b](${address})`,
        '01-a/01-one.md',
        path.join(dir, 'course'),
        images,
      );
      assert.deepEqual(
        [...images.values()].map((image) => path.basename(image.file ?? image)),
        [`${named}.png`],
      );
    });

    it(`goes up once, for two pages that differ: ${escape(typed)}`, async (t) => {
      const course = filesCourse(t, {
        '01-a/01-one.md': page('One', `![b](${address})`),
        '01-a/02-two.md': page('Two', `![b](_files/${named}.png)`),
        [file]: 'png',
      });
      linux(t);
      const output = await course.run('push');
      assert.doesNotMatch(output, /not found/);
      assert.deepEqual(course.shown('one'), ['png']);
      assert.deepEqual(course.shown('two'), ['png']);
      assert.equal(Object.keys(course.state().files).length, 1);
      assert.match(await course.run('status'), /Nothing to do/);
    });
  }

  it('stays hidden when its folder lists it in the other form', (t) => {
    const { dir } = cliProject(t, {
      'course/01-a/_category_.json': JSON.stringify({
        customProps: { published: true, unpublished_files: [`${LOOSE}.pdf`] },
      }),
      [`course/01-a/${ONE}.pdf`]: 'pdf',
    });
    const { hidesFile } = createVisibility({
      projectDir: dir,
      courseDir: path.join(dir, 'course'),
    });
    assert.equal(hidesFile(`01-a/${ONE}.pdf`), true);
    assert.equal(hidesFile('01-a/cafe.pdf'), false);
  });
});
