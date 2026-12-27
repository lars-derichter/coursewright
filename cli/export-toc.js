const fs = require('fs');
const path = require('path');

const log = require('./logger');
const { PROJECT_ROOT } = require('./project-root');
const { COURSE_DIR, resolveModuleSelectors } = require('./module-utils');
const { unreadableRefusal } = require('../lib/convert/frontmatter');
const { scanCourse } = require('../lib/convert/course-scanner');
const { generateToc } = require('../lib/export/toc');
const { loadCourseConfig } = require('../lib/config/course-config');
const { quotedForShell } = require('../lib/paths/shell');
const { visible } = require('../lib/visible-text');

const EXPORTS_DIR = path.join(PROJECT_ROOT, 'exports');

/**
 * Write a TOC file listing course items, for the two-step TOC export flow:
 * generate the file, delete the lines you do not want, then run
 * `npx coursewright export --toc <file>`.
 */
async function exportTocCmd(options = {}) {
  const unreadable = [];
  let modules = scanCourse(COURSE_DIR, {
    onUnreadable: (problem) => unreadable.push(problem),
  });
  if (options.module) {
    let folders;
    try {
      folders = resolveModuleSelectors(
        options.module,
        modules.map((m) => m.folderName),
      );
    } catch (err) {
      log.error(`[export-toc] ${err.message}`);
      process.exit(1);
    }
    modules = modules.filter((m) => folders.includes(m.folderName));
  }
  // The list carries titles, and `--flagged` goes by a key.
  const listed = unreadable.filter(({ file }) =>
    modules.some((m) => file.startsWith(`${m.folderName}/`)),
  );
  if (listed.length > 0) throw unreadableRefusal(listed);

  const { title, tagline } = loadCourseConfig();
  const body = generateToc(modules, {
    flagged: options.flagged,
    title: options.title || title,
    subtitle: options.subtitle || tagline,
  });

  const output = options.output || path.join(EXPORTS_DIR, 'toc.md');
  const rel = path.relative(process.cwd(), output);
  // A TOC file is what the author has curated by deleting lines from it, and
  // exports/ is gitignored, so writing over one loses that work for good.
  // The same holds for a study-pack recipe under sources/. Replacing is a
  // choice, made with --force.
  if (fs.existsSync(output) && !options.force) {
    log.error(
      `[export-toc] ${visible(rel)} already exists, and it may hold a selection you ` +
        'curated. Pass --force to replace it, or -o to write somewhere else.',
    );
    process.exit(1);
  }
  // dirname rather than EXPORTS_DIR: -o may point at a folder that does not
  // exist yet, such as a fresh sources/study-packs/.
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, body, 'utf8');

  log.info(`[export-toc] Wrote ${visible(rel)}`);
  log.info('[export-toc] Delete the lines you do not want, then run:');
  log.info(
    `[export-toc]   npx coursewright export --toc ${quotedForShell(visible(rel))}`,
  );
}

module.exports = exportTocCmd;
