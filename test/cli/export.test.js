const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  buildLinkContext,
  collectVar,
  exportSlug,
  parseFormat,
  resolveMarkdownOutput,
  resolveMode,
} = require('../../cli/export');
const { flattenItems } = require('../../lib/convert/course-scanner');
const { getLabels } = require('../../lib/config/labels');
const { buildPlainMarkdown } = require('../../lib/export/plain-markdown');
const {
  buildCombinedMarkdown,
  contentsDepth,
} = require('../../lib/export/assemble');
const { RefusalError } = require('../../lib/errors');
const { rewriteCrossLinks } = require('../../lib/export/preprocess');
const { SCHEMA_VERSION } = require('../../lib/project/sync-file');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');

describe('exportSlug', () => {
  const labels = getLabels('en');

  it('slugs a course title', () => {
    assert.equal(
      exportSlug('Programming Fundamentals', labels),
      'programming-fundamentals',
    );
  });

  it('strips accents and punctuation', () => {
    assert.equal(
      exportSlug('Résumé du cours (2526)', labels),
      'resume-du-cours-2526',
    );
  });

  it('falls back to the course label when the title slugs to nothing', () => {
    // slugify keeps only [a-z0-9], so a non-Latin title has nothing to keep.
    assert.equal(exportSlug('数据结构', labels), 'course');
    assert.equal(exportSlug('🎓', getLabels('nl')), 'cursus');
  });

  it('falls back to a literal when the label is overridden to nothing', () => {
    const odd = getLabels('en', { export: { course_title: '📘' } });
    assert.equal(exportSlug('🎓', odd), 'course');
  });

  it('caps a long title without leaving a trailing hyphen', () => {
    const slug = exportSlug('word '.repeat(100), labels);
    assert.ok(slug.length <= 100, `too long: ${slug.length}`);
    assert.doesNotMatch(slug, /-$/);
  });
});

describe('parseFormat', () => {
  it('accepts md', () => {
    assert.equal(parseFormat('md'), 'md');
  });

  it('is case-insensitive', () => {
    assert.equal(parseFormat('MD'), 'md');
    assert.equal(parseFormat('Docx'), 'docx');
  });

  it('defaults to pdf when nothing was asked for', () => {
    assert.equal(parseFormat(undefined), 'pdf');
    assert.equal(parseFormat(''), 'pdf');
  });

  it('names the three formats when it refuses one', () => {
    assert.throws(() => parseFormat('epub'), /pdf, docx or md/);
  });
});

describe('collectVar', () => {
  it('collects each variable, with every `=` but the first in its value', () => {
    const first = collectVar('mainfont=Georgia', {});
    assert.deepEqual(collectVar(' a = b=c', first), {
      mainfont: 'Georgia',
      a: ' b=c',
    });
    assert.deepEqual(collectVar('margin='), { margin: '' });
  });

  it('refuses a name the document itself goes to the template by', () => {
    const { status, stderr } = spawnSync(
      process.execPath,
      [CLI, 'export', '--var', 'body=gone'],
      { encoding: 'utf8', timeout: 30000 },
    );
    assert.equal(status, 1);
    assert.equal(
      stderr.trim(),
      "error: option '--var <key=value>' argument 'body=gone' is invalid. " +
        'The text of the document goes to a template by the name body, so ' +
        'give yours another.',
    );
    assert.deepEqual(collectVar('bodyfont=Georgia'), { bodyfont: 'Georgia' });
  });

  it('refuses one without a value in a line of its own, not a stack trace', () => {
    for (const value of ['margin', '=2cm']) {
      const { status, stderr } = spawnSync(
        process.execPath,
        [CLI, 'export', '--var', value],
        { encoding: 'utf8', timeout: 30000 },
      );
      assert.equal(status, 1);
      assert.equal(
        stderr.trim(),
        `error: option '--var <key=value>' argument '${value}' is invalid. ` +
          'Write it as key=value, for instance --var margin=2cm.',
      );
    }
  });
});

describe('resolveMarkdownOutput', () => {
  const exportsDir = path.join(os.tmpdir(), 'cw-exports-fixed');

  it('defaults to <exportsDir>/<slug>.md', () => {
    assert.equal(
      resolveMarkdownOutput('01-getting-started', {}, exportsDir),
      path.join(exportsDir, '01-getting-started.md'),
    );
  });

  it('lets -o win, resolved absolute', () => {
    assert.equal(
      resolveMarkdownOutput('toc', { output: 'pack.md' }, exportsDir),
      path.resolve('pack.md'),
    );
  });

  it('refuses to write over the TOC file it just read', () => {
    // `--toc exports/toc.md` slugs to `toc`, so the default output is the very
    // file the run read its item list from.
    assert.throws(
      () =>
        resolveMarkdownOutput(
          'toc',
          { toc: path.join(exportsDir, 'toc.md') },
          exportsDir,
        ),
      /would overwrite the TOC file/,
    );
  });

  it('refuses it however the TOC path was spelled', () => {
    const relative = path.relative(
      process.cwd(),
      path.join(exportsDir, 'toc.md'),
    );
    assert.throws(
      () => resolveMarkdownOutput('toc', { toc: relative }, exportsDir),
      /would overwrite the TOC file/,
    );
  });

  it('allows a TOC export once -o points elsewhere', () => {
    assert.equal(
      resolveMarkdownOutput(
        'toc',
        { toc: path.join(exportsDir, 'toc.md'), output: 'pack.md' },
        exportsDir,
      ),
      path.resolve('pack.md'),
    );
  });
});

describe('export label wiring', () => {
  // buildCombinedMarkdown falls back to getLabels(meta.lang) when the caller
  // passes no label set, which resolves the language but silently drops any
  // per-label override from course.config.yml. Overrides then show in the
  // preview and not in the PDF. Running the real export needs pandoc, so pin
  // the wiring at the source, as the VS Code extension tests do.
  const source = fs.readFileSync(
    path.join(__dirname, '..', '..', 'cli', 'export.js'),
    'utf8',
  );

  it('hands the resolved labels to buildCombinedMarkdown', () => {
    const call = source.slice(
      source.indexOf('buildCombinedMarkdown(mode.groups'),
    );
    const ctx = call.slice(0, call.indexOf('});'));
    assert.match(ctx, /^\s*labels,$/m);
  });

  it('hands them to buildPlainMarkdown too', () => {
    // Same drop, same symptom, in the markdown flavour: without this the pack
    // takes getLabels(meta.lang) and every per-label override is lost.
    const call = source.slice(source.indexOf('buildPlainMarkdown(mode.groups'));
    const ctx = call.slice(0, call.indexOf('});'));
    assert.match(ctx, /^\s*labels,$/m);
  });

  it('dispatches to markdown before the pandoc preflight', () => {
    // -f md needs no pandoc and no typst, so the preflight must never see it.
    const body = source.slice(source.indexOf('async function exportCmd'));
    assert.ok(
      body.indexOf('exportMarkdown(') < body.indexOf('preflight('),
      'the md dispatch has to sit above the preflight call',
    );
  });
});

describe('buildLinkContext', () => {
  // Export reads .canvas-sync.json for one thing: the Canvas id of every item,
  // so a cross-link whose target falls outside the export can be footnoted with
  // a URL instead of silently going flat. It writes nothing to Canvas.
  const BASE_URL = 'https://school.instructure.com';
  const state = (courseId) => ({
    schema_version: SCHEMA_VERSION,
    canvas_base_url: BASE_URL,
    course_id: courseId,
    modules: {
      '01-intro': {
        canvas_module_id: 9,
        name: 'Intro',
        position: 1,
        item_order: ['01-intro/01-welcome.md'],
        items: {
          '01-intro/01-welcome.md': { canvas_type: 'page', canvas_id: 77 },
        },
      },
    },
    icons: {},
    files: {},
  });

  let dir;
  let file;
  let envBefore;
  const ENV_KEYS = ['CANVAS_API_URL', 'CANVAS_COURSE_ID'];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-'));
    file = path.join(dir, '.canvas-sync.json');
    envBefore = ENV_KEYS.map((key) => [key, process.env[key]]);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    for (const [key, value] of envBefore) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function write(data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
  }

  /**
   * The environment as a loaded `.env` naming this course leaves it. The
   * reader takes no environment to inject, so the process's own is set: what
   * these tests pin is that it is never consulted.
   */
  function envNames(courseId) {
    process.env.CANVAS_API_URL = BASE_URL;
    process.env.CANVAS_COURSE_ID = String(courseId);
  }

  it('builds the link map from a matching state', () => {
    write(state(4242));
    envNames(4242);
    const ctx = buildLinkContext({ file });
    assert.equal(ctx.courseId, 4242);
    assert.deepEqual(ctx.linkMap.get('01-intro/01-welcome.md'), {
      canvasType: 'page',
      canvasId: 77,
    });
  });

  it('builds it just the same when `.env` names another course', () => {
    // loadState refuses a state describing a different Canvas course, because
    // the ids in it would let a push delete objects in the course they came
    // from. Export makes no writes, so that refusal is not its to inherit —
    // and being caught rather than skipped, it used to turn an export into one
    // with every cross-link quietly unresolved rather than either working or
    // saying anything.
    write(state(4242));
    envNames(9999);
    const ctx = buildLinkContext({ file });
    assert.ok(ctx.linkMap, 'A mismatched `.env` emptied the link map');
    assert.deepEqual(ctx.linkMap.get('01-intro/01-welcome.md'), {
      canvasType: 'page',
      canvasId: 77,
    });
  });

  it('takes the course id from the state, not the environment', () => {
    // Which id the footnote URL is built from decides whether it resolves at
    // all: `canvas_id` 77 is a page in course 4242 and means nothing in 9999,
    // so the two halves of /courses/:id/pages/:id have to come from one place.
    write(state(4242));
    envNames(9999);
    const ctx = buildLinkContext({ file });
    assert.equal(ctx.courseId, 4242);
  });

  it('hands out no course id when the state claims no course', () => {
    // `course_id: 0` is how the state spells "no course named" — emptyState
    // writes it when CANVAS_COURSE_ID is unset, and a hand-repaired file is a
    // documented way to arrive at one. Until export skipped the env check,
    // assertStateMatchesEnv stamped the environment's id on the way through and
    // this shape never reached the link map.
    write(state(0));
    envNames(4242);
    const ctx = buildLinkContext({ file });
    assert.equal(
      ctx.courseId,
      undefined,
      'A course id of 0 footnotes /courses/0/… , which resolves nowhere',
    );
    // The rows themselves are still known; it is only the course that is not.
    assert.ok(ctx.linkMap.get('01-intro/01-welcome.md'));
  });

  it('degrades to plain text rather than footnoting a course-less URL', () => {
    // The consequence the guard above exists for, through the real consumer:
    // no course id means rewriteCrossLinks unlinks the target, exactly as it
    // does for one the link map has never heard of.
    write(state(0));
    envNames(4242);
    const ctx = buildLinkContext({ file });
    const out = rewriteCrossLinks('[Welcome](01-welcome.md)', '01-intro/x.md', {
      includedPaths: new Set(),
      anchorFor: (p) => p,
      linkMap: ctx.linkMap,
      courseId: ctx.courseId,
    });
    assert.equal(out, 'Welcome');
    assert.doesNotMatch(out, /courses\/0\//);
  });

  it('still gives no context for a state file this version cannot read', () => {
    // An export is worth finishing without footnotes; it is not worth failing
    // over a schema it cannot parse, or over a file that is not JSON.
    write({ ...state(4242), schema_version: SCHEMA_VERSION + 1 });
    assert.deepEqual(buildLinkContext({ file }), {});
    fs.writeFileSync(file, '<<<<<<< HEAD\n{}\n', 'utf8');
    assert.deepEqual(buildLinkContext({ file }), {});
  });

  it('keeps the rows it can read from a state the sync would refuse', () => {
    // `loadState` refuses a file with a malformed row, because a sync that
    // guessed would write to the wrong object. A footnote risks nothing, so
    // the rows that are rows still resolve.
    const data = state(4242);
    data.modules['01-intro'].items['01-intro/02-broken.md'] = 'not a row';
    data.modules['02-odd'] = 'not a module';
    write(data);
    const ctx = buildLinkContext({ file });
    assert.deepEqual([...ctx.linkMap.keys()], ['01-intro/01-welcome.md']);
    assert.equal(ctx.courseId, 4242);
  });

  it('returns empty context when nothing has been synced', () => {
    assert.deepEqual(buildLinkContext({ file }), {});
  });
});

/** A scanned page node, in the shape scanCourse returns one. */
function pageNode(relativePath, title, indent = 0) {
  return {
    type: 'item',
    canvasType: 'page',
    relativePath,
    file: path.posix.basename(relativePath),
    title,
    rawMd: `${title} body.\n`,
    frontmatter: { export: true },
    indent,
  };
}

/**
 * The index indexCourse builds, for two modules: `01-a` holds a loose page and
 * a subfolder `02-sub` with one page in it, `02-b` one loose page. Every page
 * is flagged, so `--flagged` keeps them all.
 */
function subfolderIndex() {
  const deep = pageNode('01-a/02-sub/01-deep.md', 'Deep', 1);
  const modules = [
    {
      folderName: '01-a',
      moduleName: 'A',
      items: [
        pageNode('01-a/01-loose.md', 'Loose'),
        {
          type: 'subheader',
          folderName: '02-sub',
          title: 'Sub',
          items: [deep],
        },
      ],
    },
    {
      folderName: '02-b',
      moduleName: 'B',
      items: [pageNode('02-b/01-other.md', 'Other')],
    },
  ];
  const byPath = new Map();
  for (const mod of modules) {
    for (const node of flattenItems(mod.items)) {
      if (node.type !== 'item') continue;
      byPath.set(node.relativePath, {
        item: node,
        moduleFolder: mod.folderName,
        moduleName: mod.moduleName,
      });
    }
  }
  return { index: { modules, byPath }, deep };
}

/** Every node a resolved mode will hand the builders, subheaders included. */
function nodesOf(mode) {
  return mode.groups.flatMap((g) => flattenItems(g.items));
}

describe('resolveMode with a subfolder page', () => {
  // A selection flattens the course to items and so drops the subfolder's
  // heading. The page under it used to keep its `indent: 1` all the same, and
  // came out one level deeper than its neighbours under a heading that was
  // never emitted: an H3 straight after the module's H1 in a course export.
  // `/study-pack-build` pairs pages by H2, so that page escaped its check.
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-mode-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function assertItemLevel(mode) {
    const nodes = nodesOf(mode);
    assert.ok(
      nodes.every((n) => n.type === 'item'),
      'A selection carries no subheader',
    );
    assert.ok(
      nodes.some((n) => n.relativePath === '01-a/02-sub/01-deep.md'),
      'The subfolder page is in the selection',
    );
    for (const n of nodes) assert.equal(n.indent, 0, n.relativePath);
  }

  it('puts a --toc selection at item level', () => {
    const { index } = subfolderIndex();
    const toc = path.join(dir, 'toc.md');
    fs.writeFileSync(
      toc,
      '- 01-a/01-loose.md\n- 01-a/02-sub/01-deep.md\n- 02-b/01-other.md\n',
      'utf8',
    );
    assertItemLevel(resolveMode([], { toc }, index));
  });

  it('puts --flagged on the whole course at item level', () => {
    const { index } = subfolderIndex();
    assertItemLevel(resolveMode([], { flagged: true }, index));
  });

  it('puts -m --flagged at item level', () => {
    const { index } = subfolderIndex();
    assertItemLevel(resolveMode([], { module: '01-a', flagged: true }, index));
  });

  it('leaves the scanned node as it was', () => {
    // byPath and the scanned modules share the node, and a whole-module export
    // later in the same process would read the indent this one zeroed.
    const { index, deep } = subfolderIndex();
    resolveMode([], { flagged: true }, index);
    resolveMode([], { module: '01-a', flagged: true }, index);
    assert.equal(deep.indent, 1);
    assert.equal(index.byPath.get('01-a/02-sub/01-deep.md').item, deep);
  });

  it('keeps the subheader and its indent in a whole-module export', () => {
    const { index } = subfolderIndex();
    const nodes = nodesOf(resolveMode([], { module: '01-a' }, index));
    assert.ok(nodes.some((n) => n.type === 'subheader' && n.title === 'Sub'));
    const deep = nodes.find((n) => n.relativePath === '01-a/02-sub/01-deep.md');
    assert.equal(deep.indent, 1);
  });

  it('renders the subfolder page as H2 in a course-regime selection', () => {
    // The symptom itself: module H1, every page H2, no H3 anywhere.
    const { index } = subfolderIndex();
    const mode = resolveMode([], { flagged: true }, index);
    assert.equal(mode.regime, 'course');
    const md = buildPlainMarkdown(
      mode.groups,
      { regime: mode.regime },
      { courseDir: dir },
    );
    assert.match(md, /^## Deep$/m);
    assert.doesNotMatch(md, /^###/m);
    assert.doesNotMatch(md, /^## Sub$/m);
  });
});

describe('resolveMode with a curated TOC', () => {
  // A TOC is an order the author chose. It used to go through the same
  // grouping as --flagged, which rebuilt the groups in course order and merged
  // a module's entries wherever the TOC had separated them.
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-toc-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function tocMode(lines) {
    const { index } = subfolderIndex();
    const toc = path.join(dir, 'toc.md');
    fs.writeFileSync(toc, lines.map((l) => `- ${l}\n`).join(''), 'utf8');
    return resolveMode([], { toc }, index);
  }

  it('keeps the TOC order across modules', () => {
    // Beta, Alpha, Gamma: Beta and Gamma in 01-a, Alpha in 02-b.
    const mode = tocMode([
      '01-a/02-sub/01-deep.md',
      '02-b/01-other.md',
      '01-a/01-loose.md',
    ]);
    assert.equal(mode.regime, 'course');
    assert.deepEqual(
      mode.groups.map((g) => g.moduleFolder),
      ['01-a', '02-b', '01-a'],
    );
    assert.deepEqual(
      nodesOf(mode).map((n) => n.title),
      ['Deep', 'Other', 'Loose'],
    );
  });

  it('groups consecutive entries of one module under one heading', () => {
    const mode = tocMode([
      '01-a/01-loose.md',
      '01-a/02-sub/01-deep.md',
      '02-b/01-other.md',
    ]);
    assert.deepEqual(
      mode.groups.map((g) => [g.moduleFolder, g.items.length]),
      [
        ['01-a', 2],
        ['02-b', 1],
      ],
    );
  });

  it('keeps one module in the flat regime, in TOC order', () => {
    const mode = tocMode(['01-a/02-sub/01-deep.md', '01-a/01-loose.md']);
    assert.equal(mode.regime, 'flat');
    assert.deepEqual(
      nodesOf(mode).map((n) => n.title),
      ['Deep', 'Loose'],
    );
  });

  it('writes the plain markdown in TOC order, the module heading repeated', () => {
    const mode = tocMode([
      '01-a/02-sub/01-deep.md',
      '02-b/01-other.md',
      '01-a/01-loose.md',
    ]);
    const md = buildPlainMarkdown(
      mode.groups,
      { regime: mode.regime },
      { courseDir: dir },
    );
    const headings = md.match(/^#{1,2} .+$/gm);
    assert.deepEqual(headings, [
      '# A',
      '## Deep',
      '# B',
      '## Other',
      '# A',
      '## Loose',
    ]);
  });

  it('anchors a repeated module heading only once in the pandoc markdown', () => {
    const mode = tocMode([
      '01-a/01-loose.md',
      '02-b/01-other.md',
      '01-a/02-sub/01-deep.md',
    ]);
    const md = buildCombinedMarkdown(
      mode.groups,
      { regime: mode.regime },
      { courseDir: dir, includedPaths: new Set() },
    );
    const moduleHeadings = md.match(/^# .+$/gm);
    assert.equal(moduleHeadings.length, 3);
    assert.match(moduleHeadings[0], /^# A \{#.+\}$/);
    assert.equal(moduleHeadings[2], '# A');
  });

  it('refuses a stale entry and names it', () => {
    // A page renumbered outside the tool: the TOC still names the old path.
    assert.throws(
      () => tocMode(['01-a/01-loose.md', '01-a/03-renamed.md']),
      (err) =>
        err instanceof RefusalError &&
        /01-a\/03-renamed\.md/.test(err.message) &&
        !/01-loose/.test(err.message),
    );
  });

  it('refuses every stale entry at once', () => {
    assert.throws(
      () => tocMode(['01-a/09-gone.md', '02-b/09-gone.md', '02-b/01-other.md']),
      (err) =>
        /01-a\/09-gone\.md/.test(err.message) &&
        /02-b\/09-gone\.md/.test(err.message),
    );
  });
});

describe('resolveMode with several modules', () => {
  // The subfolder fixture plus a third module whose one page is not flagged,
  // so a --flagged export has a module to drop.
  function threeModuleIndex() {
    const { index } = subfolderIndex();
    const plain = { ...pageNode('03-c/01-plain.md', 'Plain'), frontmatter: {} };
    index.modules.push({ folderName: '03-c', moduleName: 'C', items: [plain] });
    index.byPath.set(plain.relativePath, {
      item: plain,
      moduleFolder: '03-c',
      moduleName: 'C',
    });
    return index;
  }
  const course = { title: 'My Course', tagline: 'A tagline' };

  it('keeps one module by number in the flat regime, as before', () => {
    const mode = resolveMode(
      [],
      { module: ['01'] },
      threeModuleIndex(),
      getLabels(),
      course,
    );
    assert.equal(mode.regime, 'flat');
    assert.equal(mode.defaultTitle, 'A');
    assert.equal(mode.defaultSlug, '01-a');
    assert.equal(mode.groups.length, 1);
  });

  it('exports several modules in the course regime, subheaders intact', () => {
    const mode = resolveMode(
      [],
      { module: ['01-03'] },
      threeModuleIndex(),
      getLabels(),
      course,
    );
    assert.equal(mode.regime, 'course');
    assert.deepEqual(
      mode.groups.map((g) => g.moduleFolder),
      ['01-a', '02-b', '03-c'],
    );
    const nodes = nodesOf(mode);
    assert.ok(nodes.some((n) => n.type === 'subheader' && n.title === 'Sub'));
    const deep = nodes.find((n) => n.relativePath === '01-a/02-sub/01-deep.md');
    assert.equal(deep.indent, 1);
  });

  it('titles several modules after the course and numbers the slug', () => {
    const mode = resolveMode(
      [],
      { module: ['03', '01'] },
      threeModuleIndex(),
      getLabels(),
      course,
    );
    assert.equal(mode.defaultTitle, 'My Course');
    assert.equal(mode.defaultSubtitle, 'A tagline');
    assert.equal(mode.defaultSlug, 'my-course-01-03');
  });

  it('lets --title name the document and its slug', () => {
    const mode = resolveMode(
      [],
      { module: ['01,02'], title: 'Part One' },
      threeModuleIndex(),
      getLabels(),
      course,
    );
    assert.equal(mode.defaultTitle, 'Part One');
    assert.equal(mode.defaultSlug, 'part-one-01-02');
  });

  it('puts --flagged across modules at item level and drops empty ones', () => {
    const mode = resolveMode(
      [],
      { module: ['01-03'], flagged: true },
      threeModuleIndex(),
      getLabels(),
      course,
    );
    assert.equal(mode.regime, 'course');
    assert.deepEqual(
      mode.groups.map((g) => g.moduleFolder),
      ['01-a', '02-b'],
    );
    const nodes = nodesOf(mode);
    assert.ok(nodes.every((n) => n.type === 'item'));
    for (const n of nodes) assert.equal(n.indent, 0, n.relativePath);
  });

  it('refuses --flagged when no selected module has a flagged page', () => {
    const index = threeModuleIndex();
    assert.throws(
      () => resolveMode([], { module: ['03'], flagged: true }, index),
      /No items to export in module 03-c/,
    );
  });

  it('refuses item paths next to -m instead of dropping them', () => {
    // `export course/x.md -m 03`: the path comes first, so -m never swallows
    // it, and the module branch used to export the module without the path.
    assert.throws(
      () =>
        resolveMode(
          ['course/01-a/01-loose.md'],
          { module: ['03'] },
          threeModuleIndex(),
        ),
      /Cannot mix -m with item paths: course\/01-a\/01-loose\.md/,
    );
  });

  it('names the token it cannot resolve', () => {
    assert.throws(
      () => resolveMode([], { module: ['01', '99'] }, threeModuleIndex()),
      /Module not found: 99/,
    );
  });
});

describe('resolveMode with an item marked published: false', () => {
  // C-27: `published: false` keeps an item off the site, and an export is
  // handed out as well, so it leaves the item out by the same rule.
  const log = require('../../cli/logger');
  let warnings;
  let saved;
  beforeEach(() => {
    warnings = [];
    saved = log.warn;
    log.warn = (message) => warnings.push(message);
  });
  afterEach(() => {
    log.warn = saved;
  });

  /** The subfolder fixture with the deep page and the other page hidden. */
  function hiddenIndex() {
    const { index, deep } = subfolderIndex();
    deep.frontmatter = { export: true, published: false };
    index.byPath.get('02-b/01-other.md').item.frontmatter = {
      published: false,
    };
    return index;
  }

  const paths = (mode) =>
    nodesOf(mode)
      .filter((n) => n.type === 'item')
      .map((n) => n.relativePath);

  it('leaves them out of the whole course, and the empty subfolder too', () => {
    const mode = resolveMode([], {}, hiddenIndex());
    assert.deepEqual(paths(mode), ['01-a/01-loose.md']);
    assert.ok(!nodesOf(mode).some((n) => n.type === 'subheader'));
    assert.equal(mode.groups.length, 1);
    assert.match(
      warnings.join('\n'),
      /Left out for being unpublished: 01-a\/02-sub\/01-deep\.md, 02-b\/01-other\.md/,
    );
  });

  it('leaves them out of a module, --flagged and a TOC alike', () => {
    const index = hiddenIndex();
    assert.deepEqual(paths(resolveMode([], { module: '01-a' }, index)), [
      '01-a/01-loose.md',
    ]);
    assert.deepEqual(paths(resolveMode([], { flagged: true }, index)), [
      '01-a/01-loose.md',
    ]);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-hidden-'));
    try {
      const toc = path.join(dir, 'toc.md');
      fs.writeFileSync(toc, '- 01-a/02-sub/01-deep.md\n- 01-a/01-loose.md\n');
      assert.deepEqual(paths(resolveMode([], { toc }, index)), [
        '01-a/01-loose.md',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses an export of nothing but unpublished items, saying why', () => {
    assert.throws(
      () => resolveMode([], { module: '02-b' }, hiddenIndex()),
      /Nothing to export: 02-b\/01-other\.md is unpublished/,
    );
  });

  it('says so of several in the plural', () => {
    const index = hiddenIndex();
    index.byPath.get('01-a/01-loose.md').item.frontmatter = {
      published: false,
    };
    assert.throws(
      () => resolveMode([], {}, index),
      /01-loose\.md, 02-b\/01-other\.md are unpublished, which keeps them off[^]*to export them,/,
    );
    assert.throws(
      () => resolveMode([], { module: '02-b' }, hiddenIndex()),
      /is unpublished, which keeps it off[^]*to export it,/,
    );
  });

  it('keeps an item with published: true or no published at all', () => {
    const { index } = subfolderIndex();
    index.byPath.get('02-b/01-other.md').item.frontmatter = {
      published: true,
    };
    assert.equal(paths(resolveMode([], {}, index)).length, 3);
    assert.deepEqual(warnings, []);
  });
});

describe('npx coursewright export -f md with a subfolder page', () => {
  // The path list resolves each argument against COURSE_DIR, a module-level
  // constant built from `CW_PROJECT_ROOT` at require time, so it can only be
  // driven from a project of its own, in a child process, the way
  // `test/cli/move-item.test.js` does it.
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-md-'));
    fs.writeFileSync(
      path.join(dir, 'package.json'),
      '{ "name": "fixture", "private": true }\n',
      'utf8',
    );
    const files = {
      '01-a/01-loose.md': 'Loose',
      '01-a/02-sub/01-deep.md': 'Deep',
      '02-b/01-other.md': 'Other',
    };
    for (const [rel, title] of Object.entries(files)) {
      const file = path.join(dir, 'course', rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(
        file,
        `---\ntitle: ${title}\nexport: true\n---\n\n${title} body.\n`,
        'utf8',
      );
    }
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function exportMd(args) {
    const out = path.join(dir, 'out.md');
    const run = spawnSync(
      process.execPath,
      [CLI, 'export', '-f', 'md', ...args, '-o', out],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(run.status, 0, run.stderr);
    return fs
      .readFileSync(out, 'utf8')
      .split('\n')
      .filter((line) => /^#+ /.test(line));
  }

  it('puts every page of a path list at H2 under its module', () => {
    const headings = exportMd([
      'course/01-a/01-loose.md',
      'course/01-a/02-sub/01-deep.md',
      'course/02-b/01-other.md',
    ]);
    // The document's own title line first, then module H1s and page H2s.
    assert.deepEqual(headings.slice(1), [
      '# A',
      '## Loose',
      '## Deep',
      '# B',
      '## Other',
    ]);
  });

  it('says which link lost its target, for being a path of the machine', () => {
    fs.writeFileSync(
      path.join(dir, 'course', '02-b', '01-other.md'),
      '---\ntitle: Other\n---\n\nSee [my notes](/Users/someone/notes.md) and [the web](https://example.org).\n',
    );
    const out = path.join(dir, 'out.md');
    const run = spawnSync(
      process.execPath,
      [CLI, 'export', '-f', 'md', '-o', out],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(
      fs.readFileSync(out, 'utf8'),
      /^See my notes and \[the web\]\(https:\/\/example\.org\)\.$/m,
    );
    assert.deepEqual(
      run.stderr.split(/\r?\n/).filter((line) => line.includes('/Users/')),
      [
        '[export] Left out the target of a link on the page "Other": /Users/someone/notes.md. ' +
          'An address from the root of the website, or of a disk, leads nowhere from a document, so the link is plain text.',
      ],
    );
  });

  it('refuses a page whose frontmatter does not parse, by its name', () => {
    // It used to end in the parser's stack trace, which named no file.
    fs.writeFileSync(
      path.join(dir, 'course', '02-b', '01-other.md'),
      '---\ntitle: "Other\n---\n\nOther body.\n',
    );
    const out = path.join(dir, 'out.md');
    const run = spawnSync(
      process.execPath,
      [CLI, 'export', '-f', 'md', '-o', out],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(run.status, 1);
    assert.match(
      run.stderr + run.stdout,
      /course\/02-b\/01-other\.md:2: the frontmatter is not valid YAML \(unexpected end of the stream/,
    );
    assert.doesNotMatch(run.stderr, /YAMLException|\n\s+at /);
    assert.equal(fs.existsSync(out), false);
  });

  it('leaves a page marked published: false out of the markdown export', () => {
    fs.writeFileSync(
      path.join(dir, 'course', '02-b', '02-hidden.md'),
      '---\ntitle: Hidden\npublished: false\n---\n\nNext week.\n',
      'utf8',
    );
    const headings = exportMd([]);
    assert.ok(headings.includes('## Other'), headings.join('\n'));
    assert.ok(!headings.includes('## Hidden'), headings.join('\n'));
  });

  it('leaves out what a course on Canvas has unpublished', () => {
    const write = (name, value) =>
      fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
    const module = (id) => ({ canvas_module_id: id, published: true });
    write('.canvas-sync.json', {
      schema_version: 4,
      course_id: 42,
      modules: { '01-a': module(1), '02-b': module(2) },
    });
    write('course/01-a/_category_.json', { customProps: { published: true } });
    write('course/02-b/_category_.json', { customProps: { published: false } });
    // An unpublished subsection hides its heading on Canvas, not its items.
    write('course/01-a/02-sub/_category_.json', {
      customProps: { published: false },
    });
    for (const page of ['01-a/02-sub/01-deep.md', '02-b/01-other.md']) {
      const file = path.join(dir, 'course', page);
      const text = fs.readFileSync(file, 'utf8');
      fs.writeFileSync(
        file,
        text.replace('export: true', 'export: true\npublished: true'),
      );
    }

    const headings = exportMd([]).join('\n');
    assert.match(headings, /Deep/);
    // Without a key, and in a module that is not published.
    assert.doesNotMatch(headings, /Loose|Other/);

    const run = spawnSync(
      process.execPath,
      [CLI, 'export', '-f', 'md', '-m', '02-b', '-o', path.join(dir, 'b.md')],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        encoding: 'utf8',
      },
    );
    assert.equal(run.status, 1);
    assert.match(run.stderr, /Nothing to export: the module 02-b is unpub/);
  });

  it('refuses an -o that is a course item and leaves the page alone', () => {
    // A reused -o used to replace the page with the export built from it.
    const page = path.join(dir, 'course', '02-b', '01-other.md');
    const before = fs.readFileSync(page, 'utf8');
    const run = spawnSync(
      process.execPath,
      [CLI, 'export', '-f', 'md', '-m', '01-a', '-o', page],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(run.status, 1, run.stdout);
    assert.match(run.stderr, /would overwrite the course item/);
    assert.equal(fs.readFileSync(page, 'utf8'), before);
  });

  it('writes a pack into a module _files/ folder it creates', () => {
    const pack = path.join(dir, 'course', '01-a', '_files', 'pack.md');
    const run = spawnSync(
      process.execPath,
      [CLI, 'export', '-f', 'md', '-m', '01-a', '-o', pack],
      {
        cwd: dir,
        env: { ...process.env, CW_PROJECT_ROOT: dir },
        input: '',
        encoding: 'utf8',
        timeout: 30000,
      },
    );
    assert.equal(run.status, 0, run.stderr);
    assert.match(fs.readFileSync(pack, 'utf8'), /Loose body/);
    assert.deepEqual(fs.readdirSync(path.dirname(pack)), ['pack.md']);
  });
});

describe('the contents page, by what is exported', () => {
  // Two levels at least, as every export had before the depth followed the
  // items, and deeper only where an item is: no export lists less than it did.
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-contents-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  /** A page with two sections, the first with a section of its own. */
  const sectioned = (relativePath, title, indent) => ({
    ...pageNode(relativePath, title, indent),
    rawMd: `## ${title} one\n\nText.\n\n### ${title} deeper\n\nText.\n\n## ${title} two\n\nText.\n`,
  });

  /**
   * `01-a` holds two loose pages and a subfolder with one page, `02-b` and
   * `03-c` two loose pages each.
   */
  function sectionedIndex() {
    const flatModule = (folderName, moduleName) => ({
      folderName,
      moduleName,
      items: [1, 2].map((n) =>
        sectioned(`${folderName}/0${n}-page.md`, `${moduleName}${n}`),
      ),
    });
    const modules = [
      {
        folderName: '01-a',
        moduleName: 'A',
        items: [
          sectioned('01-a/01-page.md', 'A1'),
          sectioned('01-a/02-page.md', 'A2'),
          {
            type: 'subheader',
            folderName: '03-sub',
            title: 'Sub',
            items: [sectioned('01-a/03-sub/01-page.md', 'A3', 1)],
          },
        ],
      },
      flatModule('02-b', 'B'),
      flatModule('03-c', 'C'),
    ];
    const byPath = new Map();
    for (const mod of modules) {
      for (const node of flattenItems(mod.items)) {
        if (node.type !== 'item') continue;
        byPath.set(node.relativePath, {
          item: node,
          moduleFolder: mod.folderName,
          moduleName: mod.moduleName,
        });
      }
    }
    return { modules, byPath };
  }

  /** The headings a contents page of that depth lists, in order. */
  function contents(mode) {
    const depth = contentsDepth(mode.groups, mode.regime);
    const md = buildCombinedMarkdown(
      mode.groups,
      { regime: mode.regime },
      { courseDir: dir, includedPaths: new Set() },
    );
    return [...md.matchAll(/^(#+) (.+?)(?: \{#[^}]*\})?$/gm)]
      .filter(([, hashes]) => hashes.length <= depth)
      .map(([, , title]) => title);
  }

  it('lists the pages of one module without subsections, and their sections', () => {
    const mode = resolveMode([], { module: '02-b' }, sectionedIndex());
    assert.equal(mode.regime, 'flat');
    assert.deepEqual(contents(mode), [
      'B1',
      'B1 one',
      'B1 two',
      'B2',
      'B2 one',
      'B2 two',
    ]);
  });

  it('lists picked pages of one module, and their sections', () => {
    const toc = path.join(dir, 'toc.md');
    fs.writeFileSync(toc, '- 01-a/02-page.md\n- 01-a/03-sub/01-page.md\n');
    const mode = resolveMode([], { toc }, sectionedIndex());
    assert.equal(mode.regime, 'flat');
    assert.deepEqual(contents(mode), [
      'A2',
      'A2 one',
      'A2 two',
      'A3',
      'A3 one',
      'A3 two',
    ]);
  });

  it('lists one module with a subsection down to the pages in it, as before', () => {
    const mode = resolveMode([], { module: '01-a' }, sectionedIndex());
    assert.equal(mode.regime, 'flat');
    assert.deepEqual(contents(mode), [
      'A1',
      'A1 one',
      'A1 two',
      'A2',
      'A2 one',
      'A2 two',
      'Sub',
      'A3',
    ]);
  });

  it('lists a whole course down to the pages in a subsection, as before', () => {
    const mode = resolveMode([], {}, sectionedIndex());
    assert.equal(mode.regime, 'course');
    assert.deepEqual(contents(mode), [
      'A',
      'A1',
      'A1 one',
      'A1 two',
      'A2',
      'A2 one',
      'A2 two',
      'Sub',
      'A3',
      'B',
      'B1',
      'B1 one',
      'B1 two',
      'B2',
      'B2 one',
      'B2 two',
      'C',
      'C1',
      'C1 one',
      'C1 two',
      'C2',
      'C2 one',
      'C2 two',
    ]);
  });

  it('lists a course without subsections down to its pages, as before', () => {
    const { modules, byPath } = sectionedIndex();
    const index = { modules: modules.slice(1), byPath };
    for (const key of [...byPath.keys()]) {
      if (key.startsWith('01-a/')) byPath.delete(key);
    }
    const mode = resolveMode([], {}, index);
    assert.equal(mode.regime, 'course');
    assert.deepEqual(contents(mode), ['B', 'B1', 'B2', 'C', 'C1', 'C2']);
  });
});
