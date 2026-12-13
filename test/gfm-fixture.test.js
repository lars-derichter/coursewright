const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const { knownDefects, precondition } = require('./helpers/known-defect');

/**
 * One page with every GitHub Flavored Markdown construct a course uses,
 * rendered the three ways a page leaves this repository: the website, Canvas
 * and the export. Each construct gets one assertion per output; a construct an
 * output lacks today is a known defect named by its finding, or `NEW:` where
 * no finding covers it.
 *
 * - **Site.** The real Docusaurus compiler (`compileToJSX` in
 *   @docusaurus/mdx-loader, what its webpack loader calls) with the options the
 *   docs plugin passes it, built from `createConfig` for `starter/`: every
 *   remark plugin of the project, `markdown.format: 'detect'` and the
 *   frontmatter hook. The compiled page is rendered to HTML with React's server
 *   renderer, as the build does, but without the theme's components, so a
 *   code block is the `<pre><code>` the pipeline emits rather than the
 *   theme's CodeBlock. That is the markdown pipeline, which is what this
 *   holds; the theme is not markdown. About two seconds.
 * - **Canvas.** `markdownToHtml`, which a push sends.
 * - **Export.** The markdown `buildCombinedMarkdown` assembles for the page,
 *   through pandoc with the arguments `buildPandocArgs` gives a PDF export and
 *   the shipped filter and defaults, written as the Typst source the PDF is
 *   compiled from. The assertions are on that Typst, the construct as the
 *   document gets it, and not on how pandoc's reader parsed it, so a change of
 *   reader keeps them. Skipped, saying so, where pandoc is not installed; the
 *   `export` job in CI has it and runs this file.
 */

const ROOT = path.join(__dirname, '..');
const STARTER = path.join(ROOT, 'starter');
const FIXTURE = path.join(__dirname, 'fixtures', 'every-gfm-construct.md');
// Where the page would sit in a course: the site's plugins and the export's
// link and image rewriting read the path, and nothing on this page depends on
// a file beside it.
const RELATIVE_PATH = '99-fixture/01-every-gfm-construct.md';
const FILE_PATH = path.join(STARTER, 'course', RELATIVE_PATH);

/** A DOM for an HTML fragment, from the parser turndown already ships. */
function parseHtml(html) {
  const domino = require(
    require.resolve('@mixmark-io/domino', {
      paths: [path.dirname(require.resolve('turndown'))],
    }),
  );
  return domino.createDocument(
    `<!doctype html><html><body>${html}</body></html>`,
  ).body;
}

/** The page as the website renders it. */
async function renderSite() {
  const { createConfig } = require('../lib/site/create-config');
  const {
    validateConfig,
  } = require('@docusaurus/core/lib/server/configValidation');
  const { compileToJSX } = require('@docusaurus/mdx-loader/lib/utils');
  const { DEFAULT_PARSE_FRONT_MATTER } = require('@docusaurus/utils');
  const React = require('react');
  const { renderToStaticMarkup } = require('react-dom/server');

  const config = validateConfig(
    createConfig(STARTER),
    path.join(STARTER, 'docusaurus.config.js'),
  );
  precondition(
    config.markdown.format === 'detect',
    'the site reads a .md page as markdown, not MDX',
  );
  const preset = config.presets.find(
    (entry) => Array.isArray(entry) && entry[1] && entry[1].docs,
  );
  precondition(preset, 'the config has a docs preset');
  const docs = preset[1].docs;
  // The options plugin-content-docs hands the MDX loader.
  const options = {
    admonitions: docs.admonitions ?? true,
    remarkPlugins: docs.remarkPlugins ?? [],
    beforeDefaultRemarkPlugins: docs.beforeDefaultRemarkPlugins ?? [],
    rehypePlugins: docs.rehypePlugins ?? [],
    beforeDefaultRehypePlugins: docs.beforeDefaultRehypePlugins ?? [],
    recmaPlugins: docs.recmaPlugins ?? [],
    staticDirs: config.staticDirectories.map((dir) =>
      path.resolve(STARTER, dir),
    ),
    siteDir: STARTER,
    markdownConfig: config.markdown,
  };

  const fileContent = fs.readFileSync(FIXTURE, 'utf8');
  const { frontMatter, content } = await config.markdown.parseFrontMatter({
    filePath: FILE_PATH,
    fileContent,
    defaultParseFrontMatter: DEFAULT_PARSE_FRONT_MATTER,
  });
  const { content: program } = await compileToJSX({
    filePath: FILE_PATH,
    fileContent: content,
    frontMatter,
    options,
    compilerName: 'server',
  });

  // The program imports the JSX runtime and the MDX provider by bare name,
  // which a module in a temp folder cannot resolve: point them at this
  // repository's copies.
  const code = program.replace(
    /(\bfrom\s*)(["'])([^"']+)\2/g,
    (whole, keyword, quote, specifier) => {
      precondition(
        !specifier.startsWith('.'),
        `the compiled page imports nothing relative (${specifier})`,
      );
      const url = pathToFileURL(require.resolve(specifier)).href;
      return `${keyword}${JSON.stringify(url)}`;
    },
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gfm-site-'));
  try {
    const file = path.join(dir, 'page.mjs');
    fs.writeFileSync(file, code);
    const page = await import(pathToFileURL(file).href);
    return renderToStaticMarkup(React.createElement(page.default));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The page as a push sends it to Canvas. */
function renderCanvas() {
  const { markdownToHtml } = require('../lib/convert/markdown-to-html');
  return markdownToHtml(fs.readFileSync(FIXTURE, 'utf8'), {
    rootDir: STARTER,
  });
}

function hasPandoc() {
  try {
    execFileSync('pandoc', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** The page as the PDF export writes it, in Typst, before Typst compiles it. */
function renderExport() {
  const { buildCombinedMarkdown } = require('../lib/export/assemble');
  const { buildPandocArgs } = require('../lib/export/pandoc');
  const { parseFrontmatter } = require('../lib/convert/frontmatter');

  const rawMd = fs.readFileSync(FIXTURE, 'utf8');
  const item = {
    type: 'item',
    canvasType: 'page',
    relativePath: RELATIVE_PATH,
    file: path.basename(RELATIVE_PATH),
    title: parseFrontmatter(rawMd).data.title,
    frontmatter: parseFrontmatter(rawMd).data,
    rawMd,
    indent: 0,
  };
  const markdown = buildCombinedMarkdown(
    [{ moduleTitle: 'Fixture', moduleFolder: '99-fixture', items: [item] }],
    { regime: 'bare' },
    {
      courseDir: path.join(STARTER, 'course'),
      includedPaths: new Set([RELATIVE_PATH]),
    },
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-gfm-export-'));
  try {
    const input = path.join(dir, 'page.md');
    fs.writeFileSync(input, markdown);
    const args = buildPandocArgs({
      input,
      output: path.join(dir, 'page.pdf'),
      format: 'pdf',
      filter: path.join(ROOT, 'export-styles', 'filter.lua'),
      defaultsFile: path.join(ROOT, 'export-styles', 'defaults.yml'),
    });
    // The same reader, writer, filter and defaults, with the Typst source on
    // stdout instead of a PDF: no engine, no template, no output file.
    const typstArgs = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-o') {
        typstArgs.push('-o', '-');
        i += 1;
      } else if (args[i] === '--pdf-engine') {
        i += 1;
      } else if (args[i] !== '--standalone') {
        typstArgs.push(args[i]);
      }
    }
    precondition(
      typstArgs.join(' ').includes('-t typst'),
      'a PDF export writes Typst',
    );
    return execFileSync('pandoc', typstArgs, { encoding: 'utf8' });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The text of an element, whitespace collapsed. */
const textOf = (node) => (node ? node.textContent.replace(/\s+/g, ' ') : '');

/** How a table cell states its alignment, in either attribute. */
function alignmentOf(cell) {
  const align = cell.getAttribute('align');
  if (align) return align;
  const style = cell.getAttribute('style') || '';
  const match = style.match(/text-align:\s*(\w+)/);
  return match ? match[1] : null;
}

/** The one construct the website is held to differently; see SITE_CHECKS. */
const SCRIPT = 'raw HTML that GFM filters, never a live element';

/**
 * The HTML checks, one per construct, shared by the site and Canvas: both
 * hand a browser HTML, and a construct means the same element in both.
 */
const HTML_CHECKS = {
  'a table, with the alignment of each column'(body) {
    const cells = Array.from(body.querySelectorAll('table thead th'));
    assert.deepEqual(
      cells.map((cell) => [textOf(cell).trim(), alignmentOf(cell)]),
      [
        ['Left', 'left'],
        ['Centre', 'center'],
        ['Right', 'right'],
      ],
    );
  },
  'a task list, one item ticked and one not'(body) {
    const boxes = Array.from(body.querySelectorAll('input[type="checkbox"]'));
    assert.deepEqual(
      boxes.map((box) => [box.hasAttribute('checked'), textOf(box.parentNode)]),
      [
        [true, ' Done task'],
        [false, ' Open task'],
      ],
    );
  },
  strikethrough(body) {
    const struck = body.querySelector('del, s');
    assert.equal(textOf(struck), 'struck out');
  },
  'a bare URL as a link'(body) {
    const link = body.querySelector('a[href="https://example.com/autolinked"]');
    assert.equal(textOf(link), 'https://example.com/autolinked');
  },
  'an autolink in angle brackets'(body) {
    const link = body.querySelector('a[href="https://example.org/angle"]');
    assert.equal(textOf(link), 'https://example.org/angle');
  },
  'a mail link in the text'(body) {
    const link = body.querySelector('a[href="mailto:lecturer@example.com"]');
    assert.equal(textOf(link), 'the lecturer');
  },
  'a footnote, its marker linked to its note'(body) {
    const marker = body.querySelector('sup a[href^="#"]');
    assert.ok(marker, 'a superscript marker that links within the page');
    const note = body.querySelector(
      `[id="${marker.getAttribute('href').slice(1)}"]`,
    );
    assert.match(textOf(note), /The footnote text\./);
  },
  'fenced code, with its language'(body) {
    const code = body.querySelector('pre code');
    assert.ok(code, 'a code block');
    assert.deepEqual(
      [code.getAttribute('class'), code.textContent],
      ['language-js', 'const answer = 42;\n'],
    );
  },
  'nested lists, three deep'(body) {
    const innermost = body.querySelector('ul li ul li ul li');
    assert.equal(textOf(innermost).trim(), 'Innermost item');
  },
  'an alert with an uppercase marker'(body) {
    const alert = body.querySelector('.markdown-alert-note');
    assert.match(textOf(alert), /Uppercase note body\./);
  },
  'an alert with a lowercase marker'(body) {
    const alert = body.querySelector('.markdown-alert-tip');
    assert.match(textOf(alert), /Lowercase tip body\./);
  },
  'raw HTML that GFM allows, kept as markup'(body) {
    assert.equal(textOf(body.querySelector('sub')), '2');
  },
  '<br>, a line break inside a paragraph'(body) {
    const paragraph = Array.from(body.querySelectorAll('p')).find((p) =>
      textOf(p).startsWith('First line'),
    );
    assert.ok(paragraph, 'the paragraph');
    assert.match(paragraph.innerHTML, /^First line<br\s*\/?>\s*second line\.$/);
  },
  'an HTML comment, which no reader sees'(body) {
    const paragraph = Array.from(body.querySelectorAll('p')).find((p) =>
      textOf(p).startsWith('Before the comment.'),
    );
    assert.equal(textOf(paragraph), 'Before the comment. After the comment.');
  },
  [SCRIPT](body) {
    // GFM's tagfilter writes `<script>` out as text, so a browser never runs
    // it. Whether the text shows is the output's choice; a live element is not.
    // Compared as markup: an assertion holding a DOM node would print the
    // whole document it belongs to.
    const script = body.querySelector('script');
    assert.equal(script ? script.outerHTML : null, null);
  },
  '<details>, with its summary and its content'(body) {
    const details = body.querySelector('details');
    assert.ok(details, 'a details element');
    assert.deepEqual(
      [
        textOf(details.querySelector('summary')),
        /The hidden answer\./.test(textOf(details)),
      ],
      ['Show the answer', true],
    );
  },
  'braces as text'(body) {
    const paragraph = Array.from(body.querySelectorAll('p')).find((p) =>
      textOf(p).startsWith('An object literal'),
    );
    assert.equal(
      textOf(paragraph),
      'An object literal { a: 1 } in code, and {braces as text} in prose, with x{2}.',
    );
  },
};

/**
 * The website's checks: the same, but for `<script>`. A `.md` page's HTML is
 * the author's, and the site serves it as written, a script included. That is
 * the behaviour SECURITY.md describes and accepts ("HTML in a page"), so it is
 * held as it is rather than listed as a defect: a change to it, in either
 * direction, should be a decision and show here.
 */
const SITE_CHECKS = Object.fromEntries(
  Object.entries(HTML_CHECKS).map(([construct, check]) =>
    construct === SCRIPT
      ? [
          'raw HTML that GFM filters, served as the author wrote it',
          (body) => {
            const script = body.querySelector('script');
            assert.equal(
              script ? script.outerHTML : null,
              '<script>window.fixtureScriptRan = true;</script>',
            );
          },
        ]
      : [construct, check],
  ),
);

/** The same constructs, as the Typst source of the PDF states them. */
const TYPST_CHECKS = {
  'a table, with the alignment of each column'(typst) {
    assert.match(typst, /#table\([\s\S]*?align: \(left,center,right,\)/);
  },
  'a task list, one item ticked and one not'(typst) {
    assert.match(typst, /^- ☒ Done task\n- ☐ Open task$/m);
  },
  strikethrough(typst) {
    assert.match(typst, /#strike\[struck out\]/);
  },
  'a bare URL as a link'(typst) {
    assert.match(typst, /#link\("https:\/\/example\.com\/autolinked"\)/);
  },
  'an autolink in angle brackets'(typst) {
    assert.match(typst, /#link\("https:\/\/example\.org\/angle"\)/);
  },
  'a mail link in the text'(typst) {
    assert.match(
      typst,
      /#link\("mailto:lecturer@example\.com"\)\[the lecturer\]/,
    );
  },
  'a footnote, its marker linked to its note'(typst) {
    assert.match(typst, /#footnote\[The footnote text\.\]/);
  },
  'fenced code, with its language'(typst) {
    assert.match(typst, /^```js\nconst answer = 42;\n```$/m);
  },
  'nested lists, three deep'(typst) {
    assert.match(
      typst,
      /^- Outer item\n {2}- Inner item\n {4}- Innermost item$/m,
    );
  },
  'an alert with an uppercase marker'(typst) {
    assert.match(typst, /#alert\("note", "[^"]*"\)\[\s*Uppercase note body\./);
  },
  'an alert with a lowercase marker'(typst) {
    assert.match(typst, /#alert\("tip", "[^"]*"\)\[\s*Lowercase tip body\./);
  },
  'raw HTML that GFM allows, kept as markup'(typst) {
    assert.match(typst, /H#sub\[2\]O/);
  },
  '<br>, a line break inside a paragraph'(typst) {
    // Typst breaks a line with a backslash at its end, or `#linebreak()`.
    assert.match(
      typst,
      /First line\s*(?:\\\s*\n|#linebreak\(\))\s*second line\./,
    );
  },
  'an HTML comment, which no reader sees'(typst) {
    assert.match(typst, /Before the comment\.\s+After the comment\./);
    assert.doesNotMatch(typst, /a comment no reader sees/);
  },
  [SCRIPT](typst) {
    assert.doesNotMatch(typst, /fixtureScriptRan/);
  },
  '<details>, with its summary and its content'(typst) {
    assert.match(typst, /Show the answer[\s\S]*The hidden answer\./);
  },
  'braces as text'(typst) {
    // Typst escapes what its markup would read; the text is what is held.
    const text = typst.replace(/\\(.)/g, '$1').replace(/\s+/g, ' ');
    assert.match(
      text,
      /An object literal `\{ a: 1 \}` in code, and \{braces as text\} in prose, with x\{2\}\./,
    );
  },
};

/**
 * Declare one test per construct for an output: an ordinary test, or a known
 * defect where `defects` names one for that construct.
 */
function declare(checks, render, defects) {
  const { knownDefect, noneFixedOrBroken } = knownDefects();
  for (const [construct, check] of Object.entries(checks)) {
    const defect = defects[construct];
    if (defect) {
      knownDefect(`${construct} (${defect})`, () => check(render()));
    } else {
      it(construct, () => check(render()));
    }
  }
  noneFixedOrBroken(
    'turn each into an ordinary test by removing its entry from the defects',
  );
}

describe('the GFM fixture holds the constructs no output may lose', () => {
  it('names the same constructs for every output', () => {
    assert.deepEqual(Object.keys(TYPST_CHECKS), Object.keys(HTML_CHECKS));
  });
});

describe('the GFM fixture on the website', () => {
  let body;
  before(async () => {
    body = parseHtml(await renderSite());
  });
  declare(SITE_CHECKS, () => body, {
    'an alert with a lowercase marker':
      'C-22: the site reads only an uppercase marker',
  });
});

describe('the GFM fixture on Canvas', () => {
  let body;
  before(() => {
    body = parseHtml(renderCanvas());
  });
  declare(HTML_CHECKS, () => body, {
    'a footnote, its marker linked to its note':
      'S-14: Canvas gets the marker and the note as plain text',
    'an alert with a lowercase marker':
      'C-22: the Canvas converter reads only an uppercase marker',
    [SCRIPT]:
      'S-32: the push sends <script> as it is, and leaves the stripping to Canvas',
  });
});

describe(
  'the GFM fixture in the PDF export',
  {
    skip:
      !hasPandoc() &&
      'pandoc is not installed, so the export of the GFM fixture is not checked; install pandoc, or see the export job in CI',
  },
  () => {
    let typst;
    before(() => {
      typst = renderExport();
    });
    declare(TYPST_CHECKS, () => typst, {
      'a bare URL as a link':
        "X-01: pandoc's markdown reader leaves a bare URL as text",
      'raw HTML that GFM allows, kept as markup':
        'NEW: the export drops the tags of <sub> and keeps the text',
      '<br>, a line break inside a paragraph':
        'NEW: the export drops <br> and joins the two lines',
    });
  },
);
