const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { execFileSync } = require('child_process');

const {
  FrontmatterLanguageError,
  frontmatterLanguage,
  parseFrontmatter,
  serializeFrontmatter,
} = require('../../lib/convert/frontmatter');

/**
 * C-03: gray-matter runs a frontmatter block through the engine its first line
 * names, and its JavaScript engine is `eval`. Every file here would write a
 * marker file if any reader ran it; the tests read it every way the code base
 * does and assert that the marker never appears. The first test shows the
 * fixture is live: gray-matter left to itself does run it. That takes a
 * process of its own, because lib/convert/frontmatter.js removes every engine
 * but YAML from the gray-matter this process loads.
 */

let dir;
let marker;

/** A page whose `---js` block writes the marker when it is evaluated. */
function payload() {
  return [
    '---js',
    `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`,
    '---',
    '',
    'canvas_type: assignment',
    '',
    'Body text.',
    '',
  ].join('\n');
}

/**
 * A page with plain YAML frontmatter whose body opens with a `---js` block,
 * straight after the closing fence. No reader takes the second block for
 * frontmatter, but gray-matter's `stringify` parses a body it is handed as a
 * string, and that is how a rewrite of the page once ran it.
 */
function bodyPayload() {
  return ['---', 'title: Page', '---', bodyBlock()].join('\n');
}

function bodyBlock() {
  return [
    '---js',
    `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran')`,
    '---',
    '',
    'Body text.',
    '',
  ].join('\n');
}

/** Run `source` in a Node process that never loaded the code under test. */
function inFreshProcess(source, input) {
  execFileSync(process.execPath, ['-e', source], {
    cwd: path.join(__dirname, '..', '..'),
    input,
    stdio: ['pipe', 'ignore', 'ignore'],
  });
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-frontmatter-js-'));
  marker = path.join(dir, 'MARKER');
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** Swallow console output from a command driven as a function. */
async function quietly(fn) {
  const saved = [console.log, console.error, console.warn];
  console.log = console.error = console.warn = () => {};
  try {
    return await fn();
  } finally {
    [console.log, console.error, console.warn] = saved;
  }
}

describe('a frontmatter block with a language tag', () => {
  it('is code to gray-matter left to itself, which is why it is refused', () => {
    // The fixture is live: without the guard, reading the file runs it.
    inFreshProcess(
      "require('gray-matter')(require('fs').readFileSync(0, 'utf8'), {})",
      payload(),
    );
    assert.equal(fs.existsSync(marker), true);
  });

  it('finds no engine but YAML in the gray-matter the CLI loads', () => {
    const matter = require('gray-matter');
    assert.deepEqual(Object.keys(matter.engines), ['yaml']);
    // So a call that forgot the guard throws rather than runs the block.
    assert.throws(() => matter(payload(), {}), /"js" is not registered/);
    assert.equal(fs.existsSync(marker), false);
  });

  it('reads its language with gray-matter’s own rule', () => {
    assert.equal(frontmatterLanguage('---js\nx\n---\n'), 'js');
    assert.equal(frontmatterLanguage('﻿---coffee \r\nx\n---\n'), 'coffee');
    assert.equal(frontmatterLanguage('---\ntitle: A\n---\n'), '');
    assert.equal(frontmatterLanguage('--- \ntitle: A\n---\n'), '');
    assert.equal(frontmatterLanguage('----\nnot frontmatter\n'), '');
    assert.equal(frontmatterLanguage('No frontmatter.\n'), '');
  });

  it('is refused by parseFrontmatter, naming the file, and never run', () => {
    assert.throws(
      () => parseFrontmatter(payload(), 'course/01-a/01-page.md'),
      (err) =>
        err instanceof FrontmatterLanguageError &&
        /^course\/01-a\/01-page\.md: the frontmatter block opens with "---js"/.test(
          err.message,
        ),
    );
    assert.equal(fs.existsSync(marker), false);
  });

  it('is refused for every language, YAML spelled out included', () => {
    for (const tag of ['javascript', 'json', 'yaml', 'toml']) {
      assert.throws(
        () => parseFrontmatter(`---${tag}\n{}\n---\n`),
        FrontmatterLanguageError,
      );
    }
  });

  it('is an error in validate, and the scanner does not run it either', () => {
    const { scanCourse } = require('../../lib/convert/course-scanner');
    const { _validateModules } = require('../../cli/validate');
    const log = require('../../cli/logger');
    fs.mkdirSync(path.join(dir, '01-a'));
    fs.writeFileSync(path.join(dir, '01-a', '01-page.md'), payload());
    const savedWarn = log.warn;
    log.warn = () => {};
    let result;
    try {
      result = _validateModules(scanCourse(dir), dir, dir);
    } finally {
      log.warn = savedWarn;
    }
    assert.deepEqual(result.errors, [
      '01-a/01-page.md: the frontmatter block opens with "---js". Only YAML ' +
        'frontmatter is read, and a block in another language is refused ' +
        'rather than run: change the first line to "---" and write the block ' +
        'as YAML.',
    ]);
    assert.equal(fs.existsSync(marker), false);
  });

  it('is refused by rename-item, merge-items and split-item', async () => {
    const page = path.join(dir, '01-page.md');
    const other = path.join(dir, '02-other.md');
    fs.writeFileSync(page, payload());
    fs.writeFileSync(other, '---\ntitle: Other\n---\n\nText.\n');

    const byLanguage = (err) => err.cause instanceof FrontmatterLanguageError;
    const { _renameEntry } = require('../../cli/rename-item');
    await assert.rejects(
      quietly(() => _renameEntry(dir, '01-page.md', 'Renamed')),
      byLanguage,
    );
    const { _mergeFiles } = require('../../cli/merge-items');
    await assert.rejects(
      quietly(() => _mergeFiles(other, page, dir, { courseDir: dir })),
      byLanguage,
    );
    const { _splitFile } = require('../../cli/split-item');
    await assert.rejects(
      quietly(() => _splitFile(page, 1, 'Part 2', dir)),
      byLanguage,
    );
    assert.equal(fs.existsSync(marker), false);
    assert.equal(fs.readFileSync(page, 'utf8'), payload());
  });

  it('stops the website build, naming the file, before Docusaurus parses it', async () => {
    const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');
    const { createConfig } = require('../../lib/site/create-config');
    fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: T\n');
    fs.mkdirSync(path.join(dir, 'course'));
    const filePath = path.join(dir, 'course', '01-page.md');
    const { parseFrontMatter } = createConfig(dir).markdown;
    await assert.rejects(
      parseFrontMatter({
        filePath,
        fileContent: payload(),
        defaultParseFrontMatter: DEFAULT_PARSE_FRONT_MATTER,
      }),
      (err) =>
        err instanceof FrontmatterLanguageError &&
        err.message.startsWith(
          `${path.join('course', '01-page.md')}: the frontmatter`,
        ),
    );
    assert.equal(fs.existsSync(marker), false);

    // And YAML still reads, through Docusaurus's own parser.
    const parsed = await parseFrontMatter({
      filePath,
      fileContent: '---\ntitle: A\n---\n\nBody.\n',
      defaultParseFrontMatter: DEFAULT_PARSE_FRONT_MATTER,
    });
    assert.equal(parsed.frontMatter.title, 'A');
  });

  it('is code Docusaurus would run without that hook', async () => {
    const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');
    await DEFAULT_PARSE_FRONT_MATTER({
      filePath: path.join(dir, 'x.md'),
      fileContent: payload(),
    });
    assert.equal(fs.existsSync(marker), true);
  });

  it('is code to gray-matter’s stringify when it opens the body', () => {
    // Live again: handed the body as a string, stringify parses and runs it.
    inFreshProcess(
      // It throws afterwards, having no way to write a JavaScript block.
      "try { require('gray-matter').stringify(require('fs').readFileSync(0, 'utf8'), {}) } catch {}",
      bodyBlock(),
    );
    assert.equal(fs.existsSync(marker), true);
  });

  it('is kept as body text by serializeFrontmatter, and never run', () => {
    const parsed = parseFrontmatter(bodyPayload(), 'course/01-a/01-page.md');
    assert.deepEqual(parsed.data, { title: 'Page' });
    assert.equal(parsed.content, bodyBlock());
    assert.equal(
      serializeFrontmatter({ title: 'Renamed' }, parsed.content),
      `---\ntitle: Renamed\n---\n${bodyBlock()}`,
    );
    assert.equal(fs.existsSync(marker), false);
  });

  it('keeps a YAML block that opens the body out of the frontmatter', () => {
    // The same parse once merged these keys into the page's own and dropped
    // the block from the body.
    const body = '---\ncanvas_type: assignment\n---\n\nText.\n';
    assert.equal(
      serializeFrontmatter({ title: 'A' }, body),
      `---\ntitle: A\n---\n${body}`,
    );
  });

  it('is not run by a rename, a merge or a split of a page whose body opens with one', async () => {
    /** A module folder of its own per command, since each renumbers it. */
    const moduleWith = (name) => {
      const moduleDir = path.join(dir, name);
      fs.mkdirSync(moduleDir);
      fs.writeFileSync(path.join(moduleDir, '01-page.md'), bodyPayload());
      fs.writeFileSync(
        path.join(moduleDir, '02-other.md'),
        '---\ntitle: Other\n---\n\nText.\n',
      );
      return moduleDir;
    };

    const renamed = moduleWith('01-rename');
    const { _renameEntry } = require('../../cli/rename-item');
    await quietly(() => _renameEntry(renamed, '01-page.md', 'Renamed'));
    assert.equal(fs.existsSync(marker), false);
    const after = fs.readFileSync(path.join(renamed, '01-renamed.md'), 'utf8');
    assert.ok(after.startsWith('---\ntitle: Renamed\n---\n'));
    assert.ok(after.endsWith(bodyBlock()), 'the block is still body text');

    const merged = moduleWith('02-merge');
    const { _mergeFiles } = require('../../cli/merge-items');
    await quietly(() =>
      _mergeFiles(
        path.join(merged, '02-other.md'),
        path.join(merged, '01-page.md'),
        merged,
        { courseDir: dir },
      ),
    );
    assert.equal(fs.existsSync(marker), false);
    // The merged page is the one file left, renumbered to close the gap.
    const [kept] = fs.readdirSync(merged);
    assert.match(fs.readFileSync(path.join(merged, kept), 'utf8'), /^---js$/m);

    const split = moduleWith('03-split');
    const { _splitFile } = require('../../cli/split-item');
    await quietly(() =>
      _splitFile(path.join(split, '01-page.md'), 2, 'Part 2', split),
    );
    assert.equal(fs.existsSync(marker), false);
    assert.match(
      fs.readFileSync(path.join(split, '01-page.md'), 'utf8'),
      /^---js$/m,
    );
  });

  it('is read for no keys by the extension’s own parser', () => {
    const { readFrontmatter } = require('../../vscode/helpers');
    const page = path.join(dir, '01-page.md');
    fs.writeFileSync(
      page,
      '---js\n({ canvas_type: "assignment",\ntitle: "Code" })\n---\n',
    );
    assert.deepEqual(readFrontmatter(page), {
      canvasType: 'page',
      title: null,
      externalUrl: null,
    });
  });
});
