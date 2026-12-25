const { after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  builtInStyles,
  displayPath,
  resolveStyle,
  resolveAsset,
  resolveStyleDir,
  styleFiles,
  SHARED_ASSETS,
  STYLES_DIR,
} = require('../../lib/export/style-resolver');

// These run against the repo's own export-styles/ folder: the point is to catch
// a style that has been moved, renamed or left incomplete.
describe('resolveStyleDir', () => {
  it('treats a bare name as a built-in style shipped with the package', () => {
    assert.strictEqual(
      resolveStyleDir('generic'),
      path.join(STYLES_DIR, 'generic'),
    );
    assert.strictEqual(
      STYLES_DIR,
      path.join(
        require('../../cli/project-root').PACKAGE_ROOT,
        'export-styles',
      ),
    );
  });

  it('treats a path as relative to the project root', () => {
    assert.ok(
      resolveStyleDir('sources/mine').endsWith(path.join('sources', 'mine')),
    );
  });
});

describe('resolveAsset', () => {
  const styleDir = resolveStyleDir('generic');

  it('resolves pipeline files at the root of export-styles/', () => {
    for (const filename of SHARED_ASSETS) {
      assert.strictEqual(
        resolveAsset(filename, undefined, styleDir),
        path.join(STYLES_DIR, filename),
      );
    }
  });

  it('resolves look files inside the selected style', () => {
    assert.strictEqual(
      resolveAsset('template.typ', undefined, styleDir),
      path.join(styleDir, 'template.typ'),
    );
  });

  it('lets an explicit override win', () => {
    // Absolute by the host's own reckoning: an override is resolved against the
    // cwd, and on Windows `/tmp/mine.typ` names no drive, so resolving it
    // returns a path with the cwd's drive grafted on rather than the string
    // passed in. A path the platform already calls complete comes back as is.
    const override = path.resolve('/tmp/mine.typ');
    assert.strictEqual(
      resolveAsset('template.typ', override, styleDir),
      override,
    );
  });
});

describe('resolveStyle', () => {
  it('resolves every shipped style to files that exist', () => {
    for (const name of builtInStyles()) {
      const style = resolveStyle({ style: name });
      assert.strictEqual(style.name, name);
      for (const key of [
        'template',
        'referenceDoc',
        'filter',
        'defaultsFile',
        'sample',
      ]) {
        assert.ok(
          fs.existsSync(style[key]),
          `${name}: missing ${key} at ${style[key]}`,
        );
      }
    }
  });

  it('ships a cover logo with every style', () => {
    for (const name of builtInStyles()) {
      const { logo } = resolveStyle({ style: name });
      assert.ok(logo && fs.existsSync(logo), `${name}: missing logo.png`);
    }
  });

  it('ships generic as the one built-in style, with no fonts', () => {
    assert.deepStrictEqual(builtInStyles(), ['generic']);
    assert.strictEqual(resolveStyle({ style: 'generic' }).fontsDir, null);
  });

  it('refuses a name that is no built-in, naming them and the path form', () => {
    assert.throws(
      () => resolveStyle({ style: 'thomas-more' }),
      (err) => {
        assert.strictEqual(err.name, 'RefusalError');
        assert.strictEqual(
          err.message,
          '"thomas-more" is not a built-in export style. The built-in ' +
            'style is generic; `export.style` in course.config.yml, and ' +
            '--style, also take the path of a style folder in the project, ' +
            'such as sources/my-style. See ' +
            'node_modules/coursewright/docs/export-styling.md.',
        );
        return true;
      },
    );
  });

  it('refuses a path that names no folder', () => {
    assert.throws(
      () => resolveStyle({ style: 'sources/no-such-style' }),
      /The export style "sources\/no-such-style" names no folder: .*no-such-style does not exist\. The built-in style is generic;/,
    );
  });
});

describe('displayPath', () => {
  const root = path.resolve('/project');

  it('names a path inside the project relative to it', () => {
    assert.strictEqual(
      displayPath(path.join(root, 'export-styles', 'generic'), root),
      path.join('export-styles', 'generic'),
    );
  });

  it('names a path outside the project in full', () => {
    // A built-in once the package is a dependency: `../../node_modules/…`
    // would be the relative spelling.
    const builtIn = path.resolve('/elsewhere/coursewright/export-styles');
    assert.strictEqual(displayPath(builtIn, root), builtIn);
  });
});

describe('styleFiles', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw style é '));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const styleDir = path.join(root, 'style');
  const userDir = path.join(root, 'export-style');
  for (const [dir, names] of [
    [styleDir, ['template.typ', 'reference.docx', 'logo.png', 'banner.png']],
    [userDir, ['logo.png', 'filter.lua', '.DS_Store', 'parts.typ']],
    [path.join(styleDir, 'fonts'), ['a.ttf']],
  ]) {
    fs.mkdirSync(dir, { recursive: true });
    for (const name of names) fs.writeFileSync(path.join(dir, name), '');
  }

  it("names what a template may read, the project's own copy first", () => {
    assert.deepEqual(Object.fromEntries(styleFiles(styleDir, userDir)), {
      'banner.png': path.join(styleDir, 'banner.png'),
      'logo.png': path.join(userDir, 'logo.png'),
      'parts.typ': path.join(userDir, 'parts.typ'),
    });
  });

  it('is content without a folder of overrides', () => {
    assert.deepEqual(
      [...styleFiles(styleDir, path.join(root, 'none')).keys()],
      ['banner.png', 'logo.png'],
    );
  });
});
