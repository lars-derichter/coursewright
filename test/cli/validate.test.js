const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const zlib = require('zlib');

const { scanCourse } = require('../../lib/convert/course-scanner');
const { _validateModules: validateModules } = require('../../cli/validate');

let tmpDir;
let moduleDir;

/**
 * Run validate over the temp course tree.
 */
function run() {
  return validateModules(scanCourse(tmpDir), tmpDir);
}

/**
 * The same in a course that uses Canvas, which its sync state says.
 */
function runOnCanvas() {
  fs.writeFileSync(path.join(tmpDir, '.canvas-sync.json'), '{}');
  return validateModules(scanCourse(tmpDir), tmpDir, tmpDir);
}

/**
 * Write a file inside the module folder, creating parent folders as needed.
 */
function writeItem(relativePath, content) {
  const target = path.join(moduleDir, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

describe('validateModules — a module folder named shared or course-icons', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-test-'));
  });
  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });
  const errorsFor = (folder) => {
    fs.mkdirSync(path.join(tmpDir, folder));
    return run().errors;
  };

  for (const folder of ['shared', 'Shared']) {
    it(`fails ${folder}, whose files meet those of course/_files/`, () => {
      const [error, ...others] = errorsFor(folder);
      assert.match(error, /^shared: .*course\/_files\/.*"01-shared"/i);
      assert.deepEqual(others, []);
    });
  }

  for (const folder of ['course-icons', 'Course-Icons']) {
    it(`fails ${folder}, whose files meet the icons of the callouts`, () => {
      const [error, ...others] = errorsFor(folder);
      assert.match(error, /^course-icons: .*callouts.*"01-course-icons"/i);
      assert.deepEqual(others, []);
    });
  }

  for (const folder of ['01-shared', 'shared-files', 'sharéd', 'icons']) {
    it(`takes ${folder}, which is another folder on Canvas`, () => {
      assert.deepEqual(errorsFor(folder), []);
    });
  }
});

describe('validateModules — file items', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-test-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('accepts a file wrapper whose file_ref exists', () => {
    writeItem('_files/syllabus.pdf', 'binary');
    writeItem(
      '01-syllabus.md',
      '---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/syllabus.pdf\n---\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('reports a file wrapper without a file_ref', () => {
    writeItem(
      '01-syllabus.md',
      '---\ntitle: Syllabus\ncanvas_type: file\n---\n',
    );

    const { errors } = run();
    assert.deepEqual(errors, [
      '01-module/01-syllabus.md: file type requires a file_ref field',
    ]);
  });

  it('reports a file wrapper whose file_ref target is missing', () => {
    writeItem(
      '01-syllabus.md',
      '---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/missing.pdf\n---\n',
    );

    const { errors } = run();
    assert.deepEqual(errors, [
      '01-module/01-syllabus.md: file_ref not found: _files/missing.pdf',
    ]);
  });

  it('resolves file_ref relative to the wrapper, not the course root', () => {
    fs.mkdirSync(path.join(moduleDir, '02-section'), { recursive: true });
    writeItem('02-section/_files/handout.pdf', 'binary');
    writeItem(
      '02-section/01-handout.md',
      '---\ntitle: Handout\ncanvas_type: file\nfile_ref: _files/handout.pdf\n---\n',
    );

    const { errors } = run();
    assert.deepEqual(errors, []);
  });

  it('accepts a file_ref into the shared course/_files/ folder', () => {
    fs.mkdirSync(path.join(tmpDir, '_files'), { recursive: true });
    fs.writeFileSync(path.join(tmpDir, '_files', 'rules.pdf'), 'binary');
    writeItem(
      '01-rules.md',
      '---\ntitle: Rules\ncanvas_type: file\nfile_ref: ../_files/rules.pdf\n---\n',
    );

    assert.deepEqual(run().errors, []);
  });

  describe('assets outside course/', () => {
    let outsideDir;

    beforeEach(() => {
      outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-out-'));
      fs.writeFileSync(path.join(outsideDir, 'answers.pdf'), 'secret');
    });

    afterEach(() => {
      fs.rmSync(outsideDir, { recursive: true, force: true });
    });

    it('reports a file_ref that walks out of the course as an error', () => {
      const ref = path
        .relative(moduleDir, path.join(outsideDir, 'answers.pdf'))
        .split(path.sep)
        .join('/');
      writeItem(
        '01-answers.md',
        `---\ntitle: Answers\ncanvas_type: file\nfile_ref: ${ref}\n---\n`,
      );

      const { errors } = run();
      assert.equal(errors.length, 1);
      assert.match(errors[0], /^01-module\/01-answers\.md: file_ref /);
      assert.match(errors[0], /resolves outside course\//);
    });

    it('reports a file_ref through a symlinked _files folder', () => {
      fs.symlinkSync(outsideDir, path.join(moduleDir, '_files'));
      writeItem(
        '01-answers.md',
        '---\ntitle: Answers\ncanvas_type: file\nfile_ref: _files/answers.pdf\n---\n',
      );

      const { errors } = run();
      assert.equal(errors.length, 1);
      assert.match(errors[0], /file_ref _files\/answers\.pdf resolves outside/);
    });

    it('reports an embedded image that walks out of the course', () => {
      writeItem(
        '01-page.md',
        '---\ntitle: Page\n---\n\n![leak](../../sources/plan.png)\n',
      );

      const { errors } = run();
      assert.equal(errors.length, 1);
      assert.match(
        errors[0],
        /^01-module\/01-page\.md: referenced file \.\.\/\.\.\/sources\/plan\.png resolves outside course\//,
      );
    });

    // A push names it so (`The file ../../sources/plan.pdf resolves outside
    // course/`), and the author looks for what the page says.
    it('names an address that walks out of the course as the page has it', () => {
      writeItem(
        '01-page.md',
        '---\ntitle: Page\n---\n\n[plan](../../sources/my%20plan.pdf?v=2) and\n' +
          '<a href="../.././sources/a.pdf">a</a> and <img src="../../b.png" alt="">\n',
      );

      const { errors } = run();
      assert.deepEqual(
        errors.map((line) => line.replace(/ resolves outside.*$/, '')),
        [
          '01-module/01-page.md: referenced file ../../sources/my%20plan.pdf?v=2',
          '01-module/01-page.md: referenced file ../.././sources/a.pdf',
          '01-module/01-page.md: referenced file ../../b.png',
        ],
      );
    });
  });

  it('reads a backslash in an address as the website does', () => {
    // Before a punctuation mark it is an escape and goes: this is no path out
    // of the course, on Windows either.
    const page = (body) => {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
      return run().errors;
    };
    const missing = (file) =>
      `01-module/01-page.md: referenced file not found: 01-module/${file} ` +
      '(a backslash is part of a name in an address, on every system: write / between folders)';
    for (const body of [
      '![c](..\\..\\outside.png)',
      '[c](..\\..\\outside.png)',
      '![c](<..\\..\\outside.png> "T")',
    ]) {
      assert.deepEqual(page(body), [missing('....\\outside.png')], body);
    }
    // These have the backslashes in the address. To Windows they are a path,
    // to a file that is there in the second row, and to the website none.
    writeItem('_files/there.png', 'binary');
    for (const [file, ...bodies] of [
      [
        '..\\..\\outside.png',
        '![c](..\\\\..\\\\outside.png)',
        '[c](..\\\\..\\\\outside.png)',
        '<img src="..\\..\\outside.png">',
        '![c](..%5C..%5Coutside.png)',
      ],
      [
        '_files\\there.png',
        '![c](_files\\there.png)',
        '[c](_files\\\\there.png)',
        '<img src="_files\\there.png">',
        '<video poster="_files\\there.png"></video>',
        '![c](_files%5Cthere.png)',
      ],
    ]) {
      for (const body of bodies) {
        assert.deepEqual(page(body), [missing(file)], body);
      }
    }
    writeItem('_files/my_plan[1].png', 'binary');
    writeItem('02_next.md', '---\ntitle: Next\n---\n\nText.\n');
    assert.deepEqual(
      page('![p](_files/my\\_plan\\[1\\].png) and [next](02\\_next.md)'),
      [],
    );
    assert.deepEqual(page('[gone](03\\_next.md)'), [
      '01-module/01-page.md: broken link to "03_next.md" (resolved: 01-module/03_next.md)',
    ]);
  });

  it('reads parentheses and an entity in an address as the website does', () => {
    // A browser calls a second download `plan(1).pdf`.
    const page = (body) => {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
      return run().errors;
    };
    writeItem('_files/a(1).png', 'binary');
    writeItem('_files/b&c.pdf', 'binary');
    writeItem('02-next(1).md', '---\ntitle: Next\n---\n\nText.\n');
    assert.deepEqual(
      page(
        '![a](_files/a(1).png) ![a](<_files/a(1).png>) ![a](_files/a\\(1\\).png) ' +
          '![a](_files/a&#40;1&#41;.png "T") [b](_files/b&amp;c.pdf) [next](02-next(1).md)',
      ),
      [],
    );
    assert.deepEqual(page('![a](_files/a(2).png) and [next](03-next(1).md)'), [
      '01-module/01-page.md: broken link to "03-next(1).md" (resolved: 01-module/03-next(1).md)',
      '01-module/01-page.md: referenced file not found: 01-module/_files/a(2).png',
    ]);
  });

  it('reads the address behind a text with brackets in it', () => {
    writeItem('_files/a.png', 'binary');
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\n[see [1] here](_files/a.pdf) and [see [2]](02-gone.md)\n\n' +
        '[![a](_files/a.png)](_files/b.pdf)\n',
    );
    assert.deepEqual(run().errors, [
      '01-module/01-page.md: broken link to "02-gone.md" (resolved: 01-module/02-gone.md)',
      '01-module/01-page.md: referenced file not found: 01-module/_files/a.pdf',
      '01-module/01-page.md: referenced file not found: 01-module/_files/b.pdf',
    ]);
  });

  it('skips raw binaries dropped in a module folder', () => {
    writeItem('slides.pptx', 'binary');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('accepts canvas_type: discussion as a known type', () => {
    writeItem(
      '01-debate.md',
      '---\ntitle: Week 1 debate\ncanvas_type: discussion\n---\n\nSay something.\n',
    );

    const { errors } = run();
    assert.deepEqual(errors, []);
  });

  it('accepts canvas_type: file as a known type', () => {
    writeItem('_files/syllabus.pdf', 'binary');
    writeItem(
      '01-syllabus.md',
      '---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/syllabus.pdf\n---\n',
    );

    const { errors } = run();
    assert.equal(
      errors.some((e) => e.includes('unknown canvas_type')),
      false,
    );
  });

  it('still reports an unknown canvas_type', () => {
    writeItem(
      '01-mystery.md',
      '---\ntitle: Mystery\ncanvas_type: announcement\n---\n',
    );

    const { errors } = run();
    assert.equal(errors.length, 1);
    assert.match(
      errors[0],
      /^01-module\/01-mystery\.md: unknown canvas_type "announcement" \(expected: /,
    );
  });

  it('validates a file wrapper like any other item', () => {
    writeItem('_files/syllabus.pdf', 'binary');
    writeItem(
      'syllabus.md',
      '---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/syllabus.pdf\n---\n\nSee [the intro](./99-nope.md).\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(warnings, [
      '01-module/syllabus.md: filename should start with a two-digit prefix',
    ]);
    assert.equal(errors.length, 1);
    assert.match(errors[0], /broken link to "\.\/99-nope\.md"/);
  });
});

describe('validateModules — internal links', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-links-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // Only broken links were pinned here, and a check that reports every link
  // broken passes that. The resolved target is built with `path.posix` and
  // matched against the set of scanned item paths, so the two agree only while
  // the scanner hands over forward slashes: a native `01-module\02-next.md` in
  // the set is a string no resolved target can equal.
  it('says nothing about links to items that exist', () => {
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\nSee [next](./02-next.md) and [deep](03-sub/01-deep.md).\n',
    );
    writeItem('02-next.md', '---\ntitle: Next\n---\n');
    writeItem(
      '03-sub/01-deep.md',
      '---\ntitle: Deep\n---\n\nBack to [the page](../01-page.md).\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('checks a link with a fragment, which it used to skip', () => {
    // `.md` was tested before the fragment came off, so `page.md#section`
    // never reached the check.
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\n[ok](02-next.md#intro) and [gone](99-gone.md#intro).\n',
    );
    writeItem('02-next.md', '---\ntitle: Next\n---\n');
    const { errors } = run();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /broken link to "99-gone\.md#intro"/);
  });

  it('decodes %20 before it looks for the item', () => {
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\n[next](02%20next.md) and [same](<02 next.md> "Title").\n',
    );
    writeItem('02 next.md', '---\ntitle: Next\n---\n');
    const { errors } = run();
    assert.deepEqual(errors, []);
  });

  it('reads an angle-bracketed destination with a space whole', () => {
    writeItem('01-page.md', '---\ntitle: Page\n---\n\n[gone](<99 gone.md>)\n');
    const { errors } = run();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /broken link to "99 gone\.md"/);
  });

  it('reports a malformed escape as one error instead of throwing', () => {
    writeItem('01-page.md', '---\ntitle: Page\n---\n\n[odd](50%.md)\n');
    const { errors } = run();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /malformed link "50%\.md"/);
  });
});

describe('validateModules — a level-1 heading in the body', () => {
  const WARNING =
    '01-module/01-page.md: the body opens with a level-1 heading, "# Page". ' +
    'The frontmatter title is already the heading of the page: Canvas and ' +
    'every export show this line as a second heading below it, and the ' +
    'website shows it in place of the title. Remove it and open the first ' +
    'section with ##.';

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-h1-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Write a page whose body is `body`. */
  function writePage(body) {
    writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
  }

  it('warns about a body that opens with an H1', () => {
    writePage('# Page\n\nSome text.');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, [WARNING]);
  });

  it('still warns when blank lines come first', () => {
    writePage('\n\n   \n\n# Page\n\nSome text.');

    const { warnings } = run();
    assert.deepEqual(warnings, [WARNING]);
  });

  it('warns about an H1 with a line of = under it', () => {
    for (const underline of ['====', '  =  ']) {
      writePage(`Page\n${underline}\n\nSome text.`);
      const { errors, warnings } = run();
      assert.deepEqual(errors, []);
      assert.deepEqual(warnings, [
        WARNING.replace('"# Page"', '"Page" with a line of = under it'),
      ]);
    }
    for (const body of ['Page\n----', 'Page\n\n====', '    Page\n    ====']) {
      writePage(`${body}\n\nSome text.`);
      assert.deepEqual(run().warnings, []);
    }
  });

  it('says nothing about a body that opens with an H2', () => {
    writePage('## Section\n\nSome text.');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('ignores an H1 inside a fence that opens the body', () => {
    // The fence opener is the first non-blank line, so the heading inside it
    // is never the line that gets read.
    writePage('```markdown\n# Example\n```\n\nSome text.');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('says nothing about an H1 further down the page', () => {
    // Deliberate: the check is about the doubled title at the top of the page,
    // not about every H1 in the file.
    writePage('Some text.\n\n# Later heading\n\nMore text.');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('keeps the H1 warning out of the exit-code path', () => {
    // Warnings never fail validate; only errors do. A doubled title is ugly,
    // not broken: the page renders and pushes either way.
    writePage('# Page\n\nSome text.');

    const { errors } = run();
    assert.deepEqual(errors, []);
  });
});

describe('validateModules — a tag that is no HTML element', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-tags-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Write a page whose body is `body`, starting on line 5 of the file. */
  function writePage(body) {
    writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
  }

  it('warns about List<String> outside code, naming file, line and remedy', () => {
    writePage('Intro.\n\nUse a List<String> here.');
    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0],
      /^01-module\/01-page\.md:7: <String> reads as an HTML tag that does not exist/,
    );
    assert.match(warnings[0], /backticks \(`List<String>`\)/);
  });

  it('says nothing about the same text in code, or about real HTML', () => {
    writePage(
      [
        'Use a `List<String>` here, and <br> or <kbd>Ctrl</kbd>.',
        '',
        '```java',
        'List<String> names;',
        '```',
        '',
        '    Map<String> indented;',
        '',
        '<!-- List<String> in a comment -->',
        '',
        '<details>',
        '<summary>More</summary>',
        '',
        'A <my-widget> custom element and Map<String, Integer> as text.',
        '',
        '</details>',
      ].join('\n'),
    );
    const { warnings } = run();
    assert.deepEqual(warnings, []);
  });

  it('says nothing about the elements of an inline SVG or MathML formula', () => {
    writePage(
      [
        '<svg viewBox="0 0 10 10"><defs><linearGradient id="g">',
        '<stop offset="0"/></linearGradient></defs><g><circle r="4"/>',
        '<path d="M0 0"/><text>A<tspan>b</tspan></text></g></svg>',
        '',
        '<math><mrow><mi>x</mi><mo>=</mo><mfrac><mn>1</mn><mn>2</mn></mfrac>',
        '</mrow></math>',
      ].join('\n'),
    );
    assert.deepEqual(run().warnings, []);
  });

  it('says nothing in a course that reads .md as MDX, where a tag is a component', () => {
    // There the build itself stops on a tag that is neither HTML nor a
    // component, and `<Tabs>` is how a component is written.
    const {
      _clearCache: clearConfigCache,
    } = require('../../lib/config/course-config');
    writePage('<Tabs>\n\nUse a List<String> here.\n\n</Tabs>');
    const validate = () =>
      validateModules(scanCourse(tmpDir), tmpDir, tmpDir).warnings;
    try {
      fs.writeFileSync(
        path.join(tmpDir, 'course.config.yml'),
        'markdown:\n  mdx: true\n',
      );
      clearConfigCache();
      assert.deepEqual(validate(), []);
      fs.writeFileSync(path.join(tmpDir, 'course.config.yml'), 'title: T\n');
      clearConfigCache();
      assert.equal(validate().length, 3);
    } finally {
      clearConfigCache();
    }
  });

  it('finds the tag in a table cell, a list item and a blockquote', () => {
    writePage(
      [
        '| a | b |',
        '| - | - |',
        '| Set<Item> | x |',
        '',
        '- an Optional<T>',
        '',
        '> a Box<Value>',
      ].join('\n'),
    );
    const lines = run().warnings.map((w) => w.split(' ')[0]);
    assert.deepEqual(lines, [
      '01-module/01-page.md:7:',
      '01-module/01-page.md:9:',
      '01-module/01-page.md:11:',
    ]);
  });
});

describe('validateModules — footnotes', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-footnotes-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('says a footnote shows on the site and in exports only', () => {
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\nA claim.[^1]\n\n[^1]: The source.\n',
    );
    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0],
      /^01-module\/01-page\.md:7: footnotes show on the website and in PDF and Word exports only\. On Canvas/,
    );
  });

  it('says the same and no more of a footnote of one word', () => {
    // It read as the definition of a link to `Note.`, a page that is not there.
    for (const note of ['Note.', 'plan.pdf', '02-other.md', '_files/a.png']) {
      writeItem(
        '01-page.md',
        `---\ntitle: Page\n---\n\nA claim.[^1]\n\n[^1]: ${note}\n`,
      );
      const { errors, warnings } = runOnCanvas();
      assert.deepEqual(errors, [], note);
      assert.equal(warnings.length, 1, warnings.join('\n'));
      assert.match(warnings[0], /^01-module\/01-page\.md:7: footnotes show on/);
    }
  });

  it('says it of a footnote in a quote and in a list item', () => {
    // The website shows a note from there as from the margin.
    for (const [body, line] of [
      ['> A claim.[^1]\n>\n> [^1]: The source.', 7],
      ['> > A claim.[^1]\n> >\n> > [^1]: The source.', 7],
      ['- A claim.[^1]\n\n  [^1]: The source.', 7],
      ['1.  A claim.[^1]\n\n    [^1]: The source.', 7],
      ['>[^1]: The source.\n\nA claim.[^1]', 5],
    ]) {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
      const { warnings } = runOnCanvas();
      assert.equal(warnings.length, 1, body);
      assert.ok(
        warnings[0].startsWith(`01-module/01-page.md:${line}: footnotes show`),
        warnings[0],
      );
    }
  });

  it('says nothing about one in code that is indented, in a quote too', () => {
    for (const body of [
      'Text.\n\n    [^1]: The source.',
      '> Text.\n>\n>     [^1]: The source.',
      '> ```\n> [^1]: The source.\n> ```',
    ]) {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
      assert.deepEqual(runOnCanvas().warnings, [], body);
    }
  });

  it('says nothing about a footnote in a code example', () => {
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\n```md\nA claim.[^1]\n\n[^1]: The source.\n```\n',
    );
    assert.deepEqual(runOnCanvas().warnings, []);
  });

  it('says nothing about one in a comment or in a block of HTML', () => {
    for (const body of [
      '<!--\nA claim.[^1]\n\n[^1]: The source.\n-->',
      '<!-- A claim.[^1]\n[^1]: Source. -->',
      '<div>\n[^1]: The source.\n</div>',
    ]) {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\nText.\n\n${body}\n`);
      assert.deepEqual(runOnCanvas().warnings, [], body);
    }
  });

  it('says it of one below a comment that ends with its quote or its list', () => {
    // Nothing closes these, and the website shows the note in each.
    for (const [body, line] of [
      ['> A claim.[^1]\n<!-- later\n\n[^1]: The source.', 8],
      ['> A claim.[^1]\n<!-- later\nmore\n\n[^1]: The source.', 9],
      ['> A claim.[^1]\n> <!-- later\n\n[^1]: The source.', 8],
      ['> A claim.[^1]\n>\n> <!-- later\n\n[^1]: The source.', 9],
      ['- A claim.[^1]\n  <!-- later\n\n[^1]: The source.', 8],
      ['- A claim.[^1]\n\n  <!-- later\n\n[^1]: The source.', 9],
    ]) {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
      const { warnings } = runOnCanvas();
      // The comment has a line of its own, about what it hides.
      assert.equal(warnings.length, 2, body);
      assert.match(warnings[0], /nothing closes the comment that starts here/);
      assert.ok(
        warnings[1].startsWith(`01-module/01-page.md:${line}: footnotes show`),
        warnings[1],
      );
    }
  });

  it('says nothing about one that such a comment hides', () => {
    for (const body of [
      'A claim.[^1]\n\n<!-- later\n\n[^1]: The source.',
      '> A claim.[^1]\n\n<!-- later\n\n[^1]: The source.',
      '> A claim.[^1]\n>\n> <!-- later\n> [^1]: The source.',
      '- A claim.[^1]\n\n  <!-- later\n\n  [^1]: The source.',
    ]) {
      writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
      const { warnings } = runOnCanvas();
      assert.equal(warnings.length, 1, body);
      assert.match(warnings[0], /nothing closes the comment that starts here/);
    }
  });

  it('gives the line of the first one that shows, below a comment', () => {
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\n<!--\n[^1]: Old.\n-->\n\nA claim.[^1]\n\n[^1]: The source.\n',
    );
    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^01-module\/01-page\.md:11: footnotes show on/);
  });
});

describe('validateModules — raw HTML file references', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-rawhtml-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.mkdirSync(path.join(moduleDir, '_files'), { recursive: true });
    // Distinct bytes, and one page referencing both inline, so the _files
    // folder checks stay quiet and these tests stay about syntax alone.
    fs.writeFileSync(
      path.join(moduleDir, '_files', 'diagram.png'),
      'png bytes',
    );
    fs.writeFileSync(
      path.join(moduleDir, '_files', 'handout.pdf'),
      'pdf bytes',
    );
    writeItem(
      '00-refs.md',
      '---\ntitle: Refs\n---\n\n![D](./_files/diagram.png)\n\n[H](./_files/handout.pdf)\n',
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Write a page whose body is `body`. */
  function writePage(body) {
    writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
  }

  /** Put files that play in the `_files/` of the page. */
  function writePlayed(...names) {
    for (const name of names) {
      fs.writeFileSync(path.join(moduleDir, '_files', name), name);
    }
  }

  it('takes an image and a link written as HTML for what they are', () => {
    writePage(
      '<img src="_files/diagram.png" alt="Diagram">\n\n' +
        '<a href="_files/handout.pdf">Handout</a> <a href="00-refs.md#a">Refs</a>',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('names the ones that lead nowhere', () => {
    writePage(
      '<img src="_files/gone.png">\n\n<a href="../../sources/key.pdf">Key</a> ' +
        '<a href="09-gone.md">Gone</a> <a href="/route.md">Route</a>',
    );

    const { errors } = runOnCanvas();
    assert.equal(errors.length, 4, errors.join('\n'));
    assert.match(errors[0], /broken link to "\/route\.md"/);
    assert.match(errors[1], /broken link to "09-gone\.md"/);
    assert.match(errors[2], /not found: 01-module\/_files\/gone\.png/);
    assert.match(errors[3], /sources\/key\.pdf/);
  });

  it('warns about a player written as a raw HTML tag', () => {
    writePlayed('clip.mp4');
    writePage('<video src="_files/clip.mp4"></video>');

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0],
      /^01-module\/01-page\.md: raw HTML <video src="_files\/clip\.mp4"> will not sync\./,
    );
    assert.match(warnings[0], /\[text\]\(_files\/clip\.mp4\)/);
  });

  it('says nothing about the same references in markdown syntax', () => {
    writePage(
      '![Diagram](_files/diagram.png)\n\n[Handout](_files/handout.pdf)\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('ignores a raw HTML example inside a fence or a code span', () => {
    writePage(
      '```html\n<video src="_files/diagram.png">\n<img src="_files/gone.png">\n```\n\n' +
        'Avoid `<a href="_files/gone.pdf">Handout</a>` in a page.\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('reports each distinct raw HTML reference once', () => {
    writePage(
      '<embed src="_files/diagram.png">\n\n<embed src="_files/diagram.png">\n\n' +
        "<object data='_files/handout.pdf'></object>\n",
    );

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /<embed src="_files\/diagram\.png">/);
    assert.match(warnings[1], /<object data="_files\/handout\.pdf">/);
  });

  it('leaves an absolute URL that happens to contain _files/ alone', () => {
    writePage('<img src="https://example.org/_files/diagram.png">');

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('does not mistake a data- attribute for src', () => {
    writePage('<div data-src="_files/diagram.png"></div>');

    const { warnings } = runOnCanvas();
    assert.deepEqual(warnings, []);
  });

  it('keeps the raw HTML warning out of the exit-code path', () => {
    // Warnings never fail validate; only errors do. This one is a warning
    // because the page still renders locally and pushes without crashing.
    writePage('<embed src="_files/diagram.png">');

    const { errors } = runOnCanvas();
    assert.deepEqual(errors, []);
  });

  it('warns about every tag that plays or frames a file', () => {
    writePlayed('clip.mp4', 'track.mp3', 'clip.webm');
    writePage(
      '<video src="_files/clip.mp4" controls></video>\n\n' +
        '<audio src="_files/track.mp3"></audio>\n\n' +
        '<iframe src="_files/slides.html"></iframe>\n\n' +
        '<embed src="_files/model.svg">\n\n' +
        '<object data="_files/handout.pdf"></object>\n\n' +
        '<video controls><source src="_files/clip.webm" type="video/webm"></video>\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(
      warnings.map((w) => w.replace(/^.*raw HTML (<[^>]+>).*$/s, '$1')),
      [
        '<video src="_files/clip.mp4">',
        '<audio src="_files/track.mp3">',
        '<iframe src="_files/slides.html">',
        '<embed src="_files/model.svg">',
        '<object data="_files/handout.pdf">',
        '<source src="_files/clip.webm">',
      ],
    );
  });

  it('reports each distinct embed reference once, per tag and attribute', () => {
    writePage(
      '<video src="_files/clip.mp4"></video>\n\n' +
        '<video src="_files/clip.mp4"></video>\n\n' +
        '<audio src="_files/clip.mp4"></audio>\n',
    );

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /<video src="_files\/clip\.mp4">/);
    assert.match(warnings[1], /<audio src="_files\/clip\.mp4">/);
  });

  it('points a non-image embed at a markdown link', () => {
    writePage('<video src="_files/clip.mp4"></video>');

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0],
      /Write it as \[text\]\(_files\/clip\.mp4\) instead\.$/,
    );
  });

  it('leaves an absolute URL on an embed tag alone', () => {
    writePage(
      '<video src="https://example.org/_files/clip.mp4"></video>\n\n' +
        '<object data="/_files/handout.pdf"></object>\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('ignores an embed tag inside a fence or a code span', () => {
    writePage(
      '```html\n<video src="_files/clip.mp4"></video>\n```\n\n' +
        'Avoid `<object data="_files/handout.pdf"></object>` in a page.\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('does not mistake a data- attribute for data', () => {
    writePage('<object data-src="_files/handout.pdf"></object>');

    const { warnings } = runOnCanvas();
    assert.deepEqual(warnings, []);
  });

  it('checks a srcset as it does a src', () => {
    writePage(
      '<img srcset="_files/diagram.png 1x, _files/diagram@2x.png 2x" alt="D">\n',
    );

    const { errors } = runOnCanvas();
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /_files\/diagram@2x\.png/);
  });

  it('checks a <source srcset> and a poster as it does an <img src>', () => {
    writePage(
      '<picture>\n<source srcset="_files/diagram.png, _files/wide.png 2x">\n<img src="_files/diagram.png" alt="D">\n</picture>\n\n' +
        '<video poster="_files/still%20one.png" src="https://example.org/clip.mp4"></video>\n\n' +
        '<video poster="../../../sources/a.png"></video> <video poster="_files/100%.png"></video>\n\n' +
        '<video poster="https://example.org/a.png"></video> `<video poster="gone.png">`\n',
    );
    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(warnings, []);
    assert.deepEqual(
      errors.map((line) => line.replace(/^01-module\/01-page\.md: /, '')),
      [
        'malformed link "_files/100%.png" (a % escape that does not decode; write the sign % itself as %25)',
        'referenced file not found: 01-module/_files/wide.png',
        'referenced file not found: 01-module/_files/still one.png',
        "referenced file ../../../sources/a.png resolves outside course/, and only files under course/ are published. Move the file under course/_files/ (shared) or the module's own _files/ folder and point the reference there.",
      ],
    );
  });

  it('checks what plays as it does an <img src>', () => {
    writePage(
      '<video src="_files/diagram.png"></video> <video src="clip.mp4#t=1"></video>\n\n' +
        '<audio>\n<source src="talk%20one.mp3">\n</audio>\n\n<audio src="talk.ogg"></audio>\n\n' +
        '<video src="https://example.org/clip.mp4">\n<track src="en.vtt">\n</video>\n\n' +
        '<video src="/v.mp4"></video> <iframe src="gone.html"></iframe> `<video src="gone.mp4">`\n',
    );
    const { errors } = runOnCanvas();
    assert.deepEqual(
      errors.map((line) => line.replace(/^01-module\/01-page\.md: /, '')),
      [
        'referenced file not found: 01-module/clip.mp4',
        'referenced file not found: 01-module/talk one.mp3',
        'referenced file not found: 01-module/talk.ogg',
        'referenced file not found: 01-module/en.vtt',
      ],
    );
  });

  it('leaves a poster unwarned', () => {
    // It is as dead on Canvas as everything this warns about, and out of the
    // checked set on purpose (see the table in cli/validate.js and the bullet
    // in docs/limitations.md).
    writePage(
      '<video poster="_files/diagram.png" src="https://example.org/clip.mp4"></video>\n',
    );

    const { warnings } = runOnCanvas();
    assert.deepEqual(warnings, []);
  });

  it('keeps the embed-tag warning out of the exit-code path', () => {
    writePlayed('clip.mp4');
    writePage('<video src="_files/clip.mp4"></video>');

    const { errors } = runOnCanvas();
    assert.deepEqual(errors, []);
  });
});

describe('validateModules — reference-style file references', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-refstyle-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
    fs.mkdirSync(path.join(moduleDir, '_files'), { recursive: true });
    // Distinct bytes, and one page referencing both inline, so the _files
    // folder checks stay quiet and these tests stay about syntax alone.
    fs.writeFileSync(
      path.join(moduleDir, '_files', 'diagram.png'),
      'png bytes',
    );
    fs.writeFileSync(
      path.join(moduleDir, '_files', 'handout.pdf'),
      'pdf bytes',
    );
    // Two files without an extension: a link behind a reference to one is no
    // error, as it is to a file with one.
    fs.writeFileSync(path.join(moduleDir, '_files', 'LICENCE'), 'licence');
    fs.writeFileSync(path.join(moduleDir, '_files', 'Makefile'), 'all:');
    writeItem(
      '00-refs.md',
      '---\ntitle: Refs\n---\n\n![D](./_files/diagram.png)\n\n[H](./_files/handout.pdf)\n\n' +
        '[L](./_files/LICENCE)\n\n[M](./_files/Makefile)\n',
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Write a page whose body is `body`. */
  function writePage(body) {
    writeItem('01-page.md', `---\ntitle: Page\n---\n\n${body}\n`);
  }

  it('is an error when the definition leads out of course/', () => {
    // C-26: the site build refuses it too (remark-course-boundary).
    writePage('See [the key][k].\n\n[k]: ../../evaluations/key.pdf');

    const { errors } = runOnCanvas();
    assert.equal(errors.length, 1);
    assert.match(
      errors[0],
      /^01-module\/01-page\.md:7: reference-style definition \.\.\/\.\.\/evaluations\/key\.pdf resolves outside course\//,
    );
  });

  it('says nothing about an image written reference-style, which a push sends', () => {
    // Read off a push to the fake Canvas: the file goes up and the image gets
    // its address there, as for an inline one.
    writePage('![Diagram][d]\n\nCollapsed: ![d][]\n\n[d]: _files/diagram.png');

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('says nothing about a definition that nothing uses', () => {
    // Nothing of it reaches Canvas, so nothing is dead there.
    writePage('Text.\n\n[d]: _files/diagram.png\n[h]: _files/handout.pdf');

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('leaves a link to a file with an extension to the error it has', () => {
    writePage('See [the handout][h].\n\n[h]: _files/handout.pdf');

    const { errors, warnings } = runOnCanvas();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /broken link to "_files\/handout\.pdf"/);
    assert.deepEqual(warnings, []);
  });

  it('warns about a link written reference-style that is no error', () => {
    writePage('See [the licence][l].\n\n[l]: _files/LICENCE');

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(
      warnings[0],
      /^01-module\/01-page\.md: reference-style definition \[l\]: _files\/LICENCE will not sync\./,
    );
    assert.match(warnings[0], /\[text\]\(_files\/LICENCE\)/);
    assert.doesNotMatch(warnings[0], /!\[alt\]/);
    // Read off a push to the fake Canvas: nothing is uploaded for the link, and
    // it gets the address of a file that is there for an inline one.
    assert.match(
      warnings[0],
      /Push uploads the file of a link that is written inline, so the link that takes its address from this one reaches Canvas as a dead relative path, unless its file is there already for another one\./,
    );
  });

  it('warns once per definition, not once per reference to it', () => {
    writePage(
      '[Licence][l]\n\nAnd again: [Licence][l]\n\nCollapsed: [l][]\n\n' +
        'Shortcut: [l]\n\nAnd [the makefile][m].\n\n' +
        '[l]: _files/LICENCE\n[m]: _files/Makefile',
    );

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /\[l\]: _files\/LICENCE/);
    assert.match(warnings[1], /\[m\]: _files\/Makefile/);
  });

  it('quotes the label as the author spelled it', () => {
    writePage('[Licence][Big Label]\n\n[Big Label]: _files/LICENCE');

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /definition \[Big Label\]: _files\/LICENCE/);
  });

  it('reads an angle-bracketed destination and a title on the next line', () => {
    writePage('[Licence][l]\n\n[l]: <_files/LICENCE>\n   "The licence"');

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /definition \[l\]: _files\/LICENCE will not/);
  });

  it('finds a definition nested in a blockquote or a list item', () => {
    // CommonMark resolves a reference through either of these, so a push turns
    // them into the same dead relative path a top-level definition would.
    writePage(
      '[Licence][l] and [the makefile][m].\n\n' +
        '> [l]: _files/LICENCE\n\n- item\n\n  [m]: _files/Makefile',
    );

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /\[l\]: _files\/LICENCE/);
    assert.match(warnings[1], /\[m\]: _files\/Makefile/);
  });

  it('says nothing about the same reference in inline syntax', () => {
    writePage(
      '![Diagram](_files/diagram.png)\n\n[Handout](_files/handout.pdf)\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('leaves an absolute destination alone', () => {
    writePage(
      '![Diagram][d]\n\n[d]: https://example.org/_files/diagram.png\n' +
        '[h]: /_files/handout.pdf',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('ignores a definition inside a fence, a code span or an indented block', () => {
    writePage(
      '```markdown\n[d]: _files/diagram.png\n```\n\n' +
        'Avoid `[d]: _files/diagram.png` at the bottom.\n\n' +
        '    [d]: _files/diagram.png\n',
    );

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('does not mistake a definition-shaped line inside a paragraph for one', () => {
    // A definition cannot interrupt a paragraph, so this is prose that happens
    // to look like one and resolves no reference at all.
    writePage('Some text\n[d]: _files/diagram.png');

    const { warnings } = runOnCanvas();
    assert.deepEqual(warnings, []);
  });

  it('leaves a definition that points outside _files/ alone', () => {
    writePage('[d]: ./02-other.md\n[e]: ../01-module/notes.txt');

    const { warnings } = runOnCanvas();
    assert.deepEqual(warnings, []);
  });

  it('keeps the reference-style warning out of the exit-code path', () => {
    // Warnings never fail validate; only errors do. The page still renders
    // locally and still pushes, it just loses the file on the way.
    writePage('[Licence][l]\n\n[l]: _files/LICENCE');

    const { errors, warnings } = runOnCanvas();
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
  });
});

describe('validateModules — the _files folders', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-files-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Write a file anywhere under the course root. */
  function write(relativePath, content) {
    const target = path.join(tmpDir, relativePath);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }

  it('says nothing about a shared file referenced across modules', () => {
    write('_files/logo.png', 'the one logo');
    write(
      '01-module/01-page.md',
      '---\ntitle: Page\n---\n\n![Logo](../_files/logo.png)\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('warns once about byte-identical copies, naming every path', () => {
    write('01-module/_files/logo.png', 'same bytes');
    write('02-module/_files/emblem.png', 'same bytes');
    write(
      '01-module/01-page.md',
      '---\ntitle: Page\n---\n\n![Logo](./_files/logo.png)\n',
    );
    write(
      '02-module/01-page.md',
      '---\ntitle: Page\n---\n\n![Emblem](./_files/emblem.png)\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, [
      '01-module/_files/logo.png: byte-identical to 02-module/_files/emblem.png. One shared copy under course/_files/ can serve every module.',
    ]);
  });

  it('warns about a binary nothing references', () => {
    write('01-module/_files/leftover.svg', 'stray icon');
    write('01-module/01-page.md', '---\ntitle: Page\n---\n\nNo images.\n');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, [
      '01-module/_files/leftover.svg: nothing references this file. It is never synced, exported or shown; reference it or delete it.',
    ]);
  });

  it('counts a file_ref as a reference', () => {
    write('01-module/_files/syllabus.pdf', 'binary');
    write(
      '01-module/01-syllabus.md',
      '---\ntitle: Syllabus\ncanvas_type: file\nfile_ref: _files/syllabus.pdf\n---\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('counts a player written as HTML, and leaves that to its own warning', () => {
    // The tag already gets a warning of its own; the basename fallback keeps
    // the same file from also being reported as an orphan.
    write('01-module/_files/diagram.png', 'binary');
    write(
      '01-module/01-page.md',
      '---\ntitle: Page\n---\n\n<embed src="_files/diagram.png">\n',
    );

    const { warnings } = runOnCanvas();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /raw HTML/);
  });

  it('counts a reference from loose markdown outside any module', () => {
    // course/index.md is not a scanned item, but an image it embeds is still
    // shown on the site's landing page — that file is no orphan.
    write('_files/hero.png', 'binary');
    write('index.md', '# Course\n\n![Hero](_files/hero.png)\n');
    write('01-module/01-page.md', '---\ntitle: Page\n---\n\nText.\n');

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('ignores dotfiles in a _files folder', () => {
    write('01-module/_files/.DS_Store', 'finder litter');
    write('01-module/_files/photo.png', 'binary');
    write(
      '01-module/01-page.md',
      '---\ntitle: Page\n---\n\n![Photo](./_files/photo.png)\n',
    );

    const { errors, warnings } = run();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });
});

describe('validateModules — what an SVG links to', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-svg-'));
    moduleDir = path.join(tmpDir, '01-module');
    writeItem(
      '01-page.md',
      '---\ntitle: Page\n---\n\n![Drawing](_files/drawing.svg)\n',
    );
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const drawing = (...addresses) =>
    '<svg xmlns="http://www.w3.org/2000/svg">' +
    addresses.map((address) => `<image href="${address}"/>`).join('') +
    '</svg>';

  it('warns about a path on the computer of whoever drew it', () => {
    writeItem(
      '_files/drawing.svg',
      drawing('photo.png', '/Users/someone/photo.png', 'file:///b.png'),
    );
    assert.deepEqual(run(), {
      errors: [],
      warnings: [
        '01-module/_files/drawing.svg: the drawing links to /Users/someone/photo.png, a path on your computer. What is there is shown nowhere, not on the website, on Canvas or in an export, and the path is published with the drawing. Embed the picture in the SVG, or save the drawing as a PNG.',
      ],
    });
  });

  it('warns about a path that leads out of course/', () => {
    writeItem('_files/drawing.svg', drawing('../../../sources/photo.png'));
    assert.deepEqual(run().warnings, [
      '01-module/_files/drawing.svg: the drawing links to ../../../sources/photo.png, a path that leads out of course/. What is there is shown nowhere, not on the website, on Canvas or in an export, and the path is published with the drawing. Embed the picture in the SVG, or save the drawing as a PNG.',
    ]);
  });

  it('warns about a style sheet on the computer of whoever drew it', () => {
    const styled = (address) =>
      `<?xml version="1.0"?>\n<?xml-stylesheet href="${address}" type="text/css"?>\n` +
      '<svg xmlns="http://www.w3.org/2000/svg"/>';
    for (const [address, what] of [
      ['/Users/someone/style.css', 'a path on your computer'],
      ['file:///Users/someone/style.css', 'a path on your computer'],
      ['../../../sources/a.css', 'a path that leads out of course/'],
    ]) {
      writeItem('_files/drawing.svg', styled(address));
      const { warnings } = run();
      assert.equal(warnings.length, 1, warnings.join('\n'));
      assert.ok(
        warnings[0].startsWith(
          `01-module/_files/drawing.svg: the drawing links to ${address}, ${what}. `,
        ),
        warnings[0],
      );
    }
    for (const address of ['style.css', 'https://example.org/style.css']) {
      writeItem('_files/drawing.svg', styled(address));
      assert.deepEqual(run().warnings, []);
    }
  });

  it('says of each kind of link what becomes of it and what to do', () => {
    const svg = (body) =>
      `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;
    const PUBLISHED = 'and the path is published with the drawing.';
    for (const [drawing, address, rest] of [
      [
        `<?xml-stylesheet href="/Users/someone/a.css"?>${svg('')}`,
        '/Users/someone/a.css',
        `No reader of the course gets that style sheet, ${PUBLISHED} Put its rules in a \`<style>\` in the drawing, or take the line out.`,
      ],
      [
        svg('<a href="/home/someone/notes.pdf"><path d="M0 0h9"/></a>'),
        '/home/someone/notes.pdf',
        `It is a link to click, which opens nothing for a reader, ${PUBLISHED} Link to an address on the web, or take the link out.`,
      ],
      [
        svg('<use href="file:///Users/someone/shapes.svg#arrow"/>'),
        'file:///Users/someone/shapes.svg#arrow',
        `What is there is shown nowhere, not on the website, on Canvas or in an export, ${PUBLISHED} Put what it links to in the drawing itself, or save the drawing as a PNG.`,
      ],
    ]) {
      writeItem('_files/drawing.svg', drawing);
      assert.deepEqual(run().warnings, [
        `01-module/_files/drawing.svg: the drawing links to ${address}, a path on your computer. ${rest}`,
      ]);
    }
  });

  it('warns about a path in a comment or in the notes of a drawing', () => {
    for (const [body, where] of [
      ['<!-- Exported from /Users/someone/drawings/a.ai -->', 'a comment'],
      [
        '<metadata><dc:source>/Users/someone/drawings/a.ai</dc:source></metadata>',
        'its `<metadata>`',
      ],
    ]) {
      writeItem(
        '_files/drawing.svg',
        `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`,
      );
      assert.deepEqual(run().warnings, [
        `01-module/_files/drawing.svg: the drawing names /Users/someone/drawings/a.ai in ${where}, a path on your computer. It is published with the drawing, on the website, on Canvas and in a Word export. Save the drawing without the notes of the program that drew it, in Inkscape as "Plain SVG", or take that path out.`,
      ]);
    }
  });

  it('warns about a linked picture that names no folder, because a PDF export stops there', () => {
    writeItem('_files/photo.png', 'binary');
    writeItem('02-photo.md', '---\ntitle: P\n---\n\n![P](_files/photo.png)\n');
    for (const address of ['photo.png', 'https://example.org/photo.png']) {
      writeItem('_files/drawing.svg', drawing(address));
      assert.deepEqual(run().warnings, [
        `01-module/_files/drawing.svg: the drawing links to the picture ${address} instead of holding it. The website, Canvas and a Word export leave its place empty, and a PDF export stops at the drawing. Embed the picture in the SVG, or save the drawing as a PNG.`,
      ]);
    }
  });

  it('warns about a path a drawing program left in a note, once for the file', () => {
    const NOTE =
      '<svg xmlns="http://www.w3.org/2000/svg" ' +
      'xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" ' +
      'xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ' +
      'inkscape:export-filename="/Users/someone/Desktop/out\u0085.png">' +
      '<image href="photo.png" sodipodi:absref="/Users/someone/photo.png"/></svg>';
    writeItem('_files/photo.png', 'binary');
    writeItem('02-photo.md', '---\ntitle: P\n---\n\n![P](_files/photo.png)\n');
    writeItem('_files/drawing.svg', NOTE);
    // The same drawing compressed, under either name.
    writeItem('_files/packed.svgz', zlib.gzipSync(NOTE));
    writeItem('_files/packed.svg', zlib.gzipSync(`${NOTE}\n`));
    writeItem(
      '03-more.md',
      '---\ntitle: M\n---\n\n![a](_files/packed.svgz) ![b](_files/packed.svg)\n',
    );
    const said = (file) =>
      `01-module/_files/${file}: the drawing names /Users/someone/Desktop/out\\u0085.png in \`inkscape:export-filename\`, a path on your computer. It is published with the drawing, on the website, on Canvas and in a Word export. Save the drawing without the notes of the program that drew it, in Inkscape as "Plain SVG", or take that path out.`;
    assert.deepEqual(run(), {
      errors: [],
      warnings: [said('drawing.svg'), said('packed.svg'), said('packed.svgz')],
    });
  });

  it('warns about a style that leads out of course/', () => {
    writeItem(
      '_files/drawing.svg',
      '<svg xmlns="http://www.w3.org/2000/svg"><path fill="url(../../../sources/a.svg#g)"/></svg>',
    );
    assert.deepEqual(run().warnings, [
      '01-module/_files/drawing.svg: the drawing names ../../../sources/a.svg#g in a `url()` in `fill`, a path that leads out of course/. It is published with the drawing, on the website, on Canvas and in a Word export. Save the drawing without the notes of the program that drew it, in Inkscape as "Plain SVG", or take that path out.',
    ]);
  });

  it('warns about the address a drawing links to before a note, and says nothing of a file it cannot read', () => {
    writeItem(
      '_files/drawing.svg',
      '<svg xmlns="http://www.w3.org/2000/svg" data-from="/Users/someone/a.ai">' +
        '<image href="/Users/someone/photo.png"/></svg>',
    );
    // Named as compressed, and cut short.
    writeItem('_files/broken.svgz', zlib.gzipSync('<svg/>').subarray(0, 12));
    writeItem('02-more.md', '---\ntitle: M\n---\n\n![a](_files/broken.svgz)\n');
    const { warnings } = run();
    assert.equal(warnings.length, 1, warnings.join('\n'));
    assert.match(
      warnings[0],
      /drawing\.svg: the drawing links to \/Users\/someone\/photo\.png, /,
    );
  });

  it('looks at a drawing outside a _files folder, and not at a dotfile', () => {
    writeItem('_files/drawing.svg', drawing('data:image/png;base64,AA=='));
    writeItem('02-poster.SVG', drawing('/a.png'));
    writeItem('.trash/old.svg', drawing('/a.png'));
    const { warnings } = run();
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^01-module\/02-poster\.SVG: .* \/a\.png, /);
  });
});

describe('validateModules — quiz items', () => {
  let root;
  let courseDir;
  let quizModuleDir;

  /**
   * Validate a repo-shaped temp tree: course/ holds the modules, and quiz_ref
   * paths resolve from the root above it, where evaluations/ lives.
   */
  function runFromRoot() {
    return validateModules(scanCourse(courseDir), courseDir, root);
  }

  /** Write a quiz item with the given frontmatter lines. */
  function writeQuiz(lines) {
    fs.writeFileSync(
      path.join(quizModuleDir, '05-test.md'),
      `---\ntitle: Test 1\ncanvas_type: quiz\n${lines}---\n`,
    );
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-quiz-'));
    courseDir = path.join(root, 'course');
    quizModuleDir = path.join(courseDir, '01-module');
    fs.mkdirSync(quizModuleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('accepts a quiz whose quiz_ref zip is on disk', () => {
    const zipDir = path.join(root, 'evaluations', '2526', 'test-1');
    fs.mkdirSync(zipDir, { recursive: true });
    fs.writeFileSync(path.join(zipDir, 'test-1-qti.zip'), 'binary');
    writeQuiz('quiz_ref: evaluations/2526/test-1/test-1-qti.zip\n');

    const { errors, warnings } = runFromRoot();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
  });

  it('warns about a quiz without a quiz_ref, but does not error', () => {
    // A quiz pulled from Canvas has no quiz_ref and never will until the author
    // points it at a package, so this state has to stay valid. It is still the
    // one a rollover cannot rebuild, so it has to be said out loud.
    writeQuiz('');

    const { errors, warnings } = runFromRoot();
    assert.deepEqual(errors, []);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /^01-module\/05-test\.md: quiz has no quiz_ref/);
    assert.match(warnings[0], /rollover/);
  });

  it('reports a quiz_ref that points at nothing', () => {
    writeQuiz('quiz_ref: evaluations/2526/test-1/missing-qti.zip\n');

    const { errors } = runFromRoot();
    assert.deepEqual(errors, [
      '01-module/05-test.md: quiz_ref not found: evaluations/2526/test-1/missing-qti.zip (resolved from the repo root)',
    ]);
  });

  it('resolves quiz_ref from the repo root, not from the item', () => {
    // The zip lives under evaluations/, outside course/, so a path that would
    // resolve relative to the markdown file must not be accepted.
    fs.mkdirSync(path.join(quizModuleDir, 'evaluations'), { recursive: true });
    fs.writeFileSync(
      path.join(quizModuleDir, 'evaluations', 'test-1-qti.zip'),
      'binary',
    );
    writeQuiz('quiz_ref: evaluations/test-1-qti.zip\n');

    const { errors } = runFromRoot();
    assert.equal(errors.length, 1);
    assert.match(errors[0], /quiz_ref not found/);
  });

  it('accepts canvas_type: quiz as a known type', () => {
    writeQuiz('quiz_ref: evaluations/2526/test-1/test-1-qti.zip\n');

    const { errors } = runFromRoot();
    assert.equal(
      errors.some((e) => e.includes('unknown canvas_type')),
      false,
    );
  });
});

describe('validateModules — external_url is a web address', () => {
  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-test-'));
    moduleDir = path.join(tmpDir, '01-module');
    fs.mkdirSync(moduleDir, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  /** Write one link item of `type` pointing at `url` and validate. */
  function errorsFor(url, type = 'external_url') {
    writeItem(
      '01-link.md',
      `---\ntitle: Link\ncanvas_type: ${type}\nexternal_url: ${JSON.stringify(url)}\n---\n`,
    );
    return run().errors;
  }

  it('accepts an http and an https address', () => {
    assert.deepEqual(errorsFor('https://example.com/docs'), []);
    assert.deepEqual(errorsFor('http://example.com'), []);
  });

  it('refuses a javascript:, file:, data: or vscode: address, which new URL() accepts', () => {
    for (const url of [
      'javascript:alert(document.cookie)',
      'file:///etc/passwd',
      'data:text/html,<script>alert(1)</script>',
      'vscode://file/etc/passwd',
    ]) {
      const errors = errorsFor(url);
      assert.equal(errors.length, 1, url);
      assert.match(errors[0], /^01-module\/01-link\.md: external_url /);
      assert.match(errors[0], /is not a web address/);
      assert.ok(errors[0].includes(JSON.stringify(url)), errors[0]);
    }
  });

  it("refuses one as an external tool's launch URL too", () => {
    const errors = errorsFor('javascript:alert(1)', 'external_tool');
    assert.equal(errors.length, 1);
    assert.match(errors[0], /is not a web address/);
  });
});

describe('npx coursewright validate', () => {
  it('fails on frontmatter that does not parse', () => {
    // As the command runs it: the scan has read the file before the check does.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'validate-cli-'));
    try {
      const module = path.join(dir, 'course', '01-intro');
      fs.mkdirSync(module, { recursive: true });
      fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Test\n');
      fs.writeFileSync(
        path.join(module, '01-page.md'),
        '---\ntitle: "Open\n---\n\nBody\n',
      );
      const run = spawnSync(
        process.execPath,
        [path.resolve(__dirname, '../../cli/index.js'), 'validate'],
        {
          cwd: dir,
          encoding: 'utf8',
          env: { ...process.env, CW_PROJECT_ROOT: dir },
        },
      );
      assert.equal(run.status, 1, run.stderr);
      assert.match(
        run.stdout,
        /01-page\.md:2: the frontmatter is not valid YAML/,
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
