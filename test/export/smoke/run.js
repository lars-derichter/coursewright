const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

/**
 * Exports the course to PDF and to DOCX with the real pandoc and Typst, and
 * checks that what comes out is a document at all.
 *
 * `npm run test:export`, and deliberately not `npm test`: it needs pandoc,
 * Typst, poppler's `pdftotext` and `pdfimages`, and `unzip` on the PATH, and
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
 * Heading3 paragraph carrying them in the DOCX, beside the tutorial's own).
 *
 * Usage: `node test/export/smoke/run.js [output-dir]`. With a directory, the
 * two exports are left there to look at; without one they go to a temporary
 * directory that is removed afterwards.
 */

const ROOT = path.join(__dirname, '..', '..', '..');

/** The course project this repository builds its demo site from. */
const STARTER = path.join(ROOT, 'starter');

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
const SECTION_TITLE = 'Two Pictures in a Folder With Spaces';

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

const PAGE = `---
title: ${PAGE_TITLE}
---

## ${SECTION_TITLE}

Linked with an escaped space:

![First picture](_files/my%20pictures/first%20picture.png)

Linked inside angle brackets:

![Second picture](<_files/my pictures/second picture.png>)
`;

let failures = 0;

function check(ok, message) {
  process.stdout.write(`${ok ? 'ok  ' : 'FAIL'} ${message}\n`);
  if (!ok) failures += 1;
}

function run(cmd, args, options = {}) {
  return cp.execFileSync(cmd, args, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

/** Stop before exporting anything when a tool the checks need is missing. */
function requireTools() {
  const tools = [
    ['pandoc', ['--version']],
    ['typst', ['--version']],
    ['pdftotext', ['-v']],
    ['pdfimages', ['-v']],
    ['unzip', ['-v']],
  ];
  const missing = tools.filter(([cmd, args]) => {
    try {
      cp.execFileSync(cmd, args, { stdio: 'ignore' });
      return false;
    } catch (err) {
      return err.code === 'ENOENT';
    }
  });
  if (missing.length) {
    process.stderr.write(
      `test:export needs ${missing.map(([cmd]) => cmd).join(', ')} on the ` +
        'PATH. pdftotext and pdfimages come with poppler (poppler-utils on ' +
        'Debian and Ubuntu). See docs/tests.md.\n',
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

function buildProject(dir) {
  for (const [from, rel] of COPIED) {
    if (fs.existsSync(from)) {
      fs.cpSync(from, path.join(dir, rel), { recursive: true });
    }
  }
  const moduleDir = path.join(dir, 'course', MODULE_DIR);
  const pictures = path.join(moduleDir, '_files', 'my pictures');
  fs.mkdirSync(pictures, { recursive: true });
  fs.writeFileSync(
    path.join(moduleDir, '_category_.json'),
    `${JSON.stringify({ label: MODULE_TITLE }, null, 2)}\n`,
  );
  fs.writeFileSync(path.join(moduleDir, '01-a-page-with-images.md'), PAGE);
  for (const image of IMAGES) {
    fs.writeFileSync(
      path.join(pictures, image.file),
      png(image.width, image.height, image.rgb),
    );
  }
}

function exportCourse(project, format, output) {
  run(
    process.execPath,
    [path.join(ROOT, 'cli', 'index.js'), 'export', '-f', format, '-o', output],
    {
      env: { ...process.env, CW_PROJECT_ROOT: project },
      stdio: ['ignore', 'inherit', 'inherit'],
    },
  );
}

function checkPdf(file) {
  process.stdout.write(`\nPDF: ${file}\n`);
  check(startsWith(file, [...Buffer.from('%PDF-')]), 'starts with %PDF-');

  // `pdfimages -list` prints a header of two lines, then one row per image:
  // page, num, type, width, height, ... An image's soft mask is a row of its
  // own with type `smask`, so only `image` rows count.
  const rows = run('pdfimages', ['-list', file])
    .split('\n')
    .slice(2)
    .map((line) => line.trim().split(/\s+/))
    .filter((cols) => cols[2] === 'image');
  for (const image of IMAGES) {
    check(
      rows.some(
        (cols) =>
          Number(cols[3]) === image.width && Number(cols[4]) === image.height,
      ),
      `embeds ${image.file} (${image.width}x${image.height})`,
    );
  }

  const text = run('pdftotext', ['-enc', 'UTF-8', file, '-']);
  for (const heading of [
    ...TUTORIAL_HEADINGS,
    MODULE_TITLE,
    PAGE_TITLE,
    SECTION_TITLE,
  ]) {
    check(text.includes(heading), `text contains the heading "${heading}"`);
  }
}

/** Every paragraph in a document.xml as its style and its text. */
function paragraphs(xml) {
  const out = [];
  for (const [, body] of xml.matchAll(/<w:p[ >]([\s\S]*?)<\/w:p>/g)) {
    const style = /<w:pStyle w:val="([^"]+)"/.exec(body);
    const text = [...body.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)]
      .map((m) => m[1])
      .join('');
    out.push({ style: style ? style[1] : null, text });
  }
  return out;
}

function checkDocx(file) {
  process.stdout.write(`\nDOCX: ${file}\n`);
  check(startsWith(file, [0x50, 0x4b, 0x03, 0x04]), 'is a zip archive');
  const entries = run('unzip', ['-Z1', file]).split('\n').filter(Boolean);
  check(
    entries.includes('[Content_Types].xml') &&
      entries.includes('word/document.xml'),
    'holds [Content_Types].xml and word/document.xml',
  );

  const media = entries
    .filter((e) => e.startsWith('word/media/'))
    .map((e) => pngSize(cp.execFileSync('unzip', ['-p', file, e])))
    .filter(Boolean);
  for (const image of IMAGES) {
    check(
      media.some((s) => s.width === image.width && s.height === image.height),
      `word/media holds ${image.file} (${image.width}x${image.height})`,
    );
  }

  const paras = paragraphs(run('unzip', ['-p', file, 'word/document.xml']));
  const styled = (style, text) =>
    paras.some((p) => p.style === style && p.text.includes(text));
  check(styled('Heading1', MODULE_TITLE), `Heading1 "${MODULE_TITLE}"`);
  check(styled('Heading2', PAGE_TITLE), `Heading2 "${PAGE_TITLE}"`);
  check(styled('Heading3', SECTION_TITLE), `Heading3 "${SECTION_TITLE}"`);
  TUTORIAL_HEADINGS.forEach((heading, i) => {
    const style = `Heading${i + 1}`;
    check(styled(style, heading), `${style} "${heading}"`);
  });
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
    exportCourse(project, 'pdf', pdf);
    exportCourse(project, 'docx', docx);
    checkPdf(pdf);
    checkDocx(docx);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
  process.stdout.write(
    failures
      ? `\n${failures} check(s) failed.\n`
      : '\nAll export checks passed.\n',
  );
  process.exit(failures ? 1 : 0);
}

main();
