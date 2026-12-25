const { afterEach, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { publishWarnings } = require('../../cli/validate-published');
const { scanCourse } = require('../../lib/convert/course-scanner');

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
