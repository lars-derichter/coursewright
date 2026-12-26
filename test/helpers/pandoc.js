const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { FETCHED_LIST } = require('../../lib/export/image-faults');
const { buildPandocArgs, listImages } = require('../../lib/export/pandoc');
const { readZip } = require('./zip');

/**
 * Pandoc as an export runs it, for the unit tests that need the real reader
 * and the real filters. They skip where pandoc is missing, which in CI is the
 * `test` job; the `export` job installs pandoc and runs their files by name.
 */

const STYLES = path.join(__dirname, '..', '..', 'export-styles');

/** Where a program is, by the PATH; its own name when it is on none. */
function programFile(name) {
  const file = process.platform === 'win32' ? `${name}.exe` : name;
  return (
    (process.env.PATH ?? '')
      .split(path.delimiter)
      .map((dir) => path.join(dir, file))
      .find((found) => fs.existsSync(found)) ?? name
  );
}

/** The environment with another PATH, which Windows may spell `Path`. */
const withPath = (value) => ({
  ...Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !/^path$/i.test(name)),
  ),
  PATH: value,
});

/**
 * Run pandoc, with its warnings kept out of the test report, and with `bin` for
 * the only folder it finds a program in, if one is given.
 */
function pandoc(args, cwd, bin) {
  const program = bin === undefined ? 'pandoc' : programFile('pandoc');
  const { error, status, stdout, stderr } = spawnSync(program, args, {
    encoding: 'utf8',
    cwd,
    env: bin === undefined ? process.env : withPath(bin),
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  if (error) throw error;
  if (status !== 0) throw new Error(`pandoc exited with ${status}: ${stderr}`);
  return { stdout, stderr };
}

function hasPandoc() {
  try {
    execFileSync('pandoc', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** For a suite's `skip` option: false, or why it is skipped. */
const NO_PANDOC =
  !hasPandoc() &&
  'pandoc is not installed; install it, or see the export job in CI';

/**
 * Combined markdown through pandoc with the arguments an export builds: the
 * Typst source a PDF is compiled from, without a template and without running
 * Typst, or every part of the DOCX.
 *
 * @param {string} markdown - What `buildCombinedMarkdown` gives.
 * @param {'pdf'|'docx'} format
 * @param {PageImages} [images] - The local images the page may embed, as
 *   `runPandoc` takes them; any image when left out.
 * @param {string} [defaults] - A defaults.yml of the author's own.
 * @param {string} [bin] - The one folder pandoc finds other programs in, for a
 *   test without `rsvg-convert`; those on the PATH when left out.
 * @returns {{ result: string|Map<string, Buffer>, messages: string,
 *   fetched: string }} And what it wrote to stderr, and the list the filter
 *   kept of the images it fetched (`FETCHED_LIST`), empty when it kept none.
 */
function runPandocOn(markdown, format, images, defaults, bin) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pandoc-'));
  try {
    const input = path.join(dir, 'page.md');
    const output = path.join(dir, `page.${format}`);
    fs.writeFileSync(input, markdown);
    const imageList = images && 'images.txt';
    if (images) {
      fs.writeFileSync(path.join(dir, imageList), listImages(images));
    }
    const own = path.join(dir, 'defaults.yml');
    if (defaults !== undefined) fs.writeFileSync(own, defaults);
    const args = buildPandocArgs({
      input,
      output,
      format,
      filter: path.join(STYLES, 'filter.lua'),
      defaultsFile:
        defaults === undefined ? path.join(STYLES, 'defaults.yml') : own,
      imageList,
    });
    const fetched = () => {
      try {
        return fs.readFileSync(path.join(dir, FETCHED_LIST), 'utf8');
      } catch {
        return '';
      }
    };
    if (format === 'docx') {
      const { stderr } = pandoc(args, dir, bin);
      return {
        result: readZip(fs.readFileSync(output)),
        messages: stderr,
        fetched: fetched(),
      };
    }
    const typst = [];
    for (let i = 0; i < args.length; i += 1) {
      if (args[i] === '-o') {
        typst.push('-o', '-');
        i += 1;
      } else if (args[i] === '--pdf-engine') {
        i += 1;
      } else if (args[i] !== '--standalone') {
        typst.push(args[i]);
      }
    }
    // On Windows pandoc writes CRLF to a pipe unless told otherwise.
    const { stdout, stderr } = pandoc([...typst, '--eol=lf'], dir, bin);
    return { result: stdout, messages: stderr, fetched: fetched() };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The parts of the DOCX an export makes of it, name to bytes. */
function renderDocx(markdown, images, defaults) {
  return runPandocOn(markdown, 'docx', images, defaults).result;
}

/** The Typst source, or the `word/document.xml` of the DOCX. */
function renderMarkdown(markdown, format = 'pdf', images, defaults) {
  if (format === 'pdf') {
    return runPandocOn(markdown, format, images, defaults).result;
  }
  return renderDocx(markdown, images, defaults)
    .get('word/document.xml')
    .toString('utf8');
}

module.exports = { NO_PANDOC, renderDocx, renderMarkdown, runPandocOn };
