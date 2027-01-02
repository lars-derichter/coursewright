const path = require('path');
const { prompt, pad, slugOrRefuse, createRL } = require('./module-utils');
const {
  getItems,
  printItems,
  selectModule,
  selectTargetDir,
  readPage,
  resolveItemPath,
} = require('./item-utils');
const { refuseMakingRoom, renumberUp } = require('./renumber');
const { writeMarkdown } = require('../lib/convert/format-markdown');
const {
  parseFrontmatter,
  replaceBody,
  withTitle,
} = require('../lib/convert/frontmatter');
const {
  footnoteDefinitions,
  linkDefinitions,
  usedDefinitions,
  usedFootnotes,
} = require('../lib/convert/definitions');
const { withoutMark } = require('../lib/text-form');
const { applyRenames } = require('./course-changes');
const { visible } = require('../lib/visible-text');

/**
 * The body of a file as the lines a split counts, and how many lines of the
 * file come before the first of them, so that a line number from an editor can
 * be turned into one of the body. What the frontmatter is, is the parser's
 * answer: a byte order mark, CRLF endings and a space behind a fence are part
 * of the file and change no line number.
 *
 * @returns {{data: object, lines: string[], frontmatter: number, before: number}}
 *   `frontmatter` counts its lines, both fences included; `before` adds the
 *   empty line that usually follows it and is no line of the body.
 */
function _bodyOf(raw) {
  const { data, content } = parseFrontmatter(raw);
  const lines = content.split(/\r?\n/);
  // The body is the end of the file, so what is not in it comes before it.
  const frontmatter = raw.split('\n').length - lines.length;
  const blank = lines[0] === '' ? 1 : 0;
  return {
    data,
    lines: lines.slice(blank),
    frontmatter,
    before: frontmatter + blank,
  };
}

/**
 * One half of a split page with the definitions it uses from the other half,
 * and the labels of those, for the line that says so.
 *
 * A definition stands once in a page, mostly at its end: the address of
 * `![p][r]` in `[r]: _files/p.png`, and the text of a footnote. Cut off from
 * it, the image is the text `![p][r]` and the note a bare `[^1]`. So each half
 * gets a copy of what it uses, at its end. The notes first: the text of one can
 * use a definition too.
 *
 * In a page with two definitions for one label the first wins. The second half
 * may hold the one that lost, so a definition from the first half that it uses
 * goes before its text there (`isSecond`), and wins as it did.
 *
 * @param {string} half - Its lines, as the split cut them.
 * @param {string} other - Those of the other half.
 * @returns {{text: string, labels: string[]}}
 */
function _withDefinitions(half, other, { isSecond = false } = {}) {
  const notes = usedFootnotes(half, footnoteDefinitions(other));
  const under = (text, blocks, gap) =>
    blocks.length === 0
      ? text
      : `${text.replace(/\s+$/, '')}\n\n${blocks.join(gap)}\n`;
  let text = under(
    half,
    notes.map(({ raw }) => raw),
    '\n\n',
  );
  const used = usedDefinitions(text, linkDefinitions(other), {
    first: isSecond,
  });
  const own = new Set(linkDefinitions(text).map(({ label }) => label));
  const above = used.filter(({ label }) => isSecond && own.has(label));
  if (above.length > 0) {
    text = `${above.map(({ raw }) => raw).join('\n')}\n\n${text.replace(/^\n+/, '')}`;
  }
  text = under(
    text,
    used.filter((each) => !above.includes(each)).map(({ raw }) => raw),
    '\n',
  );
  const typed = ({ raw }) => /^ {0,3}(\[(?:\\.|[^[\]\\])+\])/.exec(raw)[1];
  return { text, labels: [...notes, ...used].map(typed) };
}

/** Say which definitions a half of the split got a copy of. */
function reportDefinitions(name, labels) {
  if (labels.length === 0) return;
  console.log(
    `[split-item] ${visible(name)} uses ${labels.map(visible).join(', ')}, ` +
      'defined in the other half, and has a copy of ' +
      `${labels.length === 1 ? 'that definition' : 'those definitions'}.`,
  );
}

/**
 * Core split logic: split file at bodyLine, create new file after original.
 * Exported as _splitFile for testing.
 *
 * Async because both halves go out through `writeMarkdown`, which formats them
 * first. A split rewrites the file it splits, so leaving either half
 * unformatted would put an edit into the author's tree that their next
 * `npm run format` undoes.
 *
 * @param {string} filePath  - Absolute path to the file to split.
 * @param {number} bodyLine  - 1-based line number within the body to split at (lines 1..N stay in original).
 * @param {string} newTitle  - Title for the new (second) file.
 * @param {string} targetDir - Directory containing the file.
 */
async function _splitFile(filePath, bodyLine, newTitle, targetDir) {
  // Before the first half is written over the file.
  const slug = slugOrRefuse(newTitle, 'split-item');
  const { raw } = readPage(filePath, 'split-item');
  const { lines: bodyLines } = _bodyOf(raw);

  if (bodyLine < 1 || bodyLine >= bodyLines.length) {
    console.error(
      `[split-item] Error: Line number must be between 1 and ${bodyLines.length - 1}.`,
    );
    process.exit(1);
  }

  // Determine position for new file
  const fileName = path.basename(filePath);
  const prefixMatch = fileName.match(/^(\d+)/);
  const originalPrefix = prefixMatch ? parseInt(prefixMatch[1], 10) : 1;
  const newPosition = originalPrefix + 1;
  const newFileName = `${pad(newPosition)}-${slug}.md`;
  const items = getItems(targetDir);
  refuseMakingRoom(targetDir, items, newPosition, newFileName);

  // Each half with the definitions it uses from the other one.
  const halves = [
    bodyLines.slice(0, bodyLine).join('\n'),
    bodyLines.slice(bodyLine).join('\n'),
  ];
  const first = _withDefinitions(halves[0], halves[1]);
  const second = _withDefinitions(halves[1], halves[0], { isSecond: true });
  const firstPart = first.text;
  const secondPart = second.text;

  // Write first part back to original file
  const firstResult = replaceBody(raw, '\n' + firstPart + '\n');
  await writeMarkdown(filePath, firstResult, undefined, raw);
  console.log(
    `[split-item] Updated ${visible(path.basename(filePath))} (lines 1-${bodyLine})`,
  );
  reportDefinitions(path.basename(filePath), first.labels);

  // Renumber items at newPosition and above to make room
  let renames = [];
  if (items.some((i) => i.prefix >= newPosition)) {
    renames = renumberUp(targetDir, items, newPosition);
    if (renames.length > 0) {
      console.log('[split-item] Renumbered items to make room:');
      for (const r of renames) {
        console.log(`  ${visible(r.from)} -> ${visible(r.to)}`);
      }
    }
  }

  // The renames are carried once the second half is on disk, not as soon as
  // they land. That half comes out of memory, with the links the file held
  // before the renumber, so a relink run earlier would miss it, and a link it
  // holds to the sibling the renumber just shifted along would be left pointing
  // at the name that sibling no longer has. `finally`, so that a failed write
  // still leaves the sync state agreeing with the renumber that did land.
  try {
    // Create new file with second part. Its frontmatter is the original's with
    // a new title: identity lives in `.canvas-sync.json`, keyed by path, so the
    // new path is a new item and nothing here has to be cleared to make that
    // true.
    const newFilePath = path.join(targetDir, newFileName);
    const secondResult = withTitle(
      replaceBody(raw, '\n' + secondPart + '\n'),
      newTitle,
    );
    // The line endings of the file it comes from, and no byte order mark: that
    // one stays on the file that has it.
    await writeMarkdown(newFilePath, secondResult, undefined, withoutMark(raw));
    console.log(
      `[split-item] Created ${visible(newFileName)} (remaining lines)`,
    );
    reportDefinitions(newFileName, second.labels);
  } finally {
    await applyRenames([{ fromDir: targetDir, renames }]);
  }
}

async function splitItem(options) {
  const opts = options || {};

  // Non-interactive mode (VS Code): --file and --line provided
  if (opts.file && opts.line) {
    const filePath = resolveItemPath(opts.file, 'split-item');
    if (path.extname(filePath) !== '.md') {
      console.error('[split-item] Error: File must be a markdown (.md) file.');
      process.exit(1);
    }

    const rawLine = parseInt(opts.line, 10);
    if (isNaN(rawLine)) {
      console.error('[split-item] Error: --line must be a number.');
      process.exit(1);
    }
    const { raw } = readPage(filePath, 'split-item');
    const { data, frontmatter, before } = _bodyOf(raw);

    if (rawLine <= frontmatter) {
      console.error('[split-item] Error: Split line falls within frontmatter.');
      process.exit(1);
    }

    const bodyLine = rawLine - before;
    if (bodyLine < 1) {
      console.error(
        '[split-item] Error: Split line falls before the body content.',
      );
      process.exit(1);
    }
    const targetDir = path.dirname(filePath);

    // Determine title
    const originalTitle = data.title || path.basename(filePath, '.md');
    const newTitle = opts.title || `${originalTitle} (Part 2)`;

    await _splitFile(filePath, bodyLine, newTitle, targetDir);
    return;
  }

  // Interactive mode
  const rl = createRL({ command: 'split-item', flags: '--file and --line' });

  console.log('[split-item] Split an item into two files\n');

  const { modulePath } = await selectModule(rl);
  const targetDir = await selectTargetDir(rl, modulePath);
  const items = getItems(targetDir);

  if (items.length === 0) {
    rl.close();
    console.log('[split-item] No items found.');
    return;
  }

  printItems(items);

  const itemStr = await prompt(rl, 'Item to split (number)');
  const itemPrefix = parseInt(itemStr, 10);
  const item = items.find((i) => i.prefix === itemPrefix);

  if (!item) {
    rl.close();
    console.error(`[split-item] Error: No item found with number ${itemStr}.`);
    process.exit(1);
  }
  if (item.isDirectory || path.extname(item.name) !== '.md') {
    rl.close();
    console.error('[split-item] Error: Item must be a markdown (.md) file.');
    process.exit(1);
  }

  const filePath = path.join(targetDir, item.name);
  let raw;
  try {
    ({ raw } = readPage(filePath, 'split-item'));
  } catch (err) {
    // An open prompt would keep the command running behind its last message.
    rl.close();
    throw err;
  }
  const { data, lines: displayLines } = _bodyOf(raw);

  console.log(
    `\nFile has ${displayLines.length} body lines (after frontmatter).\n`,
  );

  const lineStr = await prompt(rl, 'Split after line number (body line)');
  const bodyLine = parseInt(lineStr, 10);

  if (isNaN(bodyLine) || bodyLine < 1 || bodyLine >= displayLines.length) {
    rl.close();
    console.error(
      `[split-item] Error: Line number must be between 1 and ${displayLines.length - 1}.`,
    );
    process.exit(1);
  }

  const originalTitle = data.title || path.basename(item.name, '.md');
  const defaultTitle = `${originalTitle} (Part 2)`;
  const newTitle = await prompt(rl, 'Title for the new file', defaultTitle);
  rl.close();

  if (!newTitle) {
    console.error('[split-item] Error: Title is required.');
    process.exit(1);
  }

  await _splitFile(filePath, bodyLine, newTitle, targetDir);
}

module.exports = splitItem;
module.exports._splitFile = _splitFile;
module.exports._bodyOf = _bodyOf;
