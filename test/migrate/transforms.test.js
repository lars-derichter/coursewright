const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  migratePackageJson,
  packageNameFor,
} = require('../../lib/migrate/package-json');
const {
  OWN_LINES_HEADER,
  migrateGitignore,
} = require('../../lib/migrate/gitignore');

const LEGACY = {
  name: 'coursewright',
  version: '1.10.0',
  private: true,
  description: 'tooling',
  license: 'MIT',
  bin: { course: './cli/index.js' },
  scripts: { start: 'node cli/index.js preview', lint: 'eslint .' },
  dependencies: { clsx: '^2.1.0', react: '^19.2.8', prettier: '^3.9.6' },
  devDependencies: { eslint: '^10.0.0' },
  engines: { node: '>=24.0.0' },
};

const STARTER = {
  name: 'my-course',
  version: '0.0.0',
  private: true,
  description: 'A course',
  scripts: { start: 'course preview', check: 'course check' },
  dependencies: { coursewright: '^2.0.0', react: '^19.2.8' },
  devDependencies: { prettier: '^3.9.6' },
  engines: { node: '>=24.0.0' },
};

function run(course, extra = {}) {
  return migratePackageJson({
    course,
    legacy: LEGACY,
    starter: STARTER,
    version: '2.0.0-beta.1',
    folder: 'My Course!',
    keepClsx: false,
    ...extra,
  });
}

describe('migratePackageJson', () => {
  it('turns the tooling package into a thin project', () => {
    const { data } = run({
      ...LEGACY,
      scripts: { ...LEGACY.scripts, mine: 'x' },
    });
    assert.deepEqual(data, {
      name: 'my-course',
      version: '0.0.0',
      private: true,
      description: 'A course',
      scripts: { start: 'course preview', check: 'course check', mine: 'x' },
      dependencies: { coursewright: '^2.0.0-beta.1', react: '^19.2.8' },
      devDependencies: { prettier: '^3.9.6' },
      engines: { node: '>=24.0.0' },
    });
  });

  it("keeps what the author changed: name, licence, a dependency's range", () => {
    const { data } = run({
      ...LEGACY,
      name: 'web-course',
      version: '3.1.0',
      license: 'CC-BY-4.0',
      dependencies: {
        ...LEGACY.dependencies,
        react: '^19.3.0',
        marked: '^1.0.0',
      },
    });
    assert.equal(data.name, 'web-course');
    assert.equal(data.version, '3.1.0');
    assert.equal(data.license, 'CC-BY-4.0');
    assert.equal(data.dependencies.react, '^19.3.0');
    assert.equal(data.dependencies.marked, '^1.0.0');
  });

  it("reports a script of the author's own that the starter's replaces", () => {
    // `check` is a script the starter has and this 1.x never had.
    const { data, notes } = run({
      ...LEGACY,
      scripts: { ...LEGACY.scripts, check: 'node tools/my-check.js' },
    });
    assert.equal(data.scripts.check, 'course check');
    assert.ok(
      notes.some((note) =>
        /scripts\.check: your command "node tools\/my-check\.js" is replaced/.test(
          note,
        ),
      ),
      notes.join('\n'),
    );
    assert.deepEqual(run(LEGACY).notes, []);
  });

  it('keeps clsx only when told the author imports it', () => {
    assert.equal(
      run(LEGACY, { keepClsx: true }).data.dependencies.clsx,
      '^2.1.0',
    );
    assert.equal(run(LEGACY).data.dependencies.clsx, undefined);
  });

  it('changes nothing in its own output', () => {
    const first = run(
      { ...LEGACY, scripts: { ...LEGACY.scripts, mine: 'x' } },
      {
        keepClsx: true,
      },
    ).data;
    const second = run(first, { keepClsx: true });
    assert.deepEqual(second.data, first);
    assert.deepEqual(second.changes, []);
  });

  it('makes a package name of a folder name', () => {
    assert.equal(packageNameFor('My Course!'), 'my-course');
    assert.equal(packageNameFor('_web 2'), 'web-2');
    assert.equal(packageNameFor('coursewright'), 'my-course');
    assert.equal(packageNameFor('!!!'), 'my-course');
  });
});

describe('migrateGitignore', () => {
  const legacy = 'node_modules/\n.vscode-test/\nexports/\n';
  const starter =
    '# coursewright:begin\nnode_modules/\nexports/\n# coursewright:end\n';

  it("keeps the author's lines below the starter's file", () => {
    const result = migrateGitignore({
      course: `${legacy}notes/\n`,
      legacy,
      starter,
    });
    assert.equal(result.text, `${starter}\n${OWN_LINES_HEADER}\nnotes/\n`);
    assert.deepEqual(result.own, ['notes/']);
  });

  it('keeps a rule of 1.x that is in use and that the starter lacks', () => {
    const legacy = 'node_modules/\n*.vsix\ndist/\n# a comment\n';
    const starter = '# coursewright:begin\nnode_modules/\n# coursewright:end\n';
    const input = {
      course: `${legacy}mine/\n`,
      legacy,
      starter,
      inUse: ['node_modules/', 'dist/', '# a comment', 'mine/'],
    };
    const merged = migrateGitignore(input);
    assert.deepEqual(merged.own, ['mine/']);
    assert.deepEqual(merged.kept, ['dist/']);
    assert.equal(
      merged.text,
      `${starter}\n${OWN_LINES_HEADER}\nmine/\ndist/\n`,
    );
    // Its own output, with the rule still in use, and then no longer.
    assert.equal(
      migrateGitignore({ ...input, course: merged.text }).text,
      merged.text,
    );
    assert.equal(
      migrateGitignore({ ...input, course: merged.text, inUse: [] }).text,
      `${starter}\n${OWN_LINES_HEADER}\nmine/\n`,
    );
  });

  it('says which removed rule the starter ignores again', () => {
    const result = migrateGitignore({
      course: 'node_modules/\n.vscode-test/\n',
      legacy,
      starter,
    });
    assert.equal(result.text, starter);
    assert.deepEqual(result.reinstated, ['exports/']);
  });

  it('changes nothing in its own output', () => {
    const once = migrateGitignore({
      course: `${legacy}notes/\r\n`,
      legacy,
      starter,
    });
    const twice = migrateGitignore({ course: once.text, legacy, starter });
    assert.equal(twice.text, once.text);
  });
});
