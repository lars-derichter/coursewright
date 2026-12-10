const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  NOT_A_FILE,
  applyManagedPlan,
  decideFile,
  entryAt,
  hashContent,
  listFiles,
  planManagedFiles,
  readManagedState,
  readManifest,
  serializeManifest,
} = require('../../lib/project/managed-files');
const {
  prettierCheck,
  seedPrettierConfig,
} = require('../helpers/prettier-config');

const SHIPPED = 'hash-of-what-ships-now';
const EARLIER = 'hash-of-what-an-earlier-release-shipped';
const EDITED = 'hash-of-the-authors-version';

/**
 * The decision for one file, every row of it. `source` is what ships now,
 * `project` what the project holds, `recorded` what the manifest says the
 * engine wrote; undefined is "absent".
 */
const ROWS = [
  {
    name: 'shipped and not in the project: written',
    input: { source: SHIPPED },
    want: { status: 'missing', op: 'write', record: SHIPPED },
  },
  {
    name: 'shipped, recorded, and removed from the project: left out, still recorded',
    input: { source: SHIPPED, recorded: SHIPPED },
    want: { status: 'removed-locally', op: 'none', record: SHIPPED },
  },
  {
    name: 'removed from the project, and the engine changed it since: still left out',
    input: { source: SHIPPED, recorded: EARLIER },
    want: { status: 'removed-locally', op: 'none', record: EARLIER },
  },
  {
    name: 'removed from the project, with --force: written again',
    input: { source: SHIPPED, recorded: EARLIER, force: true },
    want: { status: 'removed-locally', op: 'write', record: SHIPPED },
  },
  {
    name: 'identical to what ships: nothing to do, recorded',
    input: { source: SHIPPED, project: SHIPPED, recorded: SHIPPED },
    want: { status: 'current', op: 'none', record: SHIPPED },
  },
  {
    name: 'identical, recorded as an older version the author edited back',
    input: { source: SHIPPED, project: SHIPPED, recorded: EARLIER },
    want: { status: 'current', op: 'none', record: SHIPPED },
  },
  {
    name: 'untouched since an earlier release wrote it: replaced',
    input: { source: SHIPPED, project: EARLIER, recorded: EARLIER },
    want: { status: 'outdated', op: 'write', record: SHIPPED },
  },
  {
    name: 'edited locally: kept, and its old record kept',
    input: { source: SHIPPED, project: EDITED, recorded: EARLIER },
    want: { status: 'edited', op: 'none', record: EARLIER },
  },
  {
    name: 'edited locally after an install of this same version: kept',
    input: { source: SHIPPED, project: EDITED, recorded: SHIPPED },
    want: { status: 'edited', op: 'none', record: SHIPPED },
  },
  {
    name: 'edited locally, with --force: replaced',
    input: { source: SHIPPED, project: EDITED, recorded: EARLIER, force: true },
    want: { status: 'edited', op: 'write', record: SHIPPED },
  },
  {
    name: 'no manifest, identical: adopted silently',
    input: { source: SHIPPED, project: SHIPPED },
    want: { status: 'current', op: 'none', record: SHIPPED },
  },
  {
    name: 'no manifest, different: counts as edited, nothing recorded',
    input: { source: SHIPPED, project: EDITED },
    want: { status: 'edited', op: 'none', record: undefined },
  },
  {
    name: 'no manifest, different, with --force: replaced',
    input: { source: SHIPPED, project: EDITED, force: true },
    want: { status: 'edited', op: 'write', record: SHIPPED },
  },
  {
    name: 'no longer shipped, untouched: deleted',
    input: { project: EARLIER, recorded: EARLIER },
    want: { status: 'removed', op: 'delete', record: undefined },
  },
  {
    name: 'no longer shipped and already gone, removed by the author or not: forgotten',
    input: { recorded: EARLIER },
    want: { status: 'removed', op: 'none', record: undefined },
  },
  {
    name: 'no longer shipped, edited: kept and still recorded',
    input: { project: EDITED, recorded: EARLIER },
    want: { status: 'removed-edited', op: 'none', record: EARLIER },
  },
  {
    name: 'no longer shipped, edited, with --force: deleted',
    input: { project: EDITED, recorded: EARLIER, force: true },
    want: { status: 'removed-edited', op: 'delete', record: undefined },
  },
  {
    name: 'a folder or link where a shipped file goes: kept even with --force',
    input: {
      source: SHIPPED,
      project: NOT_A_FILE,
      recorded: SHIPPED,
      force: true,
    },
    want: { status: 'edited', op: 'none', record: SHIPPED },
  },
  {
    name: 'a folder or link where a removed file was: kept even with --force',
    input: { project: NOT_A_FILE, recorded: EARLIER, force: true },
    want: { status: 'removed-edited', op: 'none', record: EARLIER },
  },
];

describe('decideFile', () => {
  for (const row of ROWS) {
    it(row.name, () => {
      assert.deepEqual(decideFile(row.input), row.want);
    });
  }
});

describe('planManagedFiles', () => {
  it('plans every shipped or recorded file, and nothing else', () => {
    const plan = planManagedFiles({
      source: { 'a/SKILL.md': SHIPPED, 'new/SKILL.md': SHIPPED },
      project: {
        'a/SKILL.md': EARLIER,
        'gone/SKILL.md': EARLIER,
        // The author's own skill: neither shipped nor recorded. A caller
        // would not even read it, and if one did, the plan ignores it.
        'mine/SKILL.md': EDITED,
      },
      manifest: {
        files: { 'a/SKILL.md': EARLIER, 'gone/SKILL.md': EARLIER },
      },
    });
    assert.deepEqual(
      plan.entries.map(({ key, status, op }) => [key, status, op]),
      [
        ['a/SKILL.md', 'outdated', 'write'],
        ['gone/SKILL.md', 'removed', 'delete'],
        ['new/SKILL.md', 'missing', 'write'],
      ],
    );
    assert.deepEqual(plan.files, {
      'a/SKILL.md': SHIPPED,
      'new/SKILL.md': SHIPPED,
    });
  });

  describe('a group the author removed', () => {
    const bySkill = (key) => key.split('/')[0];
    const brief = (plan) =>
      plan.entries.map(({ key, status, op }) => [key, status, op]);

    it('stays out whole, a file the engine added to it since included', () => {
      const input = {
        source: {
          'a/SKILL.md': SHIPPED,
          'a/references/new.md': SHIPPED,
          'b/SKILL.md': SHIPPED,
        },
        project: { 'b/SKILL.md': SHIPPED },
        manifest: { files: { 'a/SKILL.md': EARLIER, 'b/SKILL.md': SHIPPED } },
        groupOf: bySkill,
      };
      const plan = planManagedFiles(input);
      assert.deepEqual(brief(plan), [
        ['a/SKILL.md', 'removed-locally', 'none'],
        ['a/references/new.md', 'removed-locally', 'none'],
        ['b/SKILL.md', 'current', 'none'],
      ]);
      // The new file is recorded, so the next run needs no group to know.
      assert.deepEqual(plan.files, {
        'a/SKILL.md': EARLIER,
        'a/references/new.md': SHIPPED,
        'b/SKILL.md': SHIPPED,
      });
      const next = planManagedFiles({
        ...input,
        manifest: { files: plan.files },
        groupOf: undefined,
      });
      assert.deepEqual(brief(next), brief(plan));
    });

    it('comes back whole with --force', () => {
      const plan = planManagedFiles({
        source: { 'a/SKILL.md': SHIPPED, 'a/references/new.md': SHIPPED },
        project: {},
        manifest: { files: { 'a/SKILL.md': EARLIER } },
        groupOf: bySkill,
        force: true,
      });
      assert.deepEqual(brief(plan), [
        ['a/SKILL.md', 'removed-locally', 'write'],
        ['a/references/new.md', 'missing', 'write'],
      ]);
    });

    it('still gets a new file while any of it is in the project', () => {
      const plan = planManagedFiles({
        source: {
          'a/SKILL.md': SHIPPED,
          'a/references/old.md': SHIPPED,
          'a/references/new.md': SHIPPED,
        },
        project: { 'a/SKILL.md': EDITED },
        manifest: {
          files: { 'a/SKILL.md': SHIPPED, 'a/references/old.md': SHIPPED },
        },
        groupOf: bySkill,
      });
      assert.deepEqual(brief(plan), [
        ['a/SKILL.md', 'edited', 'none'],
        ['a/references/new.md', 'missing', 'write'],
        ['a/references/old.md', 'removed-locally', 'none'],
      ]);
    });

    it('is not taken for removed when it was never installed', () => {
      const plan = planManagedFiles({
        source: { 'a/SKILL.md': SHIPPED, 'a/references/new.md': SHIPPED },
        project: {},
        manifest: { files: {} },
        groupOf: bySkill,
      });
      assert.ok(plan.entries.every((entry) => entry.status === 'missing'));
    });

    it('is forgotten once the engine drops it', () => {
      const plan = planManagedFiles({
        source: {},
        project: {},
        manifest: { files: { 'a/SKILL.md': EARLIER } },
        groupOf: bySkill,
      });
      assert.deepEqual(brief(plan), [['a/SKILL.md', 'removed', 'none']]);
      assert.deepEqual(plan.files, {});
    });

    it('is a single file unless the caller names groups', () => {
      const plan = planManagedFiles({
        source: { 'a/SKILL.md': SHIPPED, 'a/references/new.md': SHIPPED },
        project: {},
        manifest: { files: { 'a/SKILL.md': EARLIER } },
      });
      assert.deepEqual(brief(plan), [
        ['a/SKILL.md', 'removed-locally', 'none'],
        ['a/references/new.md', 'missing', 'write'],
      ]);
    });
  });

  describe('a group the project already holds under a shipped name', () => {
    const bySkill = (key) => key.split('/')[0];
    const brief = (plan) =>
      plan.entries.map(({ key, status, op }) => [key, status, op]);
    const source = {
      'a/SKILL.md': SHIPPED,
      'a/references/guide.md': SHIPPED,
      'a/scripts/tool.js': SHIPPED,
      'b/SKILL.md': SHIPPED,
    };

    it('is left alone whole when one of its files differs', () => {
      const input = {
        source,
        // The same name, another SKILL.md, and one file that happens to be
        // identical.
        project: { 'a/SKILL.md': EDITED, 'a/scripts/tool.js': SHIPPED },
        manifest: null,
        groupOf: bySkill,
      };
      const plan = planManagedFiles(input);
      assert.deepEqual(brief(plan), [
        ['a/SKILL.md', 'taken', 'none'],
        ['a/references/guide.md', 'taken', 'none'],
        ['a/scripts/tool.js', 'taken', 'none'],
        ['b/SKILL.md', 'missing', 'write'],
      ]);
      // Nothing of it is recorded, the identical file included: a record
      // would make it the engine's on the next run, and fill it in.
      assert.deepEqual(plan.files, { 'b/SKILL.md': SHIPPED });
      const next = planManagedFiles({
        ...input,
        project: { ...input.project, 'b/SKILL.md': SHIPPED },
        manifest: { files: plan.files },
      });
      assert.deepEqual(brief(next).slice(0, 3), brief(plan).slice(0, 3));
    });

    it('is taken over with --force: differing files replaced, absent ones written', () => {
      const plan = planManagedFiles({
        source,
        project: { 'a/SKILL.md': EDITED, 'a/scripts/tool.js': SHIPPED },
        manifest: { files: { 'b/SKILL.md': SHIPPED } },
        groupOf: bySkill,
        force: true,
      });
      assert.deepEqual(brief(plan).slice(0, 3), [
        ['a/SKILL.md', 'taken', 'write'],
        ['a/references/guide.md', 'missing', 'write'],
        ['a/scripts/tool.js', 'current', 'none'],
      ]);
      assert.equal(plan.files['a/SKILL.md'], SHIPPED);
      assert.equal(plan.files['a/references/guide.md'], SHIPPED);
      assert.equal(plan.files['a/scripts/tool.js'], SHIPPED);
    });

    it("stays whole under --force when a folder or a link sits in a file's place", () => {
      const plan = planManagedFiles({
        source,
        project: { 'a/SKILL.md': NOT_A_FILE, 'a/scripts/tool.js': EDITED },
        manifest: null,
        groupOf: bySkill,
        force: true,
      });
      assert.deepEqual(brief(plan).slice(0, 3), [
        ['a/SKILL.md', 'taken', 'none'],
        ['a/references/guide.md', 'taken', 'none'],
        ['a/scripts/tool.js', 'taken', 'none'],
      ]);
      assert.ok(!Object.keys(plan.files).some((key) => key.startsWith('a/')));
    });

    it('is adopted when every file it has is the shipped one, and completed', () => {
      const plan = planManagedFiles({
        source,
        project: { 'a/SKILL.md': SHIPPED },
        manifest: null,
        groupOf: bySkill,
      });
      assert.deepEqual(brief(plan).slice(0, 3), [
        ['a/SKILL.md', 'current', 'none'],
        ['a/references/guide.md', 'missing', 'write'],
        ['a/scripts/tool.js', 'missing', 'write'],
      ]);
      assert.equal(plan.files['a/SKILL.md'], SHIPPED);
    });

    it("is the engine's once any file of it is recorded", () => {
      // A release adds a file where the author already has one of their own:
      // an edit to keep, in a skill that goes on being updated.
      const plan = planManagedFiles({
        source,
        project: {
          'a/SKILL.md': EARLIER,
          'a/references/guide.md': EDITED,
        },
        manifest: { files: { 'a/SKILL.md': EARLIER } },
        groupOf: bySkill,
      });
      assert.deepEqual(brief(plan).slice(0, 3), [
        ['a/SKILL.md', 'outdated', 'write'],
        ['a/references/guide.md', 'edited', 'none'],
        ['a/scripts/tool.js', 'missing', 'write'],
      ]);
    });

    it('is read file by file unless the caller names groups', () => {
      const plan = planManagedFiles({
        source,
        project: { 'a/SKILL.md': EDITED },
        manifest: null,
      });
      assert.deepEqual(brief(plan).slice(0, 3), [
        ['a/SKILL.md', 'edited', 'none'],
        ['a/references/guide.md', 'missing', 'write'],
        ['a/scripts/tool.js', 'missing', 'write'],
      ]);
    });
  });

  it('reads no inherited property as a file', () => {
    const plan = planManagedFiles({
      source: { constructor: SHIPPED },
      project: {},
      manifest: null,
    });
    assert.deepEqual(plan.entries[0].status, 'missing');
  });
});

describe('the manifest', () => {
  let dir;
  beforeEach(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mf-')));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('is written the way Prettier formats it', () => {
    seedPrettierConfig(dir);
    const file = path.join(dir, '.manifest.json');
    fs.writeFileSync(
      file,
      serializeManifest({
        note: 'A sentence long enough to run past eighty characters, as the real note does.',
        version: '2.0.0',
        files: { 'b/SKILL.md': SHIPPED, 'a/scripts/tool.js': EARLIER },
      }),
    );
    assert.equal(prettierCheck(dir, file), true);
    fs.writeFileSync(file, serializeManifest({ version: null, files: {} }));
    assert.equal(prettierCheck(dir, file), true);
  });

  it('round-trips, keys sorted', () => {
    const file = path.join(dir, 'm.json');
    fs.writeFileSync(
      file,
      serializeManifest({
        version: '2.0.0',
        files: { 'b/x.md': SHIPPED, 'a/x.md': EARLIER },
      }),
    );
    const read = readManifest(file);
    assert.equal(read.version, '2.0.0');
    assert.deepEqual(Object.keys(read.files), ['a/x.md', 'b/x.md']);
  });

  it('is null when there is none', () => {
    assert.equal(readManifest(path.join(dir, 'absent.json')), null);
  });

  it('refuses one that does not parse, rather than guess', () => {
    const file = path.join(dir, 'm.json');
    fs.writeFileSync(file, '{ "files": ');
    assert.throws(() => readManifest(file), {
      name: 'RefusalError',
      message: /not valid JSON/,
    });
  });

  it('refuses one from a newer schema', () => {
    const file = path.join(dir, 'm.json');
    fs.writeFileSync(file, '{ "schema": 99, "files": {} }');
    assert.throws(() => readManifest(file), /newer Coursewright/);
  });

  // Read as empty, each of these would forget what the author removed and
  // what the engine wrote.
  for (const [name, text, message] of [
    ['a schema given as a string', '{ "schema": "1", "files": {} }', /schema/],
    ['no schema at all', '{ "files": {} }', /schema/],
    ['a schema older than the first', '{ "schema": 0, "files": {} }', /schema/],
    ['files as a list', '{ "schema": 1, "files": [] }', /"files" object/],
    ['files as a string', '{ "schema": 1, "files": "x" }', /"files" object/],
    ['no files at all', '{ "schema": 1 }', /"files" object/],
    [
      'a hash that is not a string',
      '{ "schema": 1, "files": { "a/SKILL.md": 5 } }',
      /no hash for "a\/SKILL.md"/,
    ],
    ['a list in the place of the object', '[]', /JSON object/],
    ['null', 'null', /JSON object/],
  ]) {
    it(`refuses ${name}`, () => {
      const file = path.join(dir, 'm.json');
      fs.writeFileSync(file, text);
      assert.throws(() => readManifest(file), {
        name: 'RefusalError',
        message,
      });
    });
  }

  for (const key of [
    '../outside.md',
    '/etc/passwd',
    'a/../../b',
    'C:/x',
    'a\\b',
  ]) {
    it(`refuses a key that leaves its folder: ${key}`, () => {
      const file = path.join(dir, 'm.json');
      fs.writeFileSync(
        file,
        JSON.stringify({ schema: 1, files: { [key]: SHIPPED } }),
      );
      assert.throws(() => readManifest(file), /not a path inside its folder/);
    });
  }
});

describe('reading, planning and applying on disk', () => {
  let root;
  let source;
  let dest;
  let manifestFile;

  function write(base, key, text) {
    const file = path.join(base, ...key.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }

  function run(options = {}) {
    const state = readManagedState({
      sourceDir: source,
      destDir: dest,
      manifestFile,
    });
    const plan = planManagedFiles({ ...state, ...options });
    applyManagedPlan(plan, {
      sourceDir: source,
      destDir: dest,
      manifestFile,
      version: '2.0.0',
    });
    return plan;
  }

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mf-')));
    source = path.join(root, 'engine');
    dest = path.join(root, 'project', 'set');
    manifestFile = path.join(dest, '.manifest.json');
    write(source, 'a/SKILL.md', 'one\ntwo\n');
    write(source, 'a/scripts/tool.js', 'tool\n');
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('lists files with forward slashes and skips dot names', () => {
    write(source, '.DS_Store', 'x');
    write(source, 'a/.swp', 'x');
    assert.deepEqual(listFiles(source), ['a/SKILL.md', 'a/scripts/tool.js']);
  });

  it('reads a CRLF checkout of a shipped file as identical', () => {
    write(dest, 'a/SKILL.md', 'one\r\ntwo\r\n');
    const { source: shipped, project } = readManagedState({
      sourceDir: source,
      destDir: dest,
      manifestFile,
    });
    assert.equal(project['a/SKILL.md'], shipped['a/SKILL.md']);
    assert.equal(hashContent('one\r\ntwo\r\n'), hashContent('one\ntwo\n'));
    assert.notEqual(hashContent('one\ntwo'), hashContent('one\ntwo\n'));
  });

  it('keeps the manifest out of the files it describes', () => {
    run();
    run();
    const state = readManagedState({
      sourceDir: dest,
      destDir: dest,
      manifestFile,
    });
    assert.ok(!('.manifest.json' in state.source));
  });

  it('deletes a file no longer shipped and the folders it leaves empty', () => {
    run();
    fs.rmSync(path.join(source, 'a', 'scripts'), { recursive: true });
    const plan = run();
    assert.deepEqual(
      plan.entries.map(({ key, op }) => [key, op]),
      [
        ['a/SKILL.md', 'none'],
        ['a/scripts/tool.js', 'delete'],
      ],
    );
    assert.ok(!fs.existsSync(path.join(dest, 'a', 'scripts')));
    assert.ok(fs.existsSync(path.join(dest, 'a', 'SKILL.md')));
    assert.deepEqual(Object.keys(readManifest(manifestFile).files), [
      'a/SKILL.md',
    ]);
  });

  it('leaves a removed file out, run after run, until --force', () => {
    run();
    const tool = path.join(dest, 'a', 'scripts', 'tool.js');
    fs.rmSync(path.dirname(tool), { recursive: true });
    const recorded = readManifest(manifestFile).files['a/scripts/tool.js'];

    // The engine changes the file in the meantime: it stays out all the same.
    write(source, 'a/scripts/tool.js', 'tool, second edition\n');
    for (let i = 0; i < 2; i++) {
      const plan = run();
      assert.deepEqual(
        plan.entries.map(({ key, status, op }) => [key, status, op]),
        [
          ['a/SKILL.md', 'current', 'none'],
          ['a/scripts/tool.js', 'removed-locally', 'none'],
        ],
      );
      assert.ok(!fs.existsSync(path.dirname(tool)));
      assert.equal(
        readManifest(manifestFile).files['a/scripts/tool.js'],
        recorded,
      );
    }

    run({ force: true });
    assert.equal(fs.readFileSync(tool, 'utf8'), 'tool, second edition\n');
    assert.equal(
      readManifest(manifestFile).files['a/scripts/tool.js'],
      hashContent('tool, second edition\n'),
    );
  });

  it('never writes through a symlinked folder that leads out of the set', () => {
    const elsewhere = path.join(root, 'elsewhere');
    fs.mkdirSync(elsewhere);
    fs.mkdirSync(dest, { recursive: true });
    fs.symlinkSync(elsewhere, path.join(dest, 'a'), 'dir');
    const plan = run({ force: true });
    assert.ok(plan.entries.every((entry) => entry.op === 'none'));
    assert.deepEqual(fs.readdirSync(elsewhere), []);
  });

  it('never writes through a symlinked folder that leads to another one in the set', () => {
    // `a` linked to the author's own folder beside it: both paths are inside
    // the set, so containment alone lets the write through.
    write(dest, 'mine/SKILL.md', 'my own\n');
    fs.symlinkSync('mine', path.join(dest, 'a'), 'dir');
    const plan = run({ force: true });
    assert.deepEqual(
      plan.entries.map(({ key, status, op }) => [key, status, op]),
      [
        ['a/SKILL.md', 'edited', 'none'],
        ['a/scripts/tool.js', 'edited', 'none'],
      ],
    );
    assert.equal(
      fs.readFileSync(path.join(dest, 'mine', 'SKILL.md'), 'utf8'),
      'my own\n',
    );
    assert.deepEqual(fs.readdirSync(path.join(dest, 'mine')), ['SKILL.md']);
    assert.ok(fs.lstatSync(path.join(dest, 'a')).isSymbolicLink());
  });

  it('keeps a file that sits where a folder goes, and installs the rest', () => {
    write(source, 'b/SKILL.md', 'b\n');
    write(dest, 'a', 'a file, not a folder\n');
    const plan = run({ force: true });
    assert.deepEqual(
      plan.entries.map(({ key, status, op }) => [key, status, op]),
      [
        ['a/SKILL.md', 'edited', 'none'],
        ['a/scripts/tool.js', 'edited', 'none'],
        ['b/SKILL.md', 'missing', 'write'],
      ],
    );
    assert.equal(
      fs.readFileSync(path.join(dest, 'a'), 'utf8'),
      'a file, not a folder\n',
    );
    assert.equal(
      fs.readFileSync(path.join(dest, 'b', 'SKILL.md'), 'utf8'),
      'b\n',
    );
    assert.deepEqual(Object.keys(readManifest(manifestFile).files), [
      'b/SKILL.md',
    ]);
  });

  it('refuses a destination that is a file', () => {
    write(root, 'project/set', 'a file\n');
    assert.throws(run, { name: 'RefusalError', message: /is not a folder/ });
    assert.equal(fs.readFileSync(dest, 'utf8'), 'a file\n');
  });

  it('refuses a destination that is a link to nowhere', () => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.symlinkSync(path.join(root, 'nowhere'), dest, 'dir');
    assert.throws(run, { name: 'RefusalError', message: /is not a folder/ });
    assert.ok(!fs.existsSync(path.join(root, 'nowhere')));
  });

  it('refuses a destination below a file', () => {
    write(root, 'project', 'a file\n');
    assert.throws(run, { name: 'RefusalError', message: /is not a folder/ });
  });

  it('follows a destination that is a link to a folder', () => {
    const real = path.join(root, 'real');
    fs.mkdirSync(real);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.symlinkSync(real, dest, 'dir');
    run();
    assert.equal(
      fs.readFileSync(path.join(real, 'a', 'SKILL.md'), 'utf8'),
      'one\ntwo\n',
    );
  });

  it('refuses a manifest that is a folder', () => {
    fs.mkdirSync(manifestFile, { recursive: true });
    assert.throws(run, { name: 'RefusalError', message: /is a folder/ });
  });

  it('writes the manifest through a temp file of its own, then renames it', () => {
    const renames = [];
    const realRename = fs.renameSync;
    fs.renameSync = (from, to) => {
      renames.push([path.basename(from), to]);
      return realRename(from, to);
    };
    try {
      run();
    } finally {
      fs.renameSync = realRename;
    }
    assert.equal(renames.length, 1);
    assert.match(renames[0][0], /^\.manifest\.json\.tmp-\d+-[0-9a-f]{8}$/);
    assert.equal(renames[0][1], manifestFile);
    assert.deepEqual(
      fs.readdirSync(dest).filter((name) => name.includes('.tmp')),
      [],
    );
  });

  it('keeps the previous manifest whole when the write is cut short', () => {
    run();
    const before = fs.readFileSync(manifestFile, 'utf8');
    write(source, 'a/SKILL.md', 'one\ntwo\nthree\n');
    // Half the bytes reach the disk, then the process dies.
    const realWrite = fs.writeFileSync;
    fs.writeFileSync = (file, text, ...rest) => {
      if (!String(file).startsWith(manifestFile)) {
        return realWrite(file, text, ...rest);
      }
      realWrite(file, String(text).slice(0, 40), ...rest);
      throw new Error('cut short');
    };
    try {
      assert.throws(run, /cut short/);
    } finally {
      fs.writeFileSync = realWrite;
    }
    assert.equal(fs.readFileSync(manifestFile, 'utf8'), before);
    assert.deepEqual(
      fs.readdirSync(dest).filter((name) => name.includes('.tmp')),
      [],
    );
    // The next run reads it and finishes the job.
    assert.deepEqual(
      run().entries.map((entry) => entry.status),
      ['current', 'current'],
    );
  });

  it('reads no temp file a killed run left as a file of the set', () => {
    // A set whose manifest sits in the folder it ships from, under a name
    // without a dot: the temp file is skipped like the manifest itself.
    const inSource = path.join(source, 'manifest.json');
    write(
      source,
      'manifest.json',
      serializeManifest({ version: null, files: {} }),
    );
    write(source, 'manifest.json.tmp-4242-0a1b2c3d', '{ "schema": 1, "fi');
    const state = readManagedState({
      sourceDir: source,
      destDir: dest,
      manifestFile: inSource,
    });
    assert.deepEqual(Object.keys(state.source), [
      'a/SKILL.md',
      'a/scripts/tool.js',
    ]);
  });
});

describe('a set beyond one folder of text files', () => {
  let root;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cw-mf2-')));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  function write(base, key, content) {
    const file = path.join(base, ...key.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }

  it('hashes a binary by its bytes, so a CR in it counts', () => {
    const lf = Buffer.from([0x89, 0x50, 0x00, 0x0a, 0xff]);
    const crlf = Buffer.from([0x89, 0x50, 0x00, 0x0d, 0x0a, 0xff]);
    assert.notEqual(hashContent(lf), hashContent(crlf));
    // Not UTF-8, without a NUL byte: binary as well.
    assert.notEqual(
      hashContent(Buffer.from([0xc3, 0x0a])),
      hashContent(Buffer.from([0xc3, 0x0d, 0x0a])),
    );
    // Text keeps its normalisation, so no recorded hash changes.
    assert.equal(hashContent(Buffer.from('a\r\nb\r\n')), hashContent('a\nb\n'));
  });

  it('copies a binary byte for byte', () => {
    const source = path.join(root, 'engine');
    const dest = path.join(root, 'project');
    const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x00]);
    write(source, 'img/icon.png', bytes);
    const manifestFile = path.join(dest, '.m.json');
    const plan = planManagedFiles(
      readManagedState({ sourceDir: source, destDir: dest, manifestFile }),
    );
    applyManagedPlan(plan, {
      sourceDir: source,
      destDir: dest,
      manifestFile,
      version: '2.0.0',
    });
    assert.deepEqual(
      fs.readFileSync(path.join(dest, 'img', 'icon.png')),
      bytes,
    );
  });

  it('ships exactly the keys it is given, dot names included', () => {
    const source = path.join(root, 'starter');
    const dest = path.join(root, 'project');
    write(source, '.github/workflows/a.yml', 'a\n');
    write(source, 'README.md', 'not shipped\n');
    const state = readManagedState({
      sourceDir: source,
      destDir: dest,
      keys: ['.github/workflows/a.yml', '.github/workflows/gone.yml'],
      manifest: null,
    });
    assert.deepEqual(Object.keys(state.source), ['.github/workflows/a.yml']);
    const plan = planManagedFiles(state);
    applyManagedPlan(plan, {
      sourceDir: source,
      destDir: dest,
      manifestFile: null,
    });
    assert.equal(
      fs.readFileSync(path.join(dest, '.github', 'workflows', 'a.yml'), 'utf8'),
      'a\n',
    );
    assert.deepEqual(fs.readdirSync(dest), ['.github'], 'no manifest written');
  });

  it('round-trips further sets beside files, and checks their keys', () => {
    const file = path.join(root, 'm.json');
    fs.writeFileSync(
      file,
      serializeManifest({
        version: '2.0.0',
        files: { 'b.yml': 'h2', 'a.yml': 'h1' },
        sets: {
          blocks: { '.gitignore': 'h3' },
          scripts: { 'check:links': 'h4' },
        },
      }),
    );
    const manifest = readManifest(file, {
      sets: { blocks: 'path', scripts: 'name', absent: 'name' },
    });
    assert.deepEqual(manifest.blocks, { '.gitignore': 'h3' });
    assert.deepEqual(manifest.scripts, { 'check:links': 'h4' });
    assert.deepEqual(manifest.absent, {});
    assert.equal(readManifest(file).blocks, undefined, 'unnamed sets dropped');

    fs.writeFileSync(
      file,
      serializeManifest({
        version: '2.0.0',
        files: {},
        sets: { blocks: { '../outside': 'h' } },
      }),
    );
    assert.throws(
      () => readManifest(file, { sets: { blocks: 'path' } }),
      /not a path inside its folder/,
    );
  });

  it('tells a file from nothing and from a link or a folder', () => {
    write(root, 'dir/file.txt', 'x');
    assert.equal(entryAt(root, 'dir/file.txt'), 'file');
    assert.equal(entryAt(root, 'dir/none.txt'), 'missing');
    assert.equal(entryAt(root, 'dir/file.txt/below'), 'other');
    assert.equal(entryAt(root, 'dir'), 'other');
    assert.equal(entryAt(root, '../escape'), 'other');
    try {
      fs.symlinkSync(
        path.join(root, 'dir', 'file.txt'),
        path.join(root, 'link'),
      );
    } catch {
      return; // Windows without Developer Mode.
    }
    assert.equal(entryAt(root, 'link'), 'other');
  });
});
