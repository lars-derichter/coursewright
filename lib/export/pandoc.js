const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  FETCHED_LIST,
  describeImageFaults,
  fetchedImages,
} = require('./image-faults');
const { isOnShare } = require('./page-images');

/**
 * Font directories Microsoft Office ships, per platform.
 *
 * On macOS, Office keeps its typefaces inside the application bundles instead
 * of installing them system-wide, so Typst never sees them: a Mac with Word
 * has Century Gothic, but `typst fonts` does not list it. On Windows, Office
 * installs into C:\Windows\Fonts, which Typst already scans, so there is
 * nothing to add there.
 */
const OFFICE_FONT_DIRS = {
  darwin: [
    '/Applications/Microsoft Word.app/Contents/Resources/DFonts',
    '/Applications/Microsoft PowerPoint.app/Contents/Resources/DFonts',
    '/Library/Fonts/Microsoft',
  ],
};

/**
 * Build the list of directories Typst should search for fonts, most specific
 * first: the style's own `fonts/`, then Office's, then whatever the user
 * already had in TYPST_FONT_PATHS.
 *
 * Which family actually wins is decided by the fallback chain in the style's
 * template.typ, so this order only breaks ties between identically named
 * families.
 *
 * @param {string|null} [fontsDir] - The selected style's fonts directory.
 * @param {object} [opts]
 * @param {string} [opts.platform] - Defaults to process.platform.
 * @param {(p: string) => boolean} [opts.exists] - Defaults to fs.existsSync.
 * @param {string} [opts.existing] - Defaults to process.env.TYPST_FONT_PATHS.
 * @returns {string[]} Directories, in search order. May be empty.
 */
function typstFontPaths(fontsDir, opts = {}) {
  const {
    platform = process.platform,
    exists = fs.existsSync,
    existing = process.env.TYPST_FONT_PATHS,
  } = opts;

  const dirs = [];
  if (fontsDir) dirs.push(fontsDir);
  for (const dir of OFFICE_FONT_DIRS[platform] || []) {
    if (exists(dir)) dirs.push(dir);
  }
  if (existing) dirs.push(...existing.split(path.delimiter).filter(Boolean));

  return dirs;
}

/**
 * The pandoc writer for each output format, passed as `-t` so pandoc never
 * guesses it from the output filename. Left to guess, an extensionless `-o`
 * made pandoc fall back to HTML, warn, and exit 0, and the CLI reported a
 * DOCX it had not written.
 *
 * A PDF is written by the typst writer and compiled by the typst engine;
 * pandoc goes the extra step to PDF only when the output name ends in `.pdf`,
 * and otherwise writes the typst source, so buildPandocArgs insists on it.
 */
const WRITERS = { pdf: 'typst', docx: 'docx' };

/**
 * How pandoc reads course markdown: GitHub Flavored Markdown, the baseline the
 * website and Canvas hold to as well.
 *
 * Pandoc's `gfm` is its CommonMark reader with a set of extensions switched on,
 * and this is that set spelled out, less three it starts with: maths (`$5 and
 * $10` is money), emoji codes (`:smile:`) and pandoc's own alerts, which know
 * five of the kinds `alertsToDivs` has already turned into divs. Spelled out
 * rather than written as `gfm-tex_math_dollars-…`, because an extension a later
 * pandoc adds to `gfm` then stays off here.
 *
 * Two are not GFM. `fenced_divs` carries the alerts, link cards and attachment
 * lines the exporter writes, and `implicit_figures` makes a figure of an image
 * that is a paragraph of its own. Left out on purpose is all that hands a
 * page's text to a writer as code: `raw_attribute`, `raw_tex`, and
 * `attributes`, which would also take braces out of the text. The rest of that
 * guard is page-content.lua. `raw_html` stays on, or the tags would print.
 */
const PAGE_READER = [
  'commonmark',
  'autolink_bare_uris',
  'footnotes',
  'gfm_auto_identifiers',
  'pipe_tables',
  'raw_html',
  'strikeout',
  'task_lists',
  'yaml_metadata_block',
  'fenced_divs',
  'implicit_figures',
].join('+');

/** The filter every export runs first, whatever the style; see its header. */
const PAGE_FILTER = path.join(__dirname, 'page-content.lua');

/**
 * Where the exporter's own files go in the work folder. The style's files lie
 * beside it, under the names the author gave them, and none can have this one:
 * `styleFiles` leaves out a name that starts with a dot. So a `variables.yaml`
 * or a `page-images.txt` of a style stays the author's, and pandoc never takes
 * it for the exporter's. With `/`, which pandoc and Lua take on every system.
 */
const OWN_FOLDER = '.coursewright';

/** The list of page images the exporter approved, in the work folder. */
const IMAGE_LIST = `${OWN_FOLDER}/page-images.txt`;

/**
 * Defaults file for the exporter's variables, in the work folder. Not `-V`,
 * which carries text only, and which adds its value to one a course's own
 * defaults.yml has under `variables:`: `papersize=a4` over `papersize: a5`
 * there gave Typst the paper `a5a4`. Of two defaults files the last one wins.
 */
const VARIABLES_FILE = `${OWN_FOLDER}/variables.yaml`;

/** A course's own defaults.yml without the lines the exporter ignores. */
const DEFAULTS_FILE = `${OWN_FOLDER}/defaults.yaml`;

/**
 * What VARIABLES_FILE holds: the variables the command got, and the cover logo
 * of a PDF. The logo by name, not by path: Typst takes no path with a drive
 * letter or a backslash, and reads no file outside the folder pandoc runs in,
 * where `runPandoc` puts a copy. A `--var logo=…` is the author's word for it.
 *
 * @param {object} opts - As for `buildPandocArgs`.
 * @returns {object}
 */
function exporterVariables({ format, variables = {}, logo }) {
  if (format !== 'pdf' || !logo) return variables;
  return { logo: path.basename(logo), ...variables };
}

/**
 * IMAGE_LIST as page-content.lua reads it: a line with the mark the combined
 * markdown has before the path of each image, and then two lines for each, that
 * path and the absolute path of the file, with forward slashes, which pandoc
 * takes on every system.
 *
 * A line is all that tells one path from the next, so a path with a line break
 * in it, or an empty one, would pair every path after it with a file it does
 * not stand for. `embedImage` in ./preprocess.js lets none through; this
 * refuses one whoever filled the list.
 *
 * @param {PageImages} images
 * @returns {string}
 * @throws {Error} For a path that is no line of its own, or a list without a
 *   mark, which would take a path a page wrote for one of the exporter's.
 */
function listImages(images) {
  if (!images.mark) throw new Error('The list of page images has no mark.');
  const lines = [
    images.mark,
    ...[...images].flatMap(([name, file]) => [
      name,
      file.split(path.sep).join('/'),
    ]),
  ];
  const broken = lines.find((line) => line === '' || /[\r\n]/.test(line));
  if (broken !== undefined) {
    throw new Error(
      `An image path has to be one line to be listed: ${JSON.stringify(broken)}`,
    );
  }
  return lines.join('\n');
}

/**
 * Build the pandoc argument list for one export run.
 *
 * @param {object} opts
 * @param {string} opts.input - Path to the combined markdown file.
 * @param {string} opts.output - Path to the output PDF/DOCX.
 * @param {string} opts.format - 'pdf' or 'docx'.
 * @param {string} opts.filter - Path to the style's Lua filter, which runs
 *   after PAGE_FILTER.
 * @param {string} [opts.defaultsFile] - Path to a pandoc defaults YAML file.
 * @param {string} [opts.template] - Path to the Typst template (PDF only).
 * @param {string} [opts.referenceDoc] - Path to reference.docx (DOCX only).
 * @param {string} [opts.resourcePath] - Directory pandoc resolves assets from.
 * @param {object} [opts.variables] - Extra pandoc variables, text or a mapping
 *   such as the margin of ./layout-variables.js. They go along in the
 *   VARIABLES_FILE that `runPandoc` writes.
 * @param {boolean} [opts.toc] - Whether to emit a table of contents.
 * @param {number} [opts.tocDepth] - Heading levels it lists, unless the
 *   defaults file says otherwise.
 * @param {boolean} [opts.numberSections] - Number the headings. Pandoc numbers
 *   DOCX headings itself and hands Typst a `section-numbering` pattern that
 *   template.typ turns into heading numbering, so one flag serves both.
 * @param {string} [opts.logo] - Path to the cover logo (PDF only). The template
 *   gets its file name (`exporterVariables`).
 * @param {string} [opts.imageList] - File naming the local images a page may
 *   embed (`listImages`), for PAGE_FILTER. Without it any image is taken,
 *   which is right for the style sample alone.
 * @returns {string[]} Argument vector for pandoc.
 */
function buildPandocArgs(opts) {
  const {
    input,
    output,
    format,
    filter,
    defaultsFile,
    template,
    referenceDoc,
    resourcePath,
    toc,
    tocDepth,
    numberSections,
    imageList,
  } = opts;
  const variables = exporterVariables(opts);

  const writer = WRITERS[format];
  if (!writer) throw new Error(`No pandoc writer for format "${format}".`);
  if (path.extname(output).toLowerCase() !== `.${format}`) {
    // cli/export.js settles the extension first (withFormatExtension); this
    // guards the one combination pandoc would get silently wrong.
    throw new Error(`The ${format} output ${output} must end in .${format}.`);
  }

  const args = [input, '--standalone'];

  // Before --defaults, which so has the last word: a course's own defaults.yml
  // may set a depth, and that is the author's.
  if (tocDepth) args.push('--toc-depth', String(tocDepth));
  if (defaultsFile) args.push('--defaults', defaultsFile);
  if (Object.keys(variables).length) args.push('--defaults', VARIABLES_FILE);
  // After --defaults, which so has no say in it: a `from:` in a course's own
  // file would have the exports read another markdown than the website does.
  args.push('-f', PAGE_READER);
  // The same for its `to:` and its `output-file:`. With a writer of its own the
  // file had a Word export write HTML under a name that ends in `.docx`, and
  // with a file of its own the document went there, where the exporter did not
  // look for it.
  args.push('-t', writer, '-o', output);
  args.push('--lua-filter', PAGE_FILTER);
  if (imageList) args.push('--metadata', `page-images=${imageList}`);
  if (filter) args.push('--lua-filter', filter);
  if (toc) args.push('--toc');
  // After --defaults: the command line wins over `number-sections: false` there.
  if (numberSections) args.push('--number-sections');

  if (format === 'pdf') {
    args.push('--pdf-engine', 'typst');
    if (template) args.push('--template', template);
  } else if (format === 'docx') {
    if (referenceDoc) args.push('--reference-doc', referenceDoc);
  }

  if (resourcePath) args.push('--resource-path', resourcePath);

  return args;
}

/**
 * Run pandoc in a folder of its own, removed afterwards.
 *
 * Pandoc puts the Typst source in the folder it runs in, and that folder is
 * then all Typst can read. Run from the project, the whole project was in
 * reach, and a logo elsewhere took `--root=/`, which put the whole disk there
 * and works on no Windows path. So the style's own files go into a temporary
 * folder beside the source, where the template names them without a folder:
 * `image("logo.png")` is the same on every system, whatever the path to the
 * project looks like.
 *
 * @param {object} opts - Same shape as buildPandocArgs, with absolute paths, and:
 * @param {string} [opts.fontsDir] - The style's fonts folder.
 * @param {string|null} [opts.defaults] - What pandoc reads in the place of
 *   `defaultsFile` (`rest` of `readDefaults`).
 * @param {Map<string, string>} [opts.styleFiles] - The files a template may
 *   read, name to absolute path (`styleFiles` in ./style-resolver.js).
 * @param {PageImages} [opts.images] - The images the pages may embed. Left out,
 *   any image is taken.
 * @param {ReturnType<typeof takeSignals>} [opts.signals] - The signals a caller
 *   took already, for a working file of its own. Left out, they are taken here,
 *   before the folder is made.
 * @returns {Promise<void>}
 */
async function runPandoc(opts) {
  if (opts.signals) return runPandocIn(opts, opts.signals);
  const signals = takeSignals();
  try {
    return await runPandocIn(opts, signals);
  } finally {
    signals.release();
  }
}

async function runPandocIn(opts, signals) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'coursewright-export-'));
  try {
    // Before the style's files, so that none of them takes its place.
    fs.mkdirSync(path.join(work, OWN_FOLDER));
    for (const [name, file] of opts.styleFiles || []) {
      fs.copyFileSync(file, path.join(work, name));
    }
    // JSON, which is YAML too.
    fs.writeFileSync(
      path.join(work, VARIABLES_FILE),
      JSON.stringify({ variables: exporterVariables(opts) }),
      'utf8',
    );
    let imageList;
    if (opts.images) {
      // Handed on by name, not by path. Lua opens a file through C's `fopen`,
      // which on Windows takes no name outside the system's code page, and a
      // temporary folder has the user's name in its path.
      imageList = IMAGE_LIST;
      fs.writeFileSync(
        path.join(work, imageList),
        listImages(
          opts.images.withoutShares(path.join(work, OWN_FOLDER, 'images')),
        ),
        'utf8',
      );
    }
    // Pandoc asks a web server for these two as it does for an image; see
    // PageImages.withoutShares.
    const assets = {};
    for (const key of ['template', 'referenceDoc']) {
      if (!opts[key] || !isOnShare(opts[key])) continue;
      assets[key] = path.join(work, OWN_FOLDER, path.basename(opts[key]));
      fs.copyFileSync(opts[key], assets[key]);
    }
    if (opts.defaults) {
      assets.defaultsFile = DEFAULTS_FILE;
      fs.writeFileSync(path.join(work, DEFAULTS_FILE), opts.defaults, 'utf8');
    }
    await spawnPandoc({ ...opts, ...assets, imageList }, work, signals);
  } finally {
    try {
      // Windows holds on to a file for a moment after the program that had it
      // open has ended.
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // A folder left in the system's temporary files is no reason to call an
      // export that wrote its document a failed one.
    }
  }
}

/**
 * The images the filter fetched for a PDF, by the SHA-1 of their bytes. It
 * keeps the list beside the one it was given, and none without one.
 */
function fetchedBy(imageList, cwd) {
  if (!imageList) return new Map();
  try {
    return fetchedImages(
      fs.readFileSync(
        path.resolve(cwd, path.dirname(imageList), FETCHED_LIST),
        'utf8',
      ),
    );
  } catch {
    // No image came from the web.
    return new Map();
  }
}

/** The signals passed on to pandoc rather than ending this process. */
const FORWARDED_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];

/**
 * Take the signals that would end this process, for as long as an export has
 * files among the temporary ones of the system: ended by Ctrl+C, this process
 * would leave them there, with the text of the course in them. A signal goes
 * to pandoc instead, as `runDocusaurus` in cli/site.js passes one on. Pandoc
 * ends on it, and the export then fails the ordinary way, through every
 * `finally` on its path.
 *
 * They are taken before the first of those files is written, and so before
 * there is a pandoc to pass one on to: a signal that came in between ended this
 * process. One that comes then is kept until pandoc is started and ends it at
 * once.
 *
 * @returns {{ passTo: (child: import('child_process').ChildProcess) => void,
 *   release: () => void }} `passTo` names the process a signal goes to;
 *   `release` gives the signals back, once the files are gone.
 */
function takeSignals() {
  let child = null;
  let kept = null;
  const take = (signal) => {
    if (child) child.kill(signal);
    else kept = signal;
  };
  for (const signal of FORWARDED_SIGNALS) process.on(signal, take);
  return {
    passTo(started) {
      child = started;
      if (kept) child.kill(kept);
    },
    release() {
      for (const signal of FORWARDED_SIGNALS) process.off(signal, take);
    },
  };
}

/**
 * Spawn pandoc in `cwd` and pass on what it writes to stderr as it comes, so
 * its diagnostics reach the user. Rejects with a readable error on non-zero
 * exit, which names the image of the course that Typst stopped at, if it was
 * one: Typst's own error has another name for it.
 *
 * A signal that would end this process goes to pandoc instead, through
 * `signals`: ended by Ctrl+C, this process would leave the work folder behind,
 * with the Typst source of the course in it, and the half-written document
 * beside the destination. See `takeSignals`.
 */
function spawnPandoc(opts, cwd, signals) {
  const args = buildPandocArgs(opts);
  const env = { ...process.env };
  if (opts.format === 'pdf') {
    // Let Typst find the fonts shipped with the style, plus the ones Office
    // hides inside its application bundles on macOS.
    // Absolute, since pandoc runs in a folder of its own.
    const fontPaths = typstFontPaths(opts.fontsDir).map((dir) =>
      path.resolve(dir),
    );
    if (fontPaths.length) env.TYPST_FONT_PATHS = fontPaths.join(path.delimiter);
  }
  return new Promise((resolve, reject) => {
    const child = spawn('pandoc', args, {
      stdio: ['ignore', 'inherit', 'pipe'],
      cwd,
      env,
    });
    signals.passTo(child);
    const stderr = [];
    child.stderr.on('data', (chunk) => {
      stderr.push(chunk);
      process.stderr.write(chunk);
    });
    child.on('error', (err) => {
      reject(new Error(`Failed to start pandoc: ${err.message}`));
    });
    child.on('close', (code, signal) => {
      if (code === 0) resolve();
      else if (signal) reject(new Error(`pandoc was stopped by ${signal}.`));
      else {
        const faults = describeImageFaults(
          Buffer.concat(stderr).toString('utf8'),
          opts.images || new Map(),
          fetchedBy(opts.imageList, cwd),
        );
        reject(
          new Error(
            [`pandoc exited with code ${code}.`, faults]
              .filter(Boolean)
              .join(' '),
          ),
        );
      }
    });
  });
}

module.exports = {
  PAGE_FILTER,
  PAGE_READER,
  WRITERS,
  buildPandocArgs,
  exporterVariables,
  listImages,
  runPandoc,
  takeSignals,
  typstFontPaths,
};
