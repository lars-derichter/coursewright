const {
  after,
  afterEach,
  before,
  beforeEach,
  describe,
  it,
} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const cli = {
  ...require('../../lib/project/publishables'),
  ...require('../../lib/project/publish-state'),
  ...require('../../lib/project/sync-file'),
};
const { parseFrontmatter } = require('../../lib/convert/frontmatter');
const { createVisibility } = require('../../lib/project/visibility');
const {
  hasPublishCommands,
  publishedKey,
  registerPublishFallback,
  unpublishedNotes,
} = require('../../vscode/helpers');

/**
 * What the extension reads of the publish state, against the CLI's own answer.
 * The rules are written twice because the extension loads nothing outside its
 * own folder.
 */

let dir;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ext-publish-'));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (name, text) => {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

/** Both answers for one thing, held to each other; returns the one they give. */
function agreed(name, kind, label) {
  const expected = cli.publishedKey(dir, { key: name, kind });
  assert.equal(publishedKey(path.join(dir, name), kind), expected, label);
  return expected;
}

describe('the extension reads the publish state as the CLI does', () => {
  it('in the frontmatter of a page', () => {
    const answers = new Set();
    for (const value of [
      'published: true',
      'published: false',
      'published: True',
      'published: FALSE',
      'published: tRue',
      'published:   true   ',
      'published: false # until week 3',
      'published: false# no comment',
      'published: "false"',
      "'published': false",
      'published: yes',
      'published: 0',
      'published:',
      'title2: x published: false y'.replace(': f', ' f'),
      'nested:\n  published: false',
      '# published: false',
    ]) {
      for (const newline of ['\n', '\r\n']) {
        for (const mark of ['', '\uFEFF']) {
          const text =
            mark + `---\ntitle: A\n${value}\n---\n\npublished: true\n`;
          write('01-a.md', text.replaceAll('\n', newline));
          answers.add(agreed('01-a.md', 'markdown', JSON.stringify(text)));
        }
      }
    }
    assert.deepEqual([...answers].sort(), [false, null, true].sort());
  });

  it('in a page without a block it can read', () => {
    for (const text of ['', '# A\n', '----\npublished: false\n----\n']) {
      write('01-a.md', text);
      assert.equal(agreed('01-a.md', 'markdown', text), null);
    }
    write('01-a.md', '---js\n{ published: false }\n---\n');
    assert.equal(agreed('01-a.md', 'markdown'), undefined);
    assert.equal(agreed('02-gone.md', 'markdown'), undefined);
  });

  it('in a folder, and of a file without a wrapper', () => {
    const folder = [];
    const file = [];
    for (const text of [
      null,
      '{}',
      '{"label": "A"}',
      '{"customProps": {"published": true}}',
      '{"customProps": {"published": false}}',
      '\uFEFF{"customProps": {"published": false}}',
      '\uFEFF{"customProps": {"unpublished_files": ["01-a.zip"]}}',
      '{"customProps": {"published": "false"}}',
      '{"customProps": null}',
      '{"customProps": {"unpublished_files": ["01-a.zip"]}}',
      '{"customProps": {"unpublished_files": "01-a.zip"}}',
      '[]',
      'null',
      '{oops',
    ]) {
      fs.rmSync(path.join(dir, '01-m'), { recursive: true, force: true });
      write('01-m/01-a.zip', '');
      if (text !== null) write('01-m/_category_.json', text);
      folder.push(agreed('01-m', 'folder', text));
      file.push(agreed('01-m/01-a.zip', 'file', text));
    }
    for (const answer of [true, false, null, undefined]) {
      assert.ok(folder.includes(answer), `a folder that says ${answer}`);
    }
    for (const answer of [true, false, undefined]) {
      assert.ok(file.includes(answer), `a file that is ${answer}`);
    }
  });

  it('of a file its folder lists in the other form of an accented letter', () => {
    for (const [disk, listed] of [
      ['NFC', 'NFD'],
      ['NFD', 'NFC'],
    ]) {
      const name = 'th\u00e9.pdf'.normalize(disk);
      const folder = `01-${disk}`;
      write(`${folder}/${name}`, '');
      write(
        `${folder}/_category_.json`,
        JSON.stringify({
          customProps: { unpublished_files: [name.normalize(listed)] },
        }),
      );
      assert.equal(agreed(`${folder}/${name}`, 'file', disk), false);
    }
  });

  it('and asks this very engine whether it has the commands', () => {
    // The module it looks for beside `cli/index.js` is a file name, which a
    // rename of that module would leave behind.
    const root = path.join(__dirname, '..', '..');
    assert.equal(hasPublishCommands(root), true);
    write('cli/index.js', '');
    assert.equal(hasPublishCommands(dir), false, 'an engine from before them');
    assert.equal(hasPublishCommands(path.join(dir, 'cli')), false, 'no engine');
  });
});

describe('the tree marks what the website leaves out, and nothing else', () => {
  /** What a row says about itself, as a folder or a page spells it. */
  const SAYS = { yes: true, no: false, unsaid: undefined };

  // Whatever `activate()` registers as upgrade code, read from it and not
  // named here: when that module and its line go, from 2.2.0 on, this goes on
  // holding the tree to the CLI, whose answer changes with its own module.
  let unregister = [];
  before(() => {
    const activation = fs.readFileSync(
      path.join(__dirname, '../../vscode/extension.js'),
      'utf8',
    );
    unregister = [
      ...activation.matchAll(
        /registerPublishFallback\(\s*require\('\.\/([\w-]+)'\),?\s*\)/g,
      ),
    ].map(([, name]) =>
      registerPublishFallback(require(`../../vscode/${name}`)),
    );
  });
  after(() => unregister.forEach((undo) => undo()));

  const MODULES = ['yes', 'no', 'unsaid', 'unreadable'].map(
    (says, index) => `0${index + 1}-${says}`,
  );

  /** The same rows in every module: pages, files and a subsection's page. */
  const rowsOf = (module) => [
    ...Object.keys(SAYS).map((says) => [`${module}/01-${says}.md`, 'markdown']),
    [`${module}/02-listed.zip`, 'file'],
    [`${module}/03-other.zip`, 'file'],
    [`${module}/04-sub/01-unsaid.md`, 'markdown'],
    [`${module}/04-sub/02-listed.zip`, 'file'],
  ];

  beforeEach(() => {
    write('cli/index.js', '');
    write('cli/publish.js', '');
    const lists = { unpublished_files: ['02-listed.zip'] };
    for (const module of MODULES) {
      const says = SAYS[module.slice(3)];
      write(
        `course/${module}/_category_.json`,
        module.endsWith('unreadable')
          ? '{oops'
          : JSON.stringify({ customProps: { published: says, ...lists } }),
      );
      write(
        `course/${module}/04-sub/_category_.json`,
        JSON.stringify({ customProps: lists }),
      );
      for (const [name, kind] of rowsOf(module)) {
        const page = SAYS[path.basename(name, '.md').slice(3)];
        write(
          `course/${name}`,
          kind === 'file'
            ? ''
            : `---\ntitle: A\n${page === undefined ? '' : `published: ${page}\n`}---\n`,
        );
      }
    }
  });

  /** One module of a sync state; `states` holds what was recorded. */
  const synced = (module, published, states = {}) => ({
    canvas_module_id: 1,
    ...(published === undefined ? {} : { published }),
    items: Object.fromEntries(
      Object.entries(states).map(([name, state]) => [
        `${module}/${name}`,
        {
          canvas_type: 'page',
          canvas_id: name,
          ...(state === null ? {} : { published: state }),
        },
      ]),
    ),
  });
  const file = (modules, more = {}) =>
    JSON.stringify({
      schema_version: cli.SCHEMA_VERSION,
      course_id: 42,
      modules,
      ...more,
    });
  const older = { '01-unsaid.md': null, '04-sub/01-unsaid.md': null };
  const every = (published, states) =>
    Object.fromEntries(
      MODULES.map((module) => [module, synced(module, published, states)]),
    );

  const settled = every(true, { '01-unsaid.md': false });
  const SYNC_FILES = {
    none: null,
    'one that cannot be read': '<<<<<<< HEAD',
    'one that holds no object': '[]',
    'one of a newer schema': file(settled, {
      schema_version: cli.SCHEMA_VERSION + 1,
    }),
    'one of a schema nothing reads': file(settled, { schema_version: 1 }),
    'one without a schema': file(settled, { schema_version: undefined }),
    'one without a module': file({}),
    'one without recorded states': file(every(undefined, older)),
    'one with every state': file(settled),
    'one whose pages have none': file(every(true, older)),
    'one settled in part by -m': file({
      ...every(undefined, older),
      '03-unsaid': synced('03-unsaid', true, { '01-unsaid.md': true }),
    }),
    'one that knows a single module, with its state': file({
      '01-yes': synced('01-yes', true),
    }),
    'one that knows a single module, without': file({
      '01-yes': synced('01-yes', undefined),
    }),
    'one with a module that is not on Canvas yet': file({
      '01-yes': synced('01-yes', true),
      '03-unsaid': { items: {} },
    }),
    'one with a module that is no object': file({ '03-unsaid': 'x' }),
    'one that has an item under two modules': file({
      '01-yes': synced('01-yes', true, { '01-unsaid.md': null }),
      '03-unsaid': synced('01-yes', true, { '01-unsaid.md': false }),
    }),
  };

  for (const [label, text] of Object.entries(SYNC_FILES)) {
    for (const env of ['', 'CANVAS_COURSE_ID=42\n']) {
      const course = env ? ', in a course that names its Canvas' : '';
      it(`with a sync file: ${label}${course}`, () => {
        if (text !== null) write('.canvas-sync.json', text);
        if (env) write('.env', env);
        const courseDir = path.join(dir, 'course');
        const { hidesItem, hidesModule } = createVisibility({
          projectDir: dir,
          courseDir,
        });
        const note = unpublishedNotes(dir);
        const marked = (name, kind) =>
          note(path.join(courseDir, name), kind) !== null;

        for (const module of MODULES) {
          const hidden = hidesModule(module);
          assert.equal(marked(module, 'folder'), hidden, module);
          for (const [name, kind] of rowsOf(module)) {
            const source = fs.readFileSync(path.join(courseDir, name), 'utf8');
            const data = kind === 'file' ? {} : parseFrontmatter(source).data;
            // A row's mark is its own: in a module that is hidden the site
            // leaves out everything, and the tree marks what it would leave
            // out if the module were not.
            const mark = marked(name, kind);
            if (hidden) assert.equal(hidesItem(name, data), true, name);
            else assert.equal(mark, hidesItem(name, data), name);
          }
        }
      });
    }
  }

  // A sync writes its rows with `é` as one character, and the Finder names a
  // file with a loose accent behind the `e`.
  for (const [label, disk, recorded] of [
    ['a file named in the Finder', 'NFD', 'NFC'],
    ['a sync file from before', 'NFC', 'NFD'],
  ]) {
    it(`and finds the row of an accented name in either form: ${label}`, () => {
      const recordedAs = (rows) =>
        Object.fromEntries(
          Object.entries(rows).map(([key, row]) => [
            key.normalize(recorded),
            row,
          ]),
        );
      const onDisk = (name) => name.normalize(disk);
      // The other modules wait for a sync. Of the pages here one was synced and
      // one was not, and nothing of the last module says anything but its row.
      const module = '05-caf\u00e9';
      const silent = '06-th\u00e9';
      const states = { '01-caf\u00e9.md': true, '02-th\u00e9.md': null };
      const entry = synced(module, true, states);
      write(
        '.canvas-sync.json',
        file({
          ...every(undefined, older),
          ...recordedAs({
            [module]: { ...entry, items: recordedAs(entry.items) },
            [silent]: synced(silent, true),
          }),
        }),
      );
      write(
        `course/${onDisk(module)}/_category_.json`,
        JSON.stringify({ customProps: { published: true } }),
      );
      const pages = Object.keys(states).map((page) =>
        onDisk(`${module}/${page}`),
      );
      for (const page of pages) write(`course/${page}`, '---\ntitle: A\n---\n');
      write(`course/${onDisk(silent)}/01-a.md`, '');

      const courseDir = path.join(dir, 'course');
      const site = createVisibility({ projectDir: dir, courseDir });
      const note = unpublishedNotes(dir);
      const marked = (name, kind) =>
        note(path.join(courseDir, name), kind) !== null;
      assert.deepEqual(
        [
          marked(onDisk(silent), 'folder'),
          ...pages.map((page) => marked(page, 'markdown')),
        ],
        [true, true, false],
      );
      assert.deepEqual(
        [
          site.hidesModule(onDisk(silent)),
          ...pages.map((page) => site.hidesItem(page)),
        ],
        [true, true, false],
      );
    });
  }
});
