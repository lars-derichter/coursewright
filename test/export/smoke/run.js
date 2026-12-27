const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const yaml = require('js-yaml');

const { loadYaml } = require('../../../lib/load-yaml');
const { machinePath, pdfParts } = require('../../helpers/machine-paths');
const { readZip } = require('../../helpers/zip');

/**
 * Exports the course to PDF, DOCX and markdown with the real pandoc and Typst,
 * and checks that what comes out is a document at all.
 *
 * `npm run test:export`, and deliberately not `npm test`: it needs pandoc,
 * Typst and poppler's `pdftotext`, `pdfimages` and `pdffonts` on the PATH, and
 * `npm test` has to pass on a machine with none of them. The unit tests in
 * `test/export/` never spawn either tool, so this is the only check that the
 * pipeline as a whole still turns markdown into a PDF and a Word file.
 *
 * The export runs in a throwaway copy of the project, pointed at through
 * `CW_PROJECT_ROOT`, so this checkout's `course/` and `exports/` are never
 * written. The copy's folder name has a space in it, and so do the fixture
 * module and the folder its images sit in: a path with a space is where a
 * resource path, a Typst root or a link destination breaks first. The fixture
 * holds two PNGs, one linked with `%20` and one inside angle brackets, the two
 * ways an author writes such a path, each with dimensions nothing else in the
 * course has, so the image checks know they found these two.
 *
 * Checked, per format: the file type by its magic bytes, that both fixture
 * images are embedded (an image XObject of their size in the PDF, a PNG of
 * their size under `word/media/` in the DOCX), and the heading structure (the
 * module, page and section titles in the PDF's text; a Heading1, Heading2 and
 * Heading3 paragraph carrying them in the DOCX, beside the tutorial's own), and
 * what a page of GitHub Flavored Markdown says in each of the three. And that no
 * part of a PDF or a DOCX names a folder of the machine it was made on. Last, an
 * image Typst cannot read: the export has to name it.
 *
 * Those three programs are all it needs, on Windows too: a DOCX is read with
 * Node (test/helpers/zip.js), every program is started without a shell, with
 * its arguments as a list, and nothing it reads back is matched on `\n` where
 * a Windows program or a CRLF checkout could have put `\r\n`.
 *
 * Usage: `node test/export/smoke/run.js [output-dir]`. With a directory, the
 * exports are left there to look at; without one they go to a temporary
 * directory that is removed afterwards.
 */

const ROOT = path.join(__dirname, '..', '..', '..');

/** The course project this repository builds its demo site from. */
const STARTER = path.join(ROOT, 'starter');

const GENERIC_STYLE = path.join(ROOT, 'export-styles', 'generic');

/** What the throwaway project needs for an export, and nothing more, as
 *  [from, to]: the course from starter/, the styles and themes from the
 *  package. */
const COPIED = [
  [path.join(STARTER, 'course'), 'course'],
  [path.join(STARTER, 'course.config.yml'), 'course.config.yml'],
  [path.join(ROOT, 'export-styles'), 'export-styles'],
  [path.join(ROOT, 'src', 'css', 'themes'), path.join('src', 'css', 'themes')],
  [
    path.join(STARTER, 'sources', 'export-style'),
    path.join('sources', 'export-style'),
  ],
];

const MODULE_DIR = '90-export smoke';
const MODULE_TITLE = 'Export Smoke';
const PAGE_TITLE = 'A Page With Images';
const SUBSECTION_TITLE = 'Further Down';
const SUBSECTION_PAGE_TITLE = 'A Page in a Subsection';
const SECTION_TITLE = 'Two Pictures in a Folder With Spaces';
const DEEPER_TITLE = 'One Level Deeper';
const QUOTED_TITLE = 'A Title in a Quote';

/**
 * A label of the author's own, which a file item of the tutorial prints, so it
 * is checked where the tutorial is: the template puts it in the Typst source,
 * where each of these is a sign.
 */
const ATTACHMENT_LABEL = 'Download... a--b, x-?y or -5:';

// The built-in tutorial's module and first page, checked only where the
// tutorial still is: a course project that deleted it runs this script too,
// after changing its own export style, and has the fixture's headings alone.
const TUTORIAL_HEADINGS = fs.existsSync(
  path.join(STARTER, 'course', '01-getting-started', '01-how-this-works.md'),
)
  ? ['Getting Started', 'How This Works']
  : [];

const IMAGES = [
  { file: 'first picture.png', width: 211, height: 97, rgb: [214, 69, 65] },
  { file: 'second picture.png', width: 173, height: 59, rgb: [52, 120, 198] },
];

/** One in the subsection, with the file name of one of those. */
const NAMESAKE = {
  file: IMAGES[0].file,
  width: 139,
  height: 71,
  rgb: [150, 90, 180],
};

/** The images of the fixture module by the name the DOCX has for each. */
const PICTURES = new Map([
  ...IMAGES.map((image) => [
    `course/${MODULE_DIR}/_files/my pictures/${image.file}`,
    image,
  ]),
  [`course/${MODULE_DIR}/03-further-down/_files/${NAMESAKE.file}`, NAMESAKE],
]);

/**
 * A PNG outside the project, which the page asks for by its absolute path:
 * once in a reference, which only pandoc resolves, and once in the image.
 */
const OUTSIDE = {
  file: 'outside.png',
  width: 151,
  height: 83,
  rgb: [90, 160, 90],
};

/**
 * An export style of the author's own, in a folder with a space and an accent:
 * a copy of the shipped one with a logo of its own and a banner, a second file
 * its template reads by name.
 */
const STYLE_DIR = path.join('sources', 'huisstijl één');
const STYLE_IMAGES = [
  { file: 'logo.png', width: 227, height: 101, rgb: [40, 40, 90] },
  { file: 'banner.png', width: 307, height: 41, rgb: [200, 120, 20] },
];

/**
 * Two more files of that style, which its template prints. They have the names
 * of the exporter's own two files in the folder pandoc runs in.
 */
const STYLE_TEXTS = [
  { file: 'variables.yaml', text: 'KeptVariablesOfTheStyle' },
  { file: 'page-images.txt', text: 'KeptImageListOfTheStyle' },
];
const STYLE_MARGIN = '3cm';

/** Images no PDF can hold, and what the export has to say of each. */
const UNUSABLE = [
  { file: 'no-picture.png', contents: 'text', says: /decode.*Save it again/ },
  // By an absolute path, as a drawing program writes one; there is no such file.
  {
    file: 'links.svg',
    contents:
      '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40">' +
      '<image href="/nowhere/at-all.png" width="10" height="10"/></svg>',
    says: /\/nowhere\/at-all\.png.*only links to.*Embed/,
  },
];

/** The alt text of a remote image that cannot be fetched. */
const OUT_OF_REACH = 'A picture out of reach';

const pageWithImages = (outside) => `---
title: ${PAGE_TITLE}
---

## ${SECTION_TITLE}

Linked with an escaped space:

![First picture](_files/my%20pictures/first%20picture.png)

Linked inside angle brackets:

![Second picture](<_files/my pictures/second picture.png>)

In a table:

| Picture                                                  |
| -------------------------------------------------------- |
| ![First picture](_files/my%20pictures/first%20picture.png) |

From an address that answers nothing, a port of this machine:

![${OUT_OF_REACH}](https://127.0.0.1:1/picture.png)

By a reference to a file that is not of the course:

![Not of this course either][outside]

[outside]: <${outside}>

By an absolute path, which names no file of the course:

![Not of this course](<${outside}>)

And links to that file, by its path, by the reference and in HTML:
[the first](<${outside}>), [the second][outside] and
<a href="${outside}">the third</a>.

### ${DEEPER_TITLE}

A section inside a section, which no contents page lists.

> ${QUOTED_TITLE}
> ===
>
> The page break of a first-level heading would stop Typst here.
`;

const GFM_TITLE = 'A Page in GitHub Flavored Markdown';

/**
 * What pandoc's own markdown read differently from the website and Canvas:
 * `@Override` was a citation that stopped the PDF, a `$` started maths, and a
 * raw Typst block ran as code. The raw block reads a file that exists, so that
 * a run of it would show in the PDF rather than stop the export.
 */
const GFM_PAGE = `---
title: ${GFM_TITLE}
---

Put @Override above the method. The licence costs $5 a month or $50 a year.

| Item   | Price |
| ------ | ----: |
| Banana |   $20 |

- [x] Ticked box
- [ ] Open box

A claim with a note.[^smoke] This is ~~struck out~~ text.

[^smoke]: The text of the note.

Press <kbd>Ctrl</kbd> for H<sub>2</sub>O in m<sup>3</sup>.

Two hyphens -- and three full stops ... stay, in a --flag as well.

At -5 degrees, tail -5 shows the last five lines.

Open **notes**.txt first.

| Two lines             |
| --------------------- |
| upper<br>lower        |

\`\`\`{=typst}
#read("/etc/hosts")
\`\`\`
`;

/**
 * Every layout variable docs/export-styling.md and docs/cli-reference.md name,
 * each with a value the shipped style does not have. The two fonts are inside
 * Typst itself, so they are there on every system.
 */
const LAYOUT = {
  mainfont: 'New Computer Modern',
  codefont: 'Libertinus Serif',
  fontsize: '20pt',
  margin: '3.5cm',
  papersize: 'letter',
  'section-numbering': '1.1.',
};

let failures = 0;

function check(ok, message) {
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${message}\n`);
  if (!ok) failures += 1;
}

/** What a program prints, as UTF-8 with `\n` line endings. */
function run(cmd, args) {
  return cp
    .execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    .replace(/\r\n/g, '\n');
}

/** Stop before exporting anything when a tool the checks need is missing. */
function requireTools() {
  // Git for Windows has had a `pdftotext` of its own, from Xpdf, whose options
  // and output differ; poppler's names its makers in its version.
  const tools = [
    ['pandoc', ['--version'], /^pandoc/],
    ['typst', ['--version'], /^typst/],
    ['pdftotext', ['-v'], /poppler/i],
    ['pdfimages', ['-v'], /poppler/i],
    ['pdffonts', ['-v'], /poppler/i],
  ];
  const missing = [];
  for (const [cmd, args, own] of tools) {
    const { error, stdout, stderr } = cp.spawnSync(cmd, args, {
      encoding: 'utf8',
    });
    if (error) missing.push(cmd);
    else if (!own.test(`${stdout}${stderr}`)) {
      missing.push(`${cmd} (another program answers to that name)`);
    }
  }
  if (missing.length) {
    process.stderr.write(
      `test:export needs ${missing.join(', ')} on the PATH. pdftotext, ` +
        'pdfimages and pdffonts are those of poppler. docs/tests.md says ' +
        'what to install on each system.\n',
    );
    process.exit(1);
  }
}

/** A PNG of one flat colour, so the fixture needs no binary in the repository. */
function png(width, height, [r, g, b]) {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // truecolour
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set([r, g, b], 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Width and height from a PNG's IHDR, or null for anything else. */
function pngSize(buf) {
  if (buf.length < 24 || buf.toString('latin1', 1, 4) !== 'PNG') return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function startsWith(file, bytes) {
  const head = Buffer.alloc(bytes.length);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, head, 0, bytes.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  return head.equals(Buffer.from(bytes));
}

/** Beside the labels the course sets itself, if it sets any. */
function setAttachmentLabel(file) {
  const config = fs.existsSync(file)
    ? (loadYaml(fs.readFileSync(file, 'utf8')) ?? {})
    : {};
  config.labels = {
    ...config.labels,
    export: { ...config.labels?.export, attachment: ATTACHMENT_LABEL },
  };
  fs.writeFileSync(file, yaml.dump(config));
}

function buildProject(dir) {
  for (const [from, rel] of COPIED) {
    if (fs.existsSync(from)) {
      fs.cpSync(from, path.join(dir, rel), { recursive: true });
    }
  }
  setAttachmentLabel(path.join(dir, 'course.config.yml'));
  const moduleDir = path.join(dir, 'course', MODULE_DIR);
  const pictures = path.join(moduleDir, '_files', 'my pictures');
  fs.mkdirSync(pictures, { recursive: true });
  fs.writeFileSync(
    path.join(moduleDir, '_category_.json'),
    `${JSON.stringify({ label: MODULE_TITLE }, null, 2)}\n`,
  );
  const outside = path.join(dir, '..', OUTSIDE.file);
  fs.writeFileSync(outside, png(OUTSIDE.width, OUTSIDE.height, OUTSIDE.rgb));
  fs.writeFileSync(
    path.join(moduleDir, '01-a-page-with-images.md'),
    pageWithImages(path.resolve(outside).split(path.sep).join('/')),
  );
  fs.writeFileSync(path.join(moduleDir, '02-a-gfm-page.md'), GFM_PAGE);
  const subsection = path.join(moduleDir, '03-further-down');
  fs.mkdirSync(path.join(subsection, '_files'), { recursive: true });
  fs.writeFileSync(
    path.join(subsection, '_category_.json'),
    `${JSON.stringify({ label: SUBSECTION_TITLE }, null, 2)}\n`,
  );
  fs.writeFileSync(
    path.join(subsection, '01-a-page-in-a-subsection.md'),
    `---\ntitle: ${SUBSECTION_PAGE_TITLE}\n---\n\n` +
      `![Another first picture](<_files/${NAMESAKE.file}>)\n`,
  );
  fs.writeFileSync(
    path.join(subsection, '_files', NAMESAKE.file),
    png(NAMESAKE.width, NAMESAKE.height, NAMESAKE.rgb),
  );
  for (const image of IMAGES) {
    fs.writeFileSync(
      path.join(pictures, image.file),
      png(image.width, image.height, image.rgb),
    );
  }
}

/** The author's own style; see STYLE_DIR. */
function buildStyle(project) {
  const dir = path.join(project, STYLE_DIR);
  fs.cpSync(GENERIC_STYLE, dir, { recursive: true });
  for (const image of STYLE_IMAGES) {
    fs.writeFileSync(
      path.join(dir, image.file),
      png(image.width, image.height, image.rgb),
    );
  }
  for (const { file, text } of STYLE_TEXTS) {
    fs.writeFileSync(path.join(dir, file), `${text}\n`);
  }
  const template = path.join(dir, 'template.typ');
  const source = fs.readFileSync(template, 'utf8');
  // A checkout may have CRLF line endings; the `$` of the pattern would miss.
  const marker = /^\$body\$(?=\r?$)/m;
  if (!marker.test(source)) throw new Error('template.typ has no $body$ line');
  fs.writeFileSync(
    template,
    source.replace(
      marker,
      () =>
        '#image("banner.png")\n\n' +
        STYLE_TEXTS.map(({ file }) => `#read("${file}")\n\n`).join('') +
        '$body$',
    ),
  );
}

function exportCourse(project, format, output, extra = []) {
  cp.execFileSync(
    process.execPath,
    [
      path.join(ROOT, 'cli', 'index.js'),
      'export',
      '-f',
      format,
      '-o',
      output,
      ...extra,
    ],
    {
      env: { ...process.env, CW_PROJECT_ROOT: project },
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
}

/**
 * A PDF that Typst refuses, over an image it cannot read: what the export says
 * has to name the file of the course, since Typst names pandoc's copy.
 */
function checkRefusedPdf(project, output) {
  process.stdout.write('\nAn image Typst cannot read\n');
  for (const [i, { file, contents, says }] of UNUSABLE.entries()) {
    const number = 91 + i;
    const dir = path.join(project, 'course', `${number}-unusable`);
    fs.mkdirSync(path.join(dir, '_files'), { recursive: true });
    fs.writeFileSync(path.join(dir, '_files', file), contents);
    fs.writeFileSync(
      path.join(dir, '01-page.md'),
      `---\ntitle: Page\n---\n\nText.\n\n![A picture](_files/${file})\n`,
    );
    const { status, stderr } = cp.spawnSync(
      process.execPath,
      [
        path.join(ROOT, 'cli', 'index.js'),
        ...['export', '-f', 'pdf', '-m', String(number), '-o', output],
      ],
      { env: { ...process.env, CW_PROJECT_ROOT: project }, encoding: 'utf8' },
    );
    check(status === 1, `the export of ${file} fails (${status})`);
    const line = stderr.split(/\r?\n/).find((l) => l.startsWith('[export]'));
    const named = `course/${number}-unusable/_files/${file}`;
    check(line?.includes(named), `it names the file: ${line}`);
    check(says.test(line), `and says what is wrong with it`);
  }

  // The same for an image from the web, which no file of the course has the
  // bytes of: a PNG that stops halfway, in a `data:` address, which an export
  // takes as it takes one it fetched.
  const whole = png(211, 97, [90, 90, 90]);
  const half = whole.subarray(0, Math.floor(whole.length / 2));
  const address = `data:image/png;base64,${half.toString('base64')}`;
  const number = 91 + UNUSABLE.length;
  const dir = path.join(project, 'course', `${number}-unusable`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, '01-page.md'),
    `---\ntitle: Half a Picture\n---\n\nText.\n\n![A picture](${address})\n`,
  );
  const { status, stderr } = cp.spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'cli', 'index.js'),
      ...['export', '-f', 'pdf', '-m', String(number), '-o', output],
    ],
    { env: { ...process.env, CW_PROJECT_ROOT: project }, encoding: 'utf8' },
  );
  check(
    status === 1,
    `the export of half a picture from the web fails (${status})`,
  );
  const line = stderr
    .split(/\r?\n/)
    .find((l) => l.startsWith('[export] pandoc exited'));
  check(
    line?.includes(`${address.slice(0, 40)}… of the page "Half a Picture"`),
    `it names the address and the page: ${line}`,
  );
  check(/decode.*Put a copy/.test(line), 'and says what to do about it');
}

const sizeOf = ({ width, height }) => `${width}x${height}`;

/**
 * Whether a PDF embeds an image of a given size, as a function of that size.
 *
 * `pdfimages -list` prints a header of two lines, then one row per image:
 * page, num, type, width, height, ... An image's soft mask is a row of its own
 * with type `smask`, so only `image` rows count.
 */
function embeddedImages(file) {
  const rows = run('pdfimages', ['-list', file])
    .split('\n')
    .slice(2)
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[2] === 'image');
  return ({ width, height }) =>
    rows.some(
      (cols) => Number(cols[3]) === width && Number(cols[4]) === height,
    );
}

/**
 * That no part of a document names a folder of this machine: the project's, the
 * one this checkout is in, or one the exporter works in. A document goes to
 * students, and a path has the author's account name in it.
 */
function checkNamesNoFolder(parts, work) {
  const folders = [work, ROOT, 'coursewright-export-', 'course-export-'];
  let clean = true;
  for (const [name, data] of parts) {
    const found = machinePath(data, folders);
    if (found === null) continue;
    clean = false;
    check(false, `${name} names a folder of this machine: ${found}`);
  }
  if (clean) check(true, `none of its ${parts.size} parts names a folder`);
}

/** An export in the author's own style, whose template reads two files. */
function checkStyledPdf(file) {
  process.stdout.write(`\nPDF in a style of the author's own: ${file}\n`);
  const embeds = embeddedImages(file);
  for (const image of STYLE_IMAGES) {
    check(embeds(image), `embeds its ${image.file} (${sizeOf(image)})`);
  }
  // The exporter writes a list of images and a file of variables beside the
  // style's files. Neither may take the place of the style's, or be taken for
  // it: the page's images and the margin show that pandoc read the exporter's.
  const text = run('pdftotext', ['-enc', 'UTF-8', file, '-']);
  for (const { file: name, text: own } of STYLE_TEXTS) {
    check(text.includes(own), `its template reads the style's own ${name}`);
  }
  for (const image of IMAGES) {
    check(embeds(image), `embeds ${image.file} of the page (${sizeOf(image)})`);
  }
  const lefts = [
    ...run('pdftotext', ['-bbox', '-enc', 'UTF-8', file, '-']).matchAll(
      /<word xMin="([\d.]+)"/g,
    ),
  ].map(([, left]) => +left);
  const margin = (parseFloat(STYLE_MARGIN) / 2.54) * 72;
  check(
    Math.abs(Math.min(...lefts) - margin) < 1,
    `--var margin=${STYLE_MARGIN}: the text starts at ${margin.toFixed(1)} pt ` +
      `(${Math.min(...lefts)})`,
  );
}

/**
 * An export with a `--var` for every documented variable. `pdftotext -bbox`
 * gives the size of each page and the box of each word, in points, from the
 * top left corner of the page.
 */
function checkLaidOutPdf(file) {
  process.stdout.write(`\nPDF with every --var: ${file}\n`);
  const boxes = run('pdftotext', ['-bbox', '-enc', 'UTF-8', file, '-']);
  const pages = [
    ...boxes.matchAll(/<page width="([\d.]+)" height="([\d.]+)"/g),
  ];
  check(
    pages.length > 0 && pages.every(([, w, h]) => +w === 612 && +h === 792),
    'papersize: every page is US Letter (612x792)',
  );
  const words = [
    ...boxes.matchAll(
      /<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g,
    ),
  ].map(([, left, top, right, bottom, text]) => ({
    left: +left,
    right: +right,
    height: bottom - top,
    text,
  }));
  const margin = (3.5 / 2.54) * 72;
  const left = Math.min(...words.map((word) => word.left));
  const right = Math.max(...words.map((word) => word.right));
  check(
    Math.abs(left - margin) < 1 && right <= 612 - margin + 1,
    `margin: the text runs from ${margin.toFixed(1)} to ` +
      `${(612 - margin).toFixed(1)} pt (${left} to ${right})`,
  );
  // A word's box is about as high as the font size: 11pt in the shipped style.
  const height = words.find((word) => word.text === 'licence')?.height;
  check(height > 16 && height < 32, `fontsize: body text is large (${height})`);
  check(
    words.some((word) => /^1\.1\.?$/.test(word.text)),
    'section-numbering: a heading is numbered 1.1',
  );
  const fonts = run('pdffonts', [file]);
  check(/NewCM|NewComputerModern/.test(fonts), 'mainfont: is embedded');
  check(/Libertinus/.test(fonts), 'codefont: is embedded');
  // One module: a page in a subsection is at level 2, and pandoc left to
  // itself lists three.
  const text = words.map((word) => word.text).join(' ');
  const times = (title) => text.split(title).length - 1;
  check(
    times(SUBSECTION_PAGE_TITLE) === 2 && times(DEEPER_TITLE) === 1,
    `the contents page lists "${SUBSECTION_PAGE_TITLE}" and stops above ` +
      `"${DEEPER_TITLE}"`,
  );
}

/**
 * A defaults.yml of the author's own. What would break the export is in it as
 * well: `template:` stopped a Word export, and `page-images:` either of them.
 */
const OWN_DEFAULTS = `from: markdown
template: my.typ
metadata:
  page-images: mine
variables:
  margin: 3.5cm
  papersize: letter
`;

/** An export with that file, and a `--var` for one of the two it sets. */
function checkOwnDefaults(project, output) {
  process.stdout.write(`\nPDF with a defaults.yml of its own: ${output}\n`);
  const dir = path.join(project, 'sources', 'export-style');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'defaults.yml'), OWN_DEFAULTS);
  exportCourse(project, 'pdf', output, ['-m', '90', '--var', 'papersize=a5']);
  const word = output.replace(/\.pdf$/, '.docx');
  exportCourse(project, 'docx', word, ['-m', '90']);
  check(startsWith(word, [0x50, 0x4b]), 'a Word export is made as well');
  const boxes = run('pdftotext', ['-bbox', '-enc', 'UTF-8', output, '-']);
  const [, width] = /<page width="([\d.]+)"/.exec(boxes);
  check(
    Math.abs(width - 419.5) < 1,
    `--var papersize=a5 wins over the file (${width} pt wide)`,
  );
  const left = Math.min(
    ...[...boxes.matchAll(/<word xMin="([\d.]+)"/g)].map(([, x]) => +x),
  );
  const margin = (3.5 / 2.54) * 72;
  check(
    Math.abs(left - margin) < 1,
    `margin: the text starts at ${margin.toFixed(1)} pt (${left})`,
  );
  checkGfmText(
    run('pdftotext', ['-enc', 'UTF-8', output, '-']).replace(/\s+/g, ' '),
    'text',
  );
}

function checkPdf(file) {
  process.stdout.write(`\nPDF: ${file}\n`);
  check(startsWith(file, [...Buffer.from('%PDF-')]), 'starts with %PDF-');

  const embeds = embeddedImages(file);
  for (const image of PICTURES.values()) {
    check(embeds(image), `embeds ${image.file} (${sizeOf(image)})`);
  }
  const logo = pngSize(fs.readFileSync(path.join(GENERIC_STYLE, 'logo.png')));
  check(embeds(logo), `embeds the logo of the shipped style (${sizeOf(logo)})`);
  check(!embeds(OUTSIDE), 'leaves out the image outside the project');

  const text = run('pdftotext', ['-enc', 'UTF-8', file, '-']);
  for (const heading of [
    ...TUTORIAL_HEADINGS,
    MODULE_TITLE,
    PAGE_TITLE,
    SECTION_TITLE,
  ]) {
    check(text.includes(heading), `text contains the heading "${heading}"`);
  }
  check(
    text.split(SUBSECTION_PAGE_TITLE).length === 3,
    `"${SUBSECTION_PAGE_TITLE}" is on the contents page and heads its page`,
  );
  check(text.includes(OUT_OF_REACH), `text contains "${OUT_OF_REACH}"`);
  const folded = text.replace(/\s+/g, ' ');
  if (TUTORIAL_HEADINGS.length > 0) {
    check(
      folded.includes(ATTACHMENT_LABEL),
      `text contains a label as typed: "${ATTACHMENT_LABEL}"`,
    );
  }
  checkGfmText(folded, 'text');
}

/** What the GFM page's constructs read as in a rendered document. */
function checkGfmText(text, where) {
  for (const [what, words] of [
    ['an @word', 'Put @Override above the method.'],
    ['dollar signs', 'costs $5 a month or $50 a year.'],
    ['a table', 'Banana $20'],
    ['a ticked task', '☒ Ticked box'],
    ['an open task', '☐ Open box'],
    ['struck text', 'This is struck out text.'],
    ['a footnote', 'The text of the note.'],
    ['a key, a subscript and a superscript', 'Press Ctrl for H2O in m3.'],
    // Signs of Typst's own, which the writer of pandoc 3.8 has no escape for.
    [
      'two hyphens and three full stops as typed',
      'Two hyphens -- and three full stops ... stay, in a --flag as well.',
    ],
    // Typst makes a minus sign of this hyphen, and no writer has an escape.
    [
      'a hyphen before a number as typed',
      'At -5 degrees, tail -5 shows the last five lines.',
    ],
    ['a full stop right behind bold text', 'Open notes.txt first.'],
    ['a line break in a table cell', 'upper lower'],
    ['a raw Typst block as code', '#read("/etc/hosts")'],
  ]) {
    check(text.includes(words), `${where} contains ${what}: "${words}"`);
  }
}

/** Every paragraph in a document.xml: its style, its list and its text. */
function paragraphs(xml) {
  const out = [];
  for (const [, body] of xml.matchAll(/<w:p[ >]([\s\S]*?)<\/w:p>/g)) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(body);
    // A line break as a space, as folding the PDF's text gives it.
    const text = [
      ...body.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>|<w:br ?\/>/g),
    ]
      .map((m) => m[1] ?? ' ')
      .join('');
    const list = /<w:numId w:val="([^"]+)"/.exec(body);
    out.push({ style: style?.[1] ?? null, list: list?.[1] ?? null, text });
  }
  return out;
}

/** The bullet a list's first level prints, from numbering.xml. */
function bulletOf(numbering, list) {
  const num = new RegExp(
    `<w:num w:numId="${list}"[^>]*>\\s*<w:abstractNumId w:val="([^"]+)"`,
  ).exec(numbering);
  const abstract = new RegExp(
    `<w:abstractNum w:abstractNumId="${num?.[1]}"[\\s\\S]*?<w:lvlText w:val="([^"]*)"`,
  ).exec(numbering);
  return abstract?.[1] ?? null;
}

function checkDocx(file, work) {
  process.stdout.write(`\nDOCX: ${file}\n`);
  check(startsWith(file, [0x50, 0x4b, 0x03, 0x04]), 'is a zip archive');
  const entries = readZip(fs.readFileSync(file));
  const part = (name) => entries.get(name)?.toString('utf8') ?? '';
  check(
    entries.has('[Content_Types].xml') && entries.has('word/document.xml'),
    'holds [Content_Types].xml and word/document.xml',
  );

  const media = [...entries]
    .filter(([name]) => name.startsWith('word/media/'))
    .map(([, data]) => pngSize(data))
    .filter(Boolean);
  for (const image of PICTURES.values()) {
    check(
      media.some((s) => s.width === image.width && s.height === image.height),
      `word/media holds ${image.file} (${image.width}x${image.height})`,
    );
  }

  check(
    !media.some(
      (s) => s.width === OUTSIDE.width && s.height === OUTSIDE.height,
    ),
    'leaves out the image outside the project',
  );

  checkNamesNoFolder(entries, work);

  const xml = part('word/document.xml');
  for (const name of PICTURES.keys()) {
    check(
      xml.includes(`<pic:cNvPr descr="${name}"`),
      `names an image "${name}"`,
    );
  }
  check(
    /TOC \\o &quot;1-3&quot;/.test(xml),
    'the contents field reaches level 3, a page in a subsection',
  );
  const paras = paragraphs(xml);
  const styled = (style, text) =>
    paras.some((p) => p.style === style && p.text.includes(text));
  check(styled('Heading1', MODULE_TITLE), `Heading1 "${MODULE_TITLE}"`);
  check(styled('Heading2', PAGE_TITLE), `Heading2 "${PAGE_TITLE}"`);
  check(styled('Heading3', SECTION_TITLE), `Heading3 "${SECTION_TITLE}"`);
  check(styled('Heading2', QUOTED_TITLE), `Heading2 "${QUOTED_TITLE}"`);
  TUTORIAL_HEADINGS.forEach((heading, i) => {
    const style = `Heading${i + 1}`;
    check(styled(style, heading), `${style} "${heading}"`);
  });

  // A task's box is the bullet of its list, and a note has a part of its own.
  const numbering = part('word/numbering.xml');
  const notes = paragraphs(part('word/footnotes.xml'));
  const texts = [...paras, ...notes].map(({ list, text }) => {
    const bullet = list && bulletOf(numbering, list);
    return bullet === '☒' || bullet === '☐' ? `${bullet} ${text}` : text;
  });
  checkGfmText(
    texts
      .join(' ')
      .replace(/&quot;/g, '"')
      .replace(/\s+/g, ' '),
    'the document',
  );
  check(
    /<w:strike ?\/>(?:(?!<\/w:r>).)*struck out/s.test(xml),
    'strikes "struck out" through',
  );
  check(
    xml.includes(OUT_OF_REACH),
    `keeps the alt text of an image it cannot fetch: "${OUT_OF_REACH}"`,
  );
  check(!/<m:oMath/.test(xml), 'holds no maths');
}

/** The markdown export hands the page on as it is, GFM being what it is. */
function checkMarkdown(file, work) {
  process.stdout.write(`\nMarkdown: ${file}\n`);
  const text = fs.readFileSync(file, 'utf8');
  const [, body] = GFM_PAGE.split(/^---\n\n/m);
  check(text.includes(body.trim()), 'holds the GFM page unchanged');
  check(text.includes(`## ${GFM_TITLE}\n`), `heads it "## ${GFM_TITLE}"`);
  checkNamesNoFolder(new Map([['the file', Buffer.from(text)]]), work);
}

function main() {
  requireTools();
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-export-smoke-'));
  const keep = process.argv[2] ? path.resolve(process.argv[2]) : null;
  const outDir = keep || path.join(work, 'out');
  try {
    const project = path.join(work, 'smoke project');
    buildProject(project);
    fs.mkdirSync(outDir, { recursive: true });
    const pdf = path.join(outDir, 'course.pdf');
    const docx = path.join(outDir, 'course.docx');
    const md = path.join(outDir, 'course.md');
    const laidOut = path.join(outDir, 'every-var.pdf');
    const styled = path.join(outDir, 'own-style.pdf');
    exportCourse(project, 'pdf', pdf);
    exportCourse(project, 'docx', docx);
    exportCourse(project, 'md', md);
    exportCourse(project, 'pdf', laidOut, [
      '-m',
      '90',
      ...Object.entries(LAYOUT).flatMap(([k, v]) => ['--var', `${k}=${v}`]),
    ]);
    buildStyle(project);
    exportCourse(project, 'pdf', styled, [
      '-m',
      '90',
      '--style',
      STYLE_DIR.split(path.sep).join('/'),
      '--var',
      `margin=${STYLE_MARGIN}`,
    ]);
    checkPdf(pdf);
    checkLaidOutPdf(laidOut);
    checkStyledPdf(styled);
    for (const made of [pdf, laidOut, styled]) {
      process.stdout.write(`\nThe parts of ${path.basename(made)}\n`);
      const parts = pdfParts(fs.readFileSync(made));
      // No stream holds the text of a page as letters, and a path a page
      // prints is the one a reader sees.
      parts.set(
        'the text of its pages',
        Buffer.from(run('pdftotext', ['-enc', 'UTF-8', made, '-'])),
      );
      checkNamesNoFolder(parts, work);
    }
    checkDocx(docx, work);
    checkMarkdown(md, work);
    checkRefusedPdf(project, path.join(outDir, 'refused.pdf'));
    checkOwnDefaults(project, path.join(outDir, 'own-defaults.pdf'));
  } finally {
    // Windows holds on to a file for a moment after the program that had it
    // open has ended.
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
  process.stdout.write(
    failures
      ? `\n${failures} check(s) failed.\n`
      : '\nAll export checks passed.\n',
  );
  process.exit(failures ? 1 : 0);
}

main();
