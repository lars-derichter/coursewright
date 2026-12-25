const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { buildPandocArgs, listImages } = require('../../lib/export/pandoc');
const { readZip } = require('./zip');

/**
 * Pandoc as an export runs it, for the unit tests that need the real reader
 * and the real filters. They skip where pandoc is missing, which in CI is the
 * `test` job; the `export` job installs pandoc and runs their files by name.
 */

const STYLES = path.join(__dirname, '..', '..', 'export-styles');

/** No stdin, and pandoc's warnings kept out of the test report. */
const QUIET = ['ignore', 'pipe', 'pipe'];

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
 * @param {Map<string, string>} [images] - The local images the page may embed, as
 *   `runPandoc` takes them; any image when left out.
 * @returns {string|Map<string, Buffer>}
 */
function runPandocOn(markdown, format, images) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-pandoc-'));
  try {
    const input = path.join(dir, 'page.md');
    const output = path.join(dir, `page.${format}`);
    fs.writeFileSync(input, markdown);
    const imageList = images && 'images.txt';
    if (images) {
      fs.writeFileSync(path.join(dir, imageList), listImages(images));
    }
    const args = buildPandocArgs({
      input,
      output,
      format,
      filter: path.join(STYLES, 'filter.lua'),
      defaultsFile: path.join(STYLES, 'defaults.yml'),
      imageList,
    });
    if (format === 'docx') {
      execFileSync('pandoc', args, { cwd: dir, stdio: QUIET });
      return readZip(fs.readFileSync(output));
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
    return execFileSync('pandoc', [...typst, '--eol=lf'], {
      encoding: 'utf8',
      cwd: dir,
      stdio: QUIET,
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The parts of the DOCX an export makes of it, name to bytes. */
function renderDocx(markdown, images) {
  return runPandocOn(markdown, 'docx', images);
}

/** The Typst source, or the `word/document.xml` of the DOCX. */
function renderMarkdown(markdown, format = 'pdf', images) {
  if (format === 'pdf') return runPandocOn(markdown, format, images);
  return renderDocx(markdown, images).get('word/document.xml').toString('utf8');
}

module.exports = { NO_PANDOC, renderDocx, renderMarkdown };
