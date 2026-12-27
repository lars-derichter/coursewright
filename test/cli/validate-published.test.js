const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { publishWarnings } = require('../../cli/validate-published');
const { scanCourse } = require('../../lib/convert/course-scanner');
const { cliProject } = require('../helpers/cli-project');

/** What `validate` says of the publish state of a course that uses Canvas. */

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-validate-published-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const TREE = {
  'course/01-intro/_category_.json': '{ "label": "Intro" }',
  'course/01-intro/01-page.md': '---\ntitle: Page\n---\n\nPage.\n',
  'course/01-intro/02-said.md': '---\ntitle: Said\npublished: false\n---\n',
  'course/01-intro/03-odd.md': '---\ntitle: Odd\npublished: maybe\n---\n',
  'course/01-intro/04-dropped.zip': 'dropped',
  'course/01-intro/05-part/_category_.json': '{ "label": "Part" }',
  'course/02-more/_category_.json':
    '{ "customProps": { "published": true, "unpublished_files": ["01-gone.zip"] } }',
  'course/02-more/01-link.md':
    '---\ntitle: Link\ncanvas_type: external_url\n---\n',
};

const row = (published) => ({ canvas_type: 'page', canvas_id: 1, published });

/** The warnings for the course, with these modules in its sync state. */
function warn(modules, tree = TREE) {
  for (const [name, text] of Object.entries(tree)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  if (modules) {
    fs.writeFileSync(
      path.join(dir, '.canvas-sync.json'),
      JSON.stringify({ schema_version: 4, course_id: 42, modules }),
    );
  }
  const courseDir = path.join(dir, 'course');
  return publishWarnings(scanCourse(courseDir), courseDir, dir);
}

const INTRO = [
  '01-intro/_category_.json: `published` under customProps is neither true nor false, so the module is unpublished.',
  '01-intro/01-page.md: `published` is neither true nor false, so the item is unpublished.',
  '01-intro/03-odd.md: `published` is neither true nor false, so the item is unpublished.',
  '01-intro/05-part/_category_.json: `published` under customProps is neither true nor false, so the subsection is unpublished.',
];
const MORE = [
  '02-more/_category_.json: unpublished_files names 01-gone.zip, and there is no such file. Name it as it is called now, or take it out.',
  '02-more/01-link.md: `published` is neither true nor false, so the item is unpublished.',
];

describe('the publish state in validate', () => {
  it('is no matter for a course without Canvas', () => {
    assert.deepEqual(warn(null), []);
  });

  it('warns by name about each module and item without a key', () => {
    assert.deepEqual(warn({}), [...INTRO, ...MORE]);
    // Recorded and gone from the file since, which unpublishes it.
    const recorded = {
      '01-intro': {
        canvas_module_id: 1,
        published: true,
        items: { '01-intro/01-page.md': row(true) },
      },
    };
    assert.deepEqual(warn(recorded), [...INTRO, ...MORE]);
  });

  it('is one line for what no sync has taken from Canvas yet', () => {
    const items = Object.fromEntries(
      [
        '01-page.md',
        '02-said.md',
        '03-odd.md',
        '04-dropped.zip',
        '05-part',
      ].map((name) => [`01-intro/${name}`, row()]),
    );
    assert.deepEqual(warn({ '01-intro': { canvas_module_id: 1, items } }), [
      'The publish state of 6 of the modules and items on Canvas was not taken from there yet. Run `npx coursewright sync` to write it into the files.',
      ...MORE,
    ]);
  });

  it('names no `_category_.json` that a folder does not have', () => {
    const page = '---\ntitle: Page\npublished: true\n---\n\nPage.\n';
    // As the Finder writes the accent, and as a clone has it.
    for (const part of ['02-cafe\u0301', '03-caf\u00e9']) {
      const tree = { [`course/01-intro/${part}/01-page.md`]: page };
      assert.deepEqual(
        warn({}, tree).filter((warning) => warning.includes(part)),
        [
          `01-intro/${part}: the subsection is unpublished, because it has no _category_.json to say that it is published. \`npx coursewright publish 01-intro/${part}\` writes one.`,
        ],
      );
    }
    assert.equal(
      warn({}, {})[0],
      '01-intro: the module is unpublished, because it has no _category_.json to say that it is published. `npx coursewright publish 01-intro` writes one.',
    );
  });

  it('has nothing left to say once `publish` wrote the one it names', (t) => {
    const { run } = cliProject(t, {
      '.canvas-sync.json': JSON.stringify({
        schema_version: 4,
        course_id: 42,
        modules: {},
      }),
      'course/01-intro/01-part/01-page.md':
        '---\ntitle: Page\npublished: true\n---\n\nPage.\n',
      'course/01-intro/02-b c/01-page.md':
        '---\ntitle: Other\npublished: true\n---\n\nPage.\n',
    });
    const { output } = run('validate');
    const named = [...output.matchAll(/`npx coursewright publish (.+?)`/g)];
    const quote = process.platform === 'win32' ? '"' : "'";
    assert.deepEqual(
      named.map(([, folder]) => folder),
      ['01-intro', '01-intro/01-part', `${quote}01-intro/02-b c${quote}`],
      output,
    );
    for (const [, folder] of named)
      assert.equal(run('publish', folder.replaceAll(quote, '')).status, 0);
    assert.match(run('validate').output, /All checks passed/);
  });

  it('says nothing of a file it cannot read', () => {
    assert.deepEqual(
      warn(
        {},
        {
          'course/01-intro/_category_.json': '{ "label": ',
          'course/01-intro/01-page.md': '---\ntitle: "Page\n---\n',
        },
      ),
      [],
    );
  });
});

describe('a published page on the file of an unpublished file item', () => {
  const OPEN = '{ "customProps": { "published": true } }';
  const page = (body, published = true) =>
    `---\ntitle: Page\npublished: ${published}\n---\n\n${body}\n`;
  const wrapper = (published, ref = '../_files/notes.docx') =>
    `---\ntitle: Notes\ncanvas_type: file\nfile_ref: ${ref}\n` +
    `published: ${published}\n---\n`;
  const course = (files) => ({
    'course/_files/notes.docx': 'notes',
    'course/01-intro/_category_.json': OPEN,
    'course/01-intro/01-page.md': page('[Notes](../_files/notes.docx)'),
    'course/02-more/_category_.json': OPEN,
    'course/02-more/01-notes.md': wrapper(false),
    ...files,
  });
  const about = (from, wraps = '02-more/01-notes.md') =>
    `${from}: links to or shows _files/notes.docx, which the unpublished ` +
    `file item ${wraps} wraps. The two are one file on Canvas, so students ` +
    'cannot open it from this page either, while the website gives it to ' +
    `every visitor. Publish ${wraps}, or link to that item instead of to the ` +
    'file: then the website leaves the link out, and on Canvas the file ' +
    'stays closed.';

  it('is a warning that names the two', () => {
    assert.deepEqual(warn({}, course()), [about('01-intro/01-page.md')]);
  });

  it('is one for an image, an HTML link and an assignment as well', () => {
    const files = {
      'course/01-intro/01-page.md': page('![Notes](../_files/notes.docx)'),
      'course/01-intro/02-html.md': page(
        '<a href="../_files/notes.docx">Notes</a>',
      ),
      'course/01-intro/03-task.md': page(
        '[Notes](../_files/notes.docx) [Again](../_files/notes.docx)',
      ).replace('title: Page', 'title: Task\ncanvas_type: assignment'),
    };
    assert.deepEqual(warn({}, course(files)), [
      about('01-intro/01-page.md'),
      about('01-intro/02-html.md'),
      about('01-intro/03-task.md'),
    ]);
  });

  it('is none for a course without Canvas', () => {
    assert.deepEqual(warn(null, course()), []);
  });

  it('is none once the item is published, or the page is not', () => {
    for (const files of [
      { 'course/02-more/01-notes.md': wrapper(true) },
      {
        'course/01-intro/01-page.md': page(
          '[Notes](../_files/notes.docx)',
          false,
        ),
      },
      {
        'course/01-intro/_category_.json':
          '{ "customProps": { "published": false } }',
      },
    ]) {
      assert.deepEqual(warn({}, course(files)), []);
    }
  });

  it('is none for a page that links to the item', () => {
    const files = {
      'course/01-intro/01-page.md': page('[Notes](../02-more/01-notes.md)'),
    };
    assert.deepEqual(warn({}, course(files)), []);
  });

  it('is none for a published item in an unpublished module', () => {
    // The module hides the item and leaves its own state, which is the lock.
    const files = {
      'course/02-more/_category_.json':
        '{ "customProps": { "published": false } }',
      'course/02-more/01-notes.md': wrapper(true),
    };
    assert.deepEqual(warn({}, course(files)), []);
  });

  it('is none while the state of the item is still to come from Canvas', () => {
    const files = {
      'course/02-more/01-notes.md': wrapper(false).replace(
        'published: false\n',
        '',
      ),
    };
    const modules = {
      '02-more': {
        canvas_module_id: 1,
        published: true,
        items: {
          '02-more/01-notes.md': { canvas_type: 'file', canvas_id: 2 },
        },
      },
    };
    const said = warn(modules, course(files));
    assert.equal(said.length, 1, said.join('\n'));
    assert.match(said[0], /was not taken from there yet/);
  });

  it('is none in the tutorial, as a course that uses Canvas', () => {
    const starter = path.join(__dirname, '..', '..', 'starter', 'course');
    fs.cpSync(starter, path.join(dir, 'course'), { recursive: true });
    assert.deepEqual(warn({}, {}), []);
  });
});

describe('a published page that shows an unpublished file without a wrapper', () => {
  const page = (body, published = true) =>
    `---\ntitle: Page\npublished: ${published}\n---\n\n${body}\n`;
  const folder = (unpublished) =>
    JSON.stringify({
      customProps: { published: true, unpublished_files: unpublished },
    });
  const course = (body, files = {}) => ({
    'course/01-intro/_category_.json': folder(['02-diagram.png']),
    'course/01-intro/01-page.md': page(body),
    'course/01-intro/02-diagram.png': 'png',
    ...files,
  });
  const about = (from) =>
    `${from}: shows 01-intro/02-diagram.png, an unpublished file that is an ` +
    'item itself. The image and the item are one file on Canvas, so students ' +
    'do not see it on this page either, and the website and the exports leave ' +
    'it out. Publish it (`npx coursewright publish 01-intro/02-diagram.png`), or show a copy ' +
    'of it from a `_files/` folder, which is no item.';

  it('is a warning for an image, in markdown and in HTML', () => {
    const files = {
      'course/01-intro/03-html.md': page('<img src="02-diagram.png" alt="">'),
    };
    assert.deepEqual(warn({}, course('![Diagram](02-diagram.png)', files)), [
      about('01-intro/01-page.md'),
      about('01-intro/03-html.md'),
    ]);
  });

  it('is none for a link, which the website drops as Canvas closes it', () => {
    assert.deepEqual(warn({}, course('[Diagram](02-diagram.png)')), []);
  });

  it('is none once the file is published, or the page is not', () => {
    for (const files of [
      { 'course/01-intro/_category_.json': folder([]) },
      {
        'course/01-intro/01-page.md': page('![Diagram](02-diagram.png)', false),
      },
    ]) {
      assert.deepEqual(
        warn({}, course('![Diagram](02-diagram.png)', files)),
        [],
      );
    }
  });

  it('is another for a file an unpublished module hides, which Canvas shows', () => {
    const files = {
      'course/01-intro/_category_.json': folder([]),
      'course/02-more/_category_.json':
        '{ "customProps": { "published": false } }',
      'course/02-more/01-figure.png': 'png',
      'course/01-intro/01-page.md': page('![Figure](../02-more/01-figure.png)'),
    };
    assert.deepEqual(warn({}, course('', files)), [
      '01-intro/01-page.md: shows 02-more/01-figure.png, an item of an ' +
        'unpublished module. The website and the exports leave the image out ' +
        'with the module, while students see it on this page on Canvas. ' +
        'Publish the module, or show a copy of the file from a `_files/` ' +
        'folder, which is no item.',
    ]);
  });

  it('is none in a course without Canvas', () => {
    assert.deepEqual(warn(null, course('![Diagram](02-diagram.png)')), []);
  });
});

describe('two file items on one file that differ in their publish state', () => {
  const wrapper = (published, ref = '_files/exam.pdf') =>
    `---\ntitle: Exam\ncanvas_type: file\nfile_ref: ${ref}\n` +
    `published: ${published}\n---\n`;
  const category = '{ "customProps": { "published": true } }';
  const course = (files) => ({
    'course/01-intro/_category_.json': category,
    'course/01-intro/_files/exam.pdf': 'pdf',
    'course/01-intro/01-exam.md': wrapper(true),
    'course/02-more/_category_.json': category,
    'course/02-more/01-again.md': wrapper(false, '../01-intro/_files/exam.pdf'),
    ...files,
  });

  it('is one warning for the file, which names both', () => {
    assert.deepEqual(warn({}, course()), [
      '01-intro/_files/exam.pdf: 01-intro/01-exam.md is published and ' +
        '02-more/01-again.md is not, and all of them are for this one file. ' +
        'On Canvas a file is open or closed for every file item on it, so ' +
        'students can open it from none of them, and the next sync ' +
        'unpublishes the others here as well. Publish all of them, or give ' +
        'one a copy of the file under another name.',
    ]);
    const third = {
      'course/02-more/02-third.md': wrapper(
        true,
        '../01-intro/_files/exam.pdf',
      ),
    };
    const said = warn({}, course(third));
    assert.equal(said.length, 1);
    assert.match(said[0], /01-exam\.md, 02-more\/02-third\.md are published/);
  });

  it('is one for a file without a wrapper that a wrapper names too', () => {
    const files = {
      'course/01-intro/_category_.json':
        '{ "customProps": { "published": true, "unpublished_files": ["03-key.pdf"] } }',
      'course/01-intro/03-key.pdf': 'pdf',
      'course/01-intro/01-exam.md': wrapper(true, '03-key.pdf'),
    };
    const said = warn({}, course(files));
    assert.equal(said.length, 1);
    assert.match(
      said[0],
      /^01-intro\/03-key\.pdf: 01-intro\/01-exam\.md is published and 01-intro\/03-key\.pdf is not/,
    );
  });

  it('is none where they agree, are for two files, or no Canvas is used', () => {
    const again = 'course/02-more/01-again.md';
    const agreed = {
      [again]: wrapper(true, '../01-intro/_files/exam.pdf'),
    };
    const apart = {
      [again]: wrapper(false, '_files/exam.pdf'),
      'course/02-more/_files/exam.pdf': 'pdf',
    };
    assert.deepEqual(warn(null, course()), []);
    assert.deepEqual(warn({}, course(agreed)), []);
    assert.deepEqual(warn({}, course(apart)), []);
  });

  it('is none while the state of one is still to come from Canvas', () => {
    const modules = {
      '02-more': {
        canvas_module_id: 2,
        published: true,
        items: {
          '02-more/01-again.md': { canvas_type: 'file', canvas_id: 7 },
        },
      },
    };
    const said = warn(modules, course());
    assert.equal(said.length, 1);
    assert.match(said[0], /was not taken from there yet/);
  });
});
