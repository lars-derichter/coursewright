const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { isBuiltin } = require('module');

const {
  displayTitle,
  safeReadJSON,
  readCategoryLabel,
  readFrontmatter,
  fileItemTitle,
  itemDisplayName,
  renameRequested,
  extractPosition,
  cliSiblings,
  reorderPosition,
  crossContainerPosition,
  nameSuffix,
  matchBySuffix,
  appendPosition,
  batchPositions,
  sortByVisualOrder,
  validateBatchDrop,
  leavesCourse,
  courseLocation,
  isCourseItemLocation,
  promoteActive,
  seedsDestination,
  getCanvasId,
  moduleCanvasId,
  getModuleCanvasId,
  canvasModuleUrl,
  readEnvConfig,
  CANVAS_ENV_KEYS,
  canvasInUse,
  isWebUrl,
  DEFAULT_PREVIEW_PORT,
  previewPort,
  previewTerminalEntry,
  bareDigits,
  directoryReadError,
  newItemTypes,
  validatePoints,
  curatedTocPath,
  terminalNumber,
  pickTerminal,
  shellFlavour,
  shellQuote,
  commandLineFor,
  UnquotableValue,
  cliEntryPoint,
  courseWorkspaceRoot,
  installedEngine,
  isCourseProject,
  missingCliMessage,
  parseEngineRange,
  parseEngineVersion,
  installedEngineVersion,
  resolveEngine,
  engineCompatibility,
  engineVersionWarning,
  cliChildEnv,
  findNodeOnPath,
  minimumNodeVersion,
  parseNodeVersion,
  resolveCliNode,
  createSerialQueue,
  announceIfSlow,
  createProgressGate,
  parseConfigTitle,
  readSiteTitle,
  classifyPreviewResponse,
  normaliseCanvasBaseUrl,
  stateEnvMismatch,
  LOCAL_CHANGE_NOTE,
  projectPath,
  itemPlace,
  deleteItemPrompt,
  deleteModulePrompt,
  mergePrompt,
  itemPickEntry,
  batchStopMessage,
  splitCliResult,
  resultTarget,
} = require('../../vscode/helpers');
const dotenv = require('dotenv');
const { reorder } = require('../../cli/renumber');
const { getItems } = require('../../cli/item-utils');
const { _moveEntry } = require('../../cli/movetomodule-item');
const { _readPoints: readPoints } = require('../../cli/new-item');
const {
  displayTitle: libraryDisplayTitle,
} = require('../../lib/convert/course-scanner');
const { POINTS_CASES, EMPTY_POINTS } = require('../helpers/points-cases');

function createFiles(dir, names) {
  for (const name of names) {
    fs.writeFileSync(path.join(dir, name), '', 'utf8');
  }
}

/** Entry names in the order the CLI (and the tree) show them. */
function sortedNames(dir) {
  return getItems(dir).map((i) => i.name);
}

describe('helpers: displayTitle', () => {
  it('strips the numeric prefix and spaces the separators out', () => {
    assert.equal(displayTitle('01-welcome'), 'Welcome');
    assert.equal(displayTitle('02-getting-started'), 'Getting started');
    assert.equal(displayTitle('03-my_page'), 'My page');
  });

  it('raises the first character only, leaving author capitals alone', () => {
    // Sentence case, not title case: capitalising every word is wrong in
    // Dutch and French, and "15-e2e-sub" would come out as "E2e Sub".
    assert.equal(displayTitle('04-rest-API'), 'Rest API');
    assert.equal(displayTitle('15-e2e-sub'), 'E2e sub');
  });

  it('leaves an unnumbered name whole and survives an empty remainder', () => {
    assert.equal(displayTitle('introduction'), 'Introduction');
    assert.equal(displayTitle('01-'), '');
  });

  it('agrees with the library copy it was inlined from', () => {
    // The tree label and the Canvas item title come from two implementations
    // of the same rule — this one, and displayTitle in
    // lib/convert/course-scanner.js. A change to either that the other does
    // not follow shows the author one title in VS Code and pushes another.
    for (const name of [
      '01-welcome',
      '02-getting-started',
      '03-my_page',
      '04-rest-API',
      '15-e2e-sub',
      '01-über-uns',
      '01-cafe\u0301',
      'introduction',
      '01-',
      '',
    ]) {
      assert.equal(
        displayTitle(name),
        libraryDisplayTitle(name),
        `the two copies disagree on ${JSON.stringify(name)}`,
      );
    }
  });
});

describe('helpers: safeReadJSON', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-json-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const write = (name, text) => {
    const file = path.join(tmpDir, name);
    fs.writeFileSync(file, text, 'utf8');
    return file;
  };

  it('parses the file', () => {
    const file = write('_category_.json', '{"label": "Intro", "position": 1}');
    assert.deepStrictEqual(safeReadJSON(file), { label: 'Intro', position: 1 });
  });

  it('falls back on a missing file and on malformed JSON', () => {
    // Both are ordinary states in a course folder being edited: a module
    // without a _category_.json, and one saved half-typed. Neither may take
    // the tree down.
    assert.deepStrictEqual(safeReadJSON(path.join(tmpDir, 'absent.json')), {});
    assert.deepStrictEqual(safeReadJSON(write('bad.json', '{oops')), {});
  });

  it('honours the caller fallback, null included', () => {
    // The fallback is the caller's to choose: `readCategoryLabel` asks for
    // null, so a folder with no readable `_category_.json` reads as no
    // category rather than as a category holding nothing.
    assert.equal(safeReadJSON(path.join(tmpDir, 'absent.json'), null), null);
    assert.deepStrictEqual(safeReadJSON(write('bad.json', '{oops'), { a: 1 }), {
      a: 1,
    });
  });
});

describe('helpers: readCategoryLabel', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-category-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const withCategory = (text) => {
    const folder = fs.mkdtempSync(path.join(tmpDir, 'folder-'));
    if (text !== null) {
      fs.writeFileSync(path.join(folder, '_category_.json'), text, 'utf8');
    }
    return folder;
  };

  it('reads the label a category file names', () => {
    assert.equal(
      readCategoryLabel(withCategory('{"label": "Intro", "position": 1}')),
      'Intro',
    );
  });

  it('reads it behind a byte order mark, as the CLI does', () => {
    assert.equal(
      readCategoryLabel(withCategory('\uFEFF{"label": "Intro"}')),
      'Intro',
    );
  });

  it('returns null when there is no label to read', () => {
    // Every way a folder can fail to name itself, and they are all ordinary
    // states of a course being edited rather than corruption.
    assert.equal(readCategoryLabel(withCategory(null)), null, 'no file');
    assert.equal(readCategoryLabel(withCategory('{oops')), null, 'half-typed');
    assert.equal(
      readCategoryLabel(withCategory('null')),
      null,
      'null document',
    );
    assert.equal(readCategoryLabel(withCategory('{"position": 1}')), null);
    assert.equal(readCategoryLabel(withCategory('{"label": ""}')), null);
  });

  it('refuses a label that is not a name', () => {
    // The divergence this reader exists to close. The tree took any truthy
    // label, so `42` was a tree row reading "42" while the module picker,
    // which demanded a string, read the folder name instead; an object label
    // drew a row with no text in it at all. A label is a name or it is nothing,
    // and the caller falls back on `displayTitle` either way.
    assert.equal(readCategoryLabel(withCategory('{"label": 42}')), null);
    assert.equal(readCategoryLabel(withCategory('{"label": true}')), null);
    assert.equal(readCategoryLabel(withCategory('{"label": ["Intro"]}')), null);
    assert.equal(
      readCategoryLabel(withCategory('{"label": {"value": "Intro"}}')),
      null,
    );
  });
});

describe('helpers: readFrontmatter', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-frontmatter-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const write = (text) => {
    const file = path.join(tmpDir, 'page.md');
    fs.writeFileSync(file, text, 'utf8');
    return file;
  };

  it('reads the three fields the tree builds a row from', () => {
    const file = write(
      '---\ncanvas_type: external_url\ntitle: Course platform\nexternal_url: https://example.test/x\n---\n\nBody\n',
    );
    assert.deepStrictEqual(readFrontmatter(file), {
      canvasType: 'external_url',
      title: 'Course platform',
      externalUrl: 'https://example.test/x',
    });
  });

  it('strips the quotes a YAML writer may have added', () => {
    const file = write(
      '---\ntitle: "Chapter 1: intro"\nexternal_url: \'https://example.test/x\'\n---\n',
    );
    const fm = readFrontmatter(file);
    assert.equal(fm.title, 'Chapter 1: intro');
    assert.equal(fm.externalUrl, 'https://example.test/x');
  });

  it('defaults to a page with no title for a file without frontmatter', () => {
    assert.deepStrictEqual(readFrontmatter(write('# Just a heading\n')), {
      canvasType: 'page',
      title: null,
      externalUrl: null,
    });
  });

  it('reads a body with a horizontal rule as no frontmatter at all', () => {
    // The guard is the leading `---`. Without it the first rule anywhere in
    // the body closes a block that never opened, and prose above it that
    // happens to look like fields becomes the row's Canvas type and title:
    // this page would render as an assignment called "Fake".
    const file = write(
      'A page with a rule in it\n\ncanvas_type: assignment\ntitle: Fake\n\n---\n\nmore\n',
    );
    assert.deepStrictEqual(readFrontmatter(file), {
      canvasType: 'page',
      title: null,
      externalUrl: null,
    });
  });

  it('reads a block that is never closed to its end, as the CLI does', () => {
    const fm = readFrontmatter(write('---\ncanvas_type: assignment\n'));
    assert.equal(fm.canvasType, 'assignment');
  });

  it('defaults for a file that is not there to read', () => {
    assert.deepStrictEqual(readFrontmatter(path.join(tmpDir, 'gone.md')), {
      canvasType: 'page',
      title: null,
      externalUrl: null,
    });
  });

  it('reads nothing from the body below the closing delimiter', () => {
    // A line that looks like a field is prose once the block has closed —
    // reading it would give a page the icon and the Canvas URL of an
    // assignment.
    const file = write(
      '---\ntitle: Real\n---\n\ncanvas_type: assignment\ntitle: Fake\n',
    );
    const fm = readFrontmatter(file);
    assert.equal(fm.canvasType, 'page');
    assert.equal(fm.title, 'Real');
  });

  it('keeps the carriage return of a CRLF file out of the values', () => {
    // A file written on Windows, or pulled through a CRLF-normalising git
    // checkout, must not leave "page\r" as the canvas type: nothing matches
    // that against the icon map or the Canvas URL branches.
    const file = write(
      '---\r\ncanvas_type: assignment\r\ntitle: Homework\r\n---\r\n',
    );
    assert.equal(readFrontmatter(file).canvasType, 'assignment');
    assert.equal(readFrontmatter(file).title, 'Homework');
  });
});

describe('helpers: cliSiblings', () => {
  it('keeps only numeric-prefixed entries, sorted by prefix', () => {
    assert.deepStrictEqual(
      cliSiblings([
        '07-c.md',
        'notes.md',
        '01-a.md',
        '_files',
        '03-b',
        '_category_.json',
      ]),
      ['01-a.md', '03-b', '07-c.md'],
    );
  });
});

describe('helpers: reorderPosition', () => {
  it('returns the ordinal, not the prefix, with gapped numbering', () => {
    const names = ['01-a.md', '03-b.md', '07-c.md'];
    assert.equal(reorderPosition(names, '01-a.md'), 1);
    assert.equal(reorderPosition(names, '03-b.md'), 2);
    assert.equal(reorderPosition(names, '07-c.md'), 3);
  });

  it('returns 1 for the first entry of a 00-based list', () => {
    const names = ['00-a.md', '01-b.md', '02-c.md'];
    assert.equal(reorderPosition(names, '00-a.md'), 1);
    assert.equal(reorderPosition(names, '02-c.md'), 3);
  });

  it('ignores unnumbered entries and rejects one as a target', () => {
    const names = ['notes.md', '01-a.md', '02-b.md'];
    assert.equal(reorderPosition(names, '02-b.md'), 2);
    assert.equal(reorderPosition(names, 'notes.md'), null);
  });
});

describe('helpers: crossContainerPosition', () => {
  it('returns the literal prefix, because movetomodule-item takes one', () => {
    assert.equal(crossContainerPosition('07-c.md'), 7);
    assert.equal(crossContainerPosition('03-b.md'), 3);
  });

  it('returns 0 for a 00 prefix, a slot the CLI refuses to fill', () => {
    // The CLI rejects positions below 1 and renumberUp cannot shift a 00
    // entry out of the way, so the drop handlers must refuse this drop
    // instead of passing the position on.
    assert.equal(crossContainerPosition('00-a.md'), 0);
  });

  it('rejects an unnumbered target', () => {
    assert.equal(crossContainerPosition('notes.md'), null);
  });
});

describe('helpers: reorderPosition drives reorder() onto the drop slot', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-reorder-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function drop(draggedName, targetName) {
    const position = reorderPosition(fs.readdirSync(tmpDir), targetName);
    const items = getItems(tmpDir);
    const source = items.find((i) => i.name === draggedName);
    reorder(tmpDir, items, source.name, position);
  }

  it('down-move: the dragged item takes the target slot, no off-by-one', () => {
    createFiles(tmpDir, ['01-a.md', '02-b.md', '03-c.md', '04-d.md']);
    // Drag a onto c (slot 3). The CLI removes a first; the splice into the
    // post-removal list must still land a exactly in slot 3.
    drop('01-a.md', '03-c.md');
    assert.deepStrictEqual(sortedNames(tmpDir), [
      '01-b.md',
      '02-c.md',
      '03-a.md',
      '04-d.md',
    ]);
  });

  it('up-move: the dragged item takes the target slot', () => {
    createFiles(tmpDir, ['00-a.md', '01-b.md', '02-c.md', '03-d.md']);
    // 00-based numbering: b sits in slot 2, and dragging d onto it must land
    // d in slot 2 — passing the filename prefix 1 would land it one slot off.
    drop('03-d.md', '01-b.md');
    assert.deepStrictEqual(sortedNames(tmpDir), [
      '01-a.md',
      '02-d.md',
      '03-b.md',
      '04-c.md',
    ]);
  });

  it('gapped numbering: the prefix would be out of range, the ordinal works', () => {
    createFiles(tmpDir, ['01-a.md', '03-b.md', '07-c.md']);
    // Dragging a onto 07-c used to pass position 7 with only 3 items.
    drop('01-a.md', '07-c.md');
    assert.deepStrictEqual(sortedNames(tmpDir), [
      '01-b.md',
      '02-c.md',
      '03-a.md',
    ]);
  });
});

describe('helpers: nameSuffix', () => {
  it('strips the numeric prefix and keeps everything after it', () => {
    assert.equal(nameSuffix('03-foo.md'), '-foo.md');
    assert.equal(nameSuffix('00-intro'), '-intro');
  });

  it('leaves an unnumbered name whole', () => {
    assert.equal(nameSuffix('notes.md'), 'notes.md');
  });
});

describe('helpers: matchBySuffix', () => {
  it('finds numbered entries sharing the suffix, in prefix order', () => {
    assert.deepStrictEqual(
      matchBySuffix(['07-a.md', 'notes.md', '01-a.md', '02-b.md'], '-a.md'),
      ['01-a.md', '07-a.md'],
    );
  });

  it('never matches an unnumbered entry', () => {
    assert.deepStrictEqual(matchBySuffix(['notes.md'], 'notes.md'), []);
  });
});

describe('helpers: appendPosition', () => {
  it('is one past the highest prefix, gaps and all', () => {
    assert.equal(appendPosition(['01-a.md', '07-c.md', 'notes.md']), 8);
  });

  it('is 1 for a container with no numbered entries', () => {
    assert.equal(appendPosition([]), 1);
    assert.equal(appendPosition(['notes.md', '_category_.json']), 1);
  });
});

describe('helpers: batchPositions', () => {
  it('counts up from the base, one prefix per dragged entry', () => {
    assert.deepStrictEqual(batchPositions(3, 3), [3, 4, 5]);
    assert.deepStrictEqual(batchPositions(6, 1), [6]);
  });

  it('allows a batch that ends exactly on 99', () => {
    assert.deepStrictEqual(batchPositions(97, 3), [97, 98, 99]);
  });

  it('refuses a batch that would run past 99', () => {
    assert.equal(batchPositions(98, 3), null);
    assert.equal(batchPositions(100, 1), null);
  });
});

// Rows as handleDrag serialises them. `sub` puts a file inside a subsection;
// kind 'subheader' makes the row a subsection itself.
function dragRow(module, entry, { sub = null, kind = 'page' } = {}) {
  const moduleDir = path.join('/ws', 'course', module);
  const container = sub ? path.join(moduleDir, sub) : moduleDir;
  return {
    contextValue: kind,
    filePath: kind === 'subheader' ? null : path.join(container, entry),
    folderPath: kind === 'subheader' ? path.join(moduleDir, entry) : null,
    moduleFolderName: module,
    subfolderName: sub,
    entryName: entry,
    position: extractPosition(entry),
  };
}

describe('helpers: sortByVisualOrder', () => {
  it('orders across modules by module prefix, then entry prefix', () => {
    const rows = [
      dragRow('10-late', '01-a.md'),
      dragRow('02-early', '05-b.md'),
      dragRow('02-early', '01-c.md'),
    ];
    assert.deepStrictEqual(
      sortByVisualOrder(rows).map((r) => r.entryName),
      ['01-c.md', '05-b.md', '01-a.md'],
    );
  });

  it('keeps a subsection header before its children and slots both by the subsection prefix', () => {
    const rows = [
      dragRow('01-m', '03-b.md'),
      dragRow('01-m', '01-x.md', { sub: '02-s' }),
      dragRow('01-m', '02-s', { kind: 'subheader' }),
    ];
    assert.deepStrictEqual(
      sortByVisualOrder(rows).map((r) => r.entryName),
      ['02-s', '01-x.md', '03-b.md'],
    );
  });
});

describe('helpers: validateBatchDrop', () => {
  const ws = path.join('/ws', 'course');
  const dir = (...parts) => path.join(ws, ...parts);

  // A fake tree: dir path -> entries. Missing dirs list as empty, matching
  // the provider's readdir fallback.
  function readDirFrom(tree) {
    return (d) =>
      (tree[d] || []).map((name) => ({
        name: name.replace(/\/$/, ''),
        isDirectory: name.endsWith('/'),
      }));
  }

  const rootDest = { dir: dir('05-dest'), subfolderName: null };
  const subDest = {
    dir: dir('05-dest', '02-sub'),
    subfolderName: '02-sub',
  };

  it('accepts a clean cross-module batch', () => {
    const rows = [dragRow('01-m', '01-a.md'), dragRow('01-m', '02-b.md')];
    const tree = { [dir('01-m')]: ['01-a.md', '02-b.md'] };
    assert.equal(validateBatchDrop(rows, rootDest, readDirFrom(tree)), null);
  });

  it('refuses an unnumbered dragged entry by name', () => {
    const rows = [dragRow('01-m', '01-a.md'), dragRow('01-m', 'notes.md')];
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom({})),
      /"notes\.md" has no numeric prefix/,
    );
  });

  it('refuses a dragged subsection when the destination is a subsection', () => {
    // Not a nesting rule: a single subheader dropped onto a subheader takes
    // its slot at the module root. The batch is refused because files would
    // land inside the target while the subheader lands beside it.
    const rows = [
      dragRow('01-m', '01-a.md'),
      dragRow('01-m', '02-s', { kind: 'subheader' }),
    ];
    assert.match(
      validateBatchDrop(rows, subDest, readDirFrom({})),
      /"02-s" is a subsection, which can only land beside "02-sub"/,
    );
  });

  it('refuses a dragged row inside an unnumbered subsection', () => {
    // Re-resolution finds subsections by suffix among numbered CLI siblings,
    // so an unnumbered one would strand the batch after its first move.
    const rows = [
      dragRow('01-m', '00-a.md'),
      dragRow('01-m', '01-in.md', { sub: 'extra' }),
    ];
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom({})),
      /"extra" has no numeric prefix, so the batch cannot re-find it/,
    );
  });

  it('refuses an unnumbered destination subsection', () => {
    const rows = [dragRow('01-m', '01-a.md'), dragRow('01-m', '02-b.md')];
    const dest = { dir: dir('05-dest', 'notes'), subfolderName: 'notes' };
    assert.match(
      validateBatchDrop(rows, dest, readDirFrom({})),
      /"notes" has no numeric prefix, so the batch cannot re-find it/,
    );
  });

  it('refuses a file dragged along with the subsection that holds it', () => {
    const rows = [
      dragRow('01-m', '02-s', { kind: 'subheader' }),
      dragRow('01-m', '01-x.md', { sub: '02-s' }),
    ];
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom({})),
      /moving the subsection already moves it/,
    );
  });

  it('refuses a same-container multi-item reorder outright', () => {
    const rows = [dragRow('05-dest', '01-a.md'), dragRow('05-dest', '02-b.md')];
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom({})),
      /multi-item reorder/,
    );
  });

  it('refuses a batch that mixes a reorder into a move, naming the resident', () => {
    const rows = [dragRow('01-m', '01-a.md'), dragRow('05-dest', '02-b.md')];
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom({})),
      /"02-b\.md" is already in the destination/,
    );
  });

  it('refuses suffix twins in a source container', () => {
    const rows = [dragRow('01-m', '01-a.md'), dragRow('01-m', '02-b.md')];
    const tree = { [dir('01-m')]: ['01-a.md', '02-b.md', '07-a.md'] };
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom(tree)),
      /"01-a\.md" and "07-a\.md" differ only in their numeric prefix/,
    );
  });

  it('refuses suffix twins among source subsection directories', () => {
    const rows = [dragRow('01-m', '01-x.md', { sub: '02-s' })];
    const tree = {
      [dir('01-m')]: ['02-s/', '05-s/', '03-b.md'],
      [dir('01-m', '02-s')]: ['01-x.md'],
    };
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom(tree)),
      /Subsections "02-s" and "05-s"/,
    );
  });

  it('refuses a dragged subsection landing next to its suffix twin', () => {
    // Dest is 05-dest's root; one row comes out of its subsection 02-s while
    // another row lands a subsection also suffixed "-s" in that same root.
    const rows = [
      dragRow('05-dest', '01-x.md', { sub: '02-s' }),
      dragRow('01-m', '03-s', { kind: 'subheader' }),
    ];
    const tree = {
      [dir('05-dest')]: ['02-s/'],
      [dir('05-dest', '02-s')]: ['01-x.md'],
      [dir('01-m')]: ['03-s/'],
    };
    assert.match(
      validateBatchDrop(rows, rootDest, readDirFrom(tree)),
      /Landing "03-s" next to subsection "02-s"/,
    );
  });

  it('refuses a destination subsection with a suffix twin', () => {
    const rows = [dragRow('01-m', '01-a.md')];
    const tree = {
      [dir('01-m')]: ['01-a.md'],
      [dir('05-dest')]: ['02-sub/', '04-sub/'],
    };
    assert.match(
      validateBatchDrop(rows, subDest, readDirFrom(tree)),
      /could not re-find the destination/,
    );
  });
});

describe('helpers: crossContainerPosition drives moveEntry onto the drop slot', () => {
  let tmpDir;
  let sourceDir;
  let destDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-crossmove-'));
    sourceDir = path.join(tmpDir, 'source');
    destDir = path.join(tmpDir, 'dest');
    fs.mkdirSync(sourceDir);
    fs.mkdirSync(destDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('lands in a gapped destination at the target slot', () => {
    createFiles(sourceDir, ['01-x.md']);
    createFiles(destDir, ['01-a.md', '03-b.md', '07-c.md']);
    _moveEntry(
      sourceDir,
      '01-x.md',
      destDir,
      crossContainerPosition('03-b.md'),
    );
    // x takes b's slot (second in the visual list); b and c shift a prefix up.
    assert.deepStrictEqual(sortedNames(destDir), [
      '01-a.md',
      '03-x.md',
      '04-b.md',
      '08-c.md',
    ]);
  });

  it('lands on the last item of a gapped destination without a range error', () => {
    createFiles(sourceDir, ['01-x.md']);
    createFiles(destDir, ['01-a.md', '03-b.md', '07-c.md']);
    _moveEntry(
      sourceDir,
      '01-x.md',
      destDir,
      crossContainerPosition('07-c.md'),
    );
    assert.deepStrictEqual(sortedNames(destDir), [
      '01-a.md',
      '03-b.md',
      '07-x.md',
      '08-c.md',
    ]);
  });
});

describe('helpers: batchPositions drives sequential moveEntry in dragged order', () => {
  let tmpDir;
  let sourceDir;
  let destDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-batchmove-'));
    sourceDir = path.join(tmpDir, 'source');
    destDir = path.join(tmpDir, 'dest');
    fs.mkdirSync(sourceDir);
    fs.mkdirSync(destDir);
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // The batch loop the provider runs: each entry is re-found by suffix in the
  // freshly listed source, because the gap-close after every move renames the
  // entries still waiting their turn.
  function moveBatch(entryNames, positions) {
    for (const [i, name] of entryNames.entries()) {
      const matches = matchBySuffix(
        fs.readdirSync(sourceDir),
        nameSuffix(name),
      );
      assert.equal(matches.length, 1, `stale "${name}" must resolve uniquely`);
      _moveEntry(sourceDir, matches[0], destDir, positions[i]);
    }
  }

  it('take-slot: three entries land in dragged order on the target slot, gapped destination and renumbered source included', () => {
    createFiles(sourceDir, ['01-a.md', '02-b.md', '03-c.md']);
    createFiles(destDir, ['01-x.md', '03-t.md', '07-y.md']);
    const positions = batchPositions(crossContainerPosition('03-t.md'), 3);
    assert.deepStrictEqual(positions, [3, 4, 5]);
    // After the first move the source gap-close renames 02-b -> 01-b and
    // 03-c -> 02-c: the serialised paths are stale from then on.
    moveBatch(['01-a.md', '02-b.md', '03-c.md'], positions);
    assert.deepStrictEqual(sortedNames(destDir), [
      '01-x.md',
      '03-a.md',
      '04-b.md',
      '05-c.md',
      '06-t.md',
      '10-y.md',
    ]);
    assert.deepStrictEqual(sortedNames(sourceDir), []);
  });

  it('append: each entry advances one past the previous, never re-reading the CLI default', () => {
    createFiles(sourceDir, ['01-a.md', '02-b.md', '03-c.md']);
    createFiles(destDir, ['02-x.md', '05-y.md']);
    const base = appendPosition(fs.readdirSync(destDir));
    assert.equal(base, 6);
    moveBatch(['01-a.md', '02-b.md', '03-c.md'], batchPositions(base, 3));
    assert.deepStrictEqual(sortedNames(destDir), [
      '02-x.md',
      '05-y.md',
      '06-a.md',
      '07-b.md',
      '08-c.md',
    ]);
  });
});

describe('helpers: courseLocation', () => {
  const ws = path.join('/ws');
  const file = (...parts) => path.join('/ws', 'course', ...parts);

  it('finds the module of a file at module root', () => {
    assert.deepStrictEqual(courseLocation(ws, file('01-mod', '03-page.md')), {
      moduleFolder: '01-mod',
      segments: ['03-page.md'],
    });
  });

  it('keeps the whole path below the module for a nested subsection file', () => {
    assert.deepStrictEqual(
      courseLocation(ws, file('01-mod', '02-sub', '01-page.md')),
      { moduleFolder: '01-mod', segments: ['02-sub', '01-page.md'] },
    );
  });

  it('claims a _files asset for its module', () => {
    // segments[0] then names an entry no picker lists, which promotes no
    // item row, but the module answer is what the module pickers need.
    assert.deepStrictEqual(
      courseLocation(ws, file('01-mod', '_files', 'diagram.png')),
      { moduleFolder: '01-mod', segments: ['_files', 'diagram.png'] },
    );
  });

  it('returns null for a file directly in the course/ root', () => {
    assert.equal(courseLocation(ws, file('index.md')), null);
  });

  it('returns null under an underscore or unnumbered top-level folder', () => {
    assert.equal(courseLocation(ws, file('_shared', 'note.md')), null);
    assert.equal(courseLocation(ws, file('drafts', 'note.md')), null);
  });

  it('returns null for a file outside the workspace', () => {
    assert.equal(
      courseLocation(ws, path.join('/elsewhere', 'course', '01-mod', 'a.md')),
      null,
    );
  });

  it('never matches on a bare path prefix', () => {
    // 01-mod-extra is its own module, not a file inside 01-mod; and a
    // course-extra/ sibling of course/ is outside course/ entirely.
    assert.deepStrictEqual(courseLocation(ws, file('01-mod-extra', 'a.md')), {
      moduleFolder: '01-mod-extra',
      segments: ['a.md'],
    });
    assert.equal(
      courseLocation(ws, path.join('/ws', 'course-extra', '01-mod', 'a.md')),
      null,
    );
  });

  it('shrugs off trailing separators', () => {
    assert.deepStrictEqual(
      courseLocation(`${ws}${path.sep}`, file('01-mod', 'a.md')),
      { moduleFolder: '01-mod', segments: ['a.md'] },
    );
    // The module directory itself, trailing separator and all, is not a file
    // inside the module.
    assert.equal(courseLocation(ws, `${file('01-mod')}${path.sep}`), null);
  });

  it('folds case only where the platform does', () => {
    // No case-folding is added here and none is taken away: the comparison is
    // `path.relative`, which is case-sensitive on POSIX and case-insensitive on
    // win32. So `Course/` is a directory of its own on one and the same
    // directory as `course/` on the other, and the answer follows the platform
    // the editor is actually running on.
    const mixed = path.join('/ws', 'Course', '01-m', 'a.md');
    if (process.platform === 'win32') {
      assert.deepStrictEqual(courseLocation(ws, mixed), {
        moduleFolder: '01-m',
        segments: ['a.md'],
      });
    } else {
      assert.equal(courseLocation(ws, mixed), null);
    }
  });

  it('returns null when either input is missing', () => {
    assert.equal(courseLocation(null, file('01-mod', 'a.md')), null);
    assert.equal(courseLocation(ws, null), null);
    assert.equal(courseLocation(ws, path.join('/ws', 'course')), null);
  });
});

describe('helpers: promoteActive', () => {
  const items = () => [
    { label: 'a', description: '01-a', folder: '01-a' },
    { label: 'b', description: '01-b', folder: '01-b' },
    { label: 'c', description: '01-c', folder: '01-c' },
  ];

  it('moves the match to the front, marked, keeping every entry', () => {
    const result = promoteActive(items(), (i) => i.folder === '01-c', 'here');
    assert.deepStrictEqual(
      result.map((i) => i.label),
      ['c', 'a', 'b'],
    );
    assert.equal(result[0].description, '01-c · here');
    assert.equal(result.length, 3);
  });

  it('marks a match that is already first', () => {
    const result = promoteActive(items(), (i) => i.folder === '01-a', 'here');
    assert.deepStrictEqual(
      result.map((i) => i.label),
      ['a', 'b', 'c'],
    );
    assert.equal(result[0].description, '01-a · here');
  });

  it('uses the note alone when the entry has no description', () => {
    const result = promoteActive(
      [{ label: 'x' }, { label: 'y', description: '' }],
      (i) => i.label === 'y',
      'current file',
    );
    assert.equal(result[0].description, 'current file');
  });

  it('returns the list untouched when nothing matches', () => {
    const input = items();
    assert.deepStrictEqual(
      promoteActive(input, () => false, 'here'),
      input,
    );
  });

  it('mutates neither the list nor the promoted entry', () => {
    const input = items();
    promoteActive(input, (i) => i.folder === '01-b', 'here');
    assert.deepStrictEqual(input, items());
  });
});

describe('helpers: seedsDestination', () => {
  const at = (moduleFolder, ...segments) => ({ moduleFolder, segments });

  it('seeds for an item outside the active module', () => {
    assert.equal(
      seedsDestination(at('02-other', '01-a.md'), at('01-mod', '03-b.md')),
      true,
    );
  });

  it('refuses an item already in the active module', () => {
    // Seeded, Enter would run movetomodule-item onto the item's own module,
    // which appends and gap-closes: a silent move to the end, not a no-op.
    assert.equal(
      seedsDestination(at('01-mod', '01-a.md'), at('01-mod', '03-b.md')),
      false,
    );
    // Same module even when the two sit in different subsections of it.
    assert.equal(
      seedsDestination(
        at('01-mod', '02-sub', '01-a.md'),
        at('01-mod', '03-b.md'),
      ),
      false,
    );
  });

  it('refuses without an active file to offer', () => {
    assert.equal(seedsDestination(at('02-other', '01-a.md'), null), false);
  });

  it('refuses an item it cannot place', () => {
    assert.equal(seedsDestination(null, at('01-mod', '03-b.md')), false);
    assert.equal(seedsDestination(null, null), false);
  });
});

describe('helpers: getCanvasId and getModuleCanvasId', () => {
  // The same v4 state the two lookups read, on disk, because both of them
  // reach for `.canvas-sync.json` themselves: they are what turns a tree row
  // into a Canvas address, and no markdown file carries an id any more.
  const state = {
    schema_version: 4,
    modules: {
      '01-intro': {
        canvas_module_id: 67890,
        name: 'Intro',
        items: {
          '01-intro/01-welcome.md': {
            canvas_type: 'page',
            canvas_id: 'welcome',
          },
          '01-intro/02-sub/01-deep.md': {
            canvas_type: 'assignment',
            canvas_id: 4321,
          },
          '01-intro/03-draft.md': { canvas_type: 'page', canvas_id: null },
        },
      },
      '02-planning': {
        name: 'Planning',
        items: {
          '02-planning/01-brief.md': { canvas_type: 'page', canvas_id: 999 },
        },
      },
    },
  };

  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-state-'));
    fs.writeFileSync(
      path.join(root, '.canvas-sync.json'),
      JSON.stringify(state),
      'utf8',
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const inCourse = (...parts) => path.join(root, 'course', ...parts);

  it('returns the id as a string, whichever module row holds it', () => {
    // A page id is a slug, an assignment id is a number, and the row may sit
    // under any module: the lookup is by path key, not by module.
    assert.equal(
      getCanvasId(root, inCourse('01-intro', '01-welcome.md')),
      'welcome',
    );
    assert.equal(
      getCanvasId(root, inCourse('02-planning', '01-brief.md')),
      '999',
    );
  });

  it('reads a state behind a byte order mark, as the CLI does', () => {
    const file = path.join(root, '.canvas-sync.json');
    fs.writeFileSync(file, `\uFEFF${fs.readFileSync(file, 'utf8')}`);
    assert.equal(
      getCanvasId(root, inCourse('01-intro', '01-welcome.md')),
      'welcome',
    );
  });

  it('keys a subsection file with forward slashes', () => {
    // The state is committed and shared between machines, so its keys are
    // always forward-slashed; on Windows the native separator would miss.
    assert.equal(
      getCanvasId(root, inCourse('01-intro', '02-sub', '01-deep.md')),
      '4321',
    );
  });

  it('returns null for a file the state has no id for', () => {
    // Not pushed yet (no row) and pushed-but-idless are the same answer: the
    // caller says "this item has not been pushed to Canvas yet".
    assert.equal(getCanvasId(root, inCourse('01-intro', '99-new.md')), null);
    assert.equal(getCanvasId(root, inCourse('01-intro', '03-draft.md')), null);
  });

  it('returns null outside course/, and for course/ itself', () => {
    assert.equal(
      getCanvasId(root, path.join(root, 'sources', 'note.md')),
      null,
    );
    assert.equal(getCanvasId(root, path.join(root, 'course')), null);
    assert.equal(
      getCanvasId(root, path.join(root, 'course-extra', '01-intro', 'a.md')),
      null,
    );
  });

  it('draws the course/ boundary where courseLocation draws it', () => {
    // Both lookups turn an absolute path into a place inside course/, and they
    // used to decide "inside" two different ways four screens apart: this one
    // with `relative.startsWith('..')`, the other with the whole test. A folder
    // whose name begins with two dots is the case where the shortcut is wrong
    // on this platform — `..archive` is a legal directory name, and a file in
    // it is as much inside course/ as any other. The other half of the
    // divergence is Windows-only and pinned below.
    fs.writeFileSync(
      path.join(root, '.canvas-sync.json'),
      JSON.stringify({
        schema_version: 4,
        modules: {
          '..archive': {
            name: 'Archive',
            items: {
              '..archive/01-old.md': { canvas_type: 'page', canvas_id: 'old' },
            },
          },
        },
      }),
      'utf8',
    );
    assert.equal(getCanvasId(root, inCourse('..archive', '01-old.md')), 'old');
    // And the pickers' side of the same boundary agrees it is inside, even
    // though its own numbered-module rule then declines to place it.
    assert.equal(
      courseLocation(root, inCourse('..archive', '01-old.md')),
      null,
    );
    assert.deepStrictEqual(
      courseLocation(root, inCourse('01-mod', '..archive', 'a.md')),
      { moduleFolder: '01-mod', segments: ['..archive', 'a.md'] },
    );
  });

  it('refuses a path on a drive of its own, which only Windows produces', () => {
    // The other half of the divergence, and the half that cannot be driven
    // through `getCanvasId` here: `path.relative` answers with an absolute path
    // only when there is no walk between the two at all, and on POSIX there
    // always is one. So the rule is exercised at the flavour it exists for.
    // Hardcoding `path` inside it would leave the leg written for Windows
    // testable only on Windows, which is a leg nobody here can break on purpose
    // and therefore nobody here can keep.
    const foreign = path.win32.relative('C:\\ws\\course', 'D:\\other\\x.md');
    assert.equal(foreign, 'D:\\other\\x.md');
    assert.ok(
      !foreign.startsWith('..'),
      'the old shortcut read a second drive as a course file and keyed it',
    );
    assert.ok(
      leavesCourse(foreign, path.win32),
      'a path on another drive is outside course/, whatever it starts with',
    );
    // And the same answer is inside on POSIX, where `D:\other\x.md` is one
    // ordinary filename: the rule follows the flavour rather than the string.
    assert.equal(leavesCourse(foreign, path.posix), false);
    assert.equal(leavesCourse('', path.win32), true);
    assert.equal(leavesCourse('..', path.win32), true);
    assert.equal(leavesCourse('..\\up.md', path.win32), true);
    assert.equal(leavesCourse('01-mod\\a.md', path.win32), false);
  });

  it('never keys a path the boundary refused', () => {
    // The end the rule exists for: a refused path must not reach the state as a
    // key. Seeded with the row a missing `isAbsolute` leg would find on Windows,
    // so the branch below is a real lookup rather than a null that would have
    // come back anyway.
    fs.writeFileSync(
      path.join(root, '.canvas-sync.json'),
      JSON.stringify({
        schema_version: 4,
        modules: {
          m: {
            name: 'M',
            items: {
              'D:/other/x.md': { canvas_type: 'page', canvas_id: 'foreign' },
              '../outside.md': { canvas_type: 'page', canvas_id: 'escaped' },
            },
          },
        },
      }),
      'utf8',
    );
    assert.equal(getCanvasId(root, path.join(root, 'outside.md')), null);
    if (process.platform === 'win32') {
      assert.equal(getCanvasId('C:\\ws', 'D:\\other\\x.md'), null);
    }
  });

  it('returns null without a workspace root', () => {
    assert.equal(
      getCanvasId(null, inCourse('01-intro', '01-welcome.md')),
      null,
    );
    assert.equal(getModuleCanvasId(null, '01-intro'), null);
    assert.equal(getModuleCanvasId(root, null), null);
  });

  it('reads the module id off the module row', () => {
    assert.equal(getModuleCanvasId(root, '01-intro'), '67890');
    // Created locally, never pushed: the row exists, the id does not.
    assert.equal(getModuleCanvasId(root, '02-planning'), null);
    assert.equal(getModuleCanvasId(root, '09-unknown'), null);
  });

  it('reads the state fresh, so a push mid-session is seen', () => {
    // A cached state would send the author to the wrong object after a pull,
    // or to none at all for an item that has only just been created.
    assert.equal(getCanvasId(root, inCourse('01-intro', '99-new.md')), null);
    const pushed = JSON.parse(JSON.stringify(state));
    pushed.modules['01-intro'].items['01-intro/99-new.md'] = {
      canvas_type: 'page',
      canvas_id: 555,
    };
    fs.writeFileSync(
      path.join(root, '.canvas-sync.json'),
      JSON.stringify(pushed),
      'utf8',
    );
    assert.equal(getCanvasId(root, inCourse('01-intro', '99-new.md')), '555');
  });

  it('treats a missing or corrupt state as no ids at all', () => {
    fs.writeFileSync(path.join(root, '.canvas-sync.json'), '{oops', 'utf8');
    assert.equal(
      getCanvasId(root, inCourse('01-intro', '01-welcome.md')),
      null,
    );
    assert.equal(getModuleCanvasId(root, '01-intro'), null);
    fs.rmSync(path.join(root, '.canvas-sync.json'), { force: true });
    assert.equal(
      getCanvasId(root, inCourse('01-intro', '01-welcome.md')),
      null,
    );
    assert.equal(getModuleCanvasId(root, '01-intro'), null);
  });
});

describe('helpers: moduleCanvasId', () => {
  // A v4 sync state, trimmed to what the lookup reads: 01-intro has been
  // pushed, 02-planning was created locally and never has.
  const state = {
    schema_version: 4,
    modules: {
      '01-intro': {
        canvas_module_id: 67890,
        name: 'Intro',
        items: {
          '01-intro/01-welcome.md': { canvas_type: 'page', canvas_id: 1234 },
        },
      },
      '02-planning': {
        name: 'Planning',
        items: {
          '02-planning/01-brief.md': { canvas_type: 'page', canvas_id: 4321 },
        },
      },
    },
  };

  it('returns the module id as a string, as the URL needs it', () => {
    assert.equal(moduleCanvasId(state, '01-intro'), '67890');
  });

  it('returns null for a module the state records without an id', () => {
    // The row exists the moment an item is dragged into the folder; the
    // canvas_module_id only arrives with the first push.
    assert.equal(moduleCanvasId(state, '02-planning'), null);
  });

  it('never reads a module id out of an item row', () => {
    // The items under 02-planning do carry Canvas ids. Mistaking one of them
    // for the module's would anchor the modules page at a page's id.
    assert.equal(moduleCanvasId(state, '02-planning'), null);
    assert.notEqual(moduleCanvasId(state, '01-intro'), '4321');
  });

  it('returns null for a folder the state does not know', () => {
    assert.equal(moduleCanvasId(state, '09-new'), null);
  });

  it('survives a missing or empty state', () => {
    assert.equal(moduleCanvasId(null, '01-intro'), null);
    assert.equal(moduleCanvasId({}, '01-intro'), null);
    assert.equal(moduleCanvasId({ modules: {} }, '01-intro'), null);
  });
});

describe('helpers: canvasModuleUrl', () => {
  const base = 'https://school.instructure.com';

  it('anchors the modules page at the module itself', () => {
    assert.equal(
      canvasModuleUrl(base, 12345, '67890'),
      'https://school.instructure.com/courses/12345/modules#module_67890',
    );
  });

  it('falls back to the plain modules page without an id', () => {
    // A module that has never been pushed has nothing to anchor on, and the
    // list is still where the author was heading.
    assert.equal(
      canvasModuleUrl(base, 12345, null),
      'https://school.instructure.com/courses/12345/modules',
    );
  });
});

describe('helpers: readEnvConfig', () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-env-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const writeEnv = (text) => {
    fs.writeFileSync(path.join(root, '.env'), text, 'utf8');
    return readEnvConfig(root);
  };

  it('reads the pairs "Open in Canvas" builds its URL from', () => {
    const env = writeEnv(
      'CANVAS_API_URL=https://school.instructure.com/api/v1\nCANVAS_COURSE_ID=45083\n',
    );
    assert.equal(env.CANVAS_API_URL, 'https://school.instructure.com/api/v1');
    assert.equal(env.CANVAS_COURSE_ID, '45083');
  });

  it('skips comment lines and blank lines, commented-out keys included', () => {
    // A commented-out key is the shape that matters, and the one a hand-edited
    // .env grows: last year's credentials kept alongside this year's. Only the
    // leading `^` of the line pattern tells the two apart, and read as live
    // configuration a stale id would send "Open in Canvas" to the course the
    // author had deliberately retired. dotenv skips them too.
    const env = writeEnv(
      '# Canvas credentials\n\nCANVAS_COURSE_ID=45083\n# CANVAS_COURSE_ID=99999\n# CANVAS_API_TOKEN=last-years-token\n\n# end\n',
    );
    assert.deepStrictEqual(env, { CANVAS_COURSE_ID: '45083' });
  });

  it('trims the whitespace around a bare value', () => {
    const env = writeEnv('CANVAS_COURSE_ID =  45083  \n');
    assert.equal(env.CANVAS_COURSE_ID, '45083');
  });

  it('splits on the first = only', () => {
    // A token is base64 and an API URL carries query strings; both hold =.
    const env = writeEnv('CANVAS_API_TOKEN=abc==def\n');
    assert.equal(env.CANVAS_API_TOKEN, 'abc==def');
  });

  it('reads a key with nothing after the = without losing the rest', () => {
    const env = writeEnv('CANVAS_COURSE_ID=\nCANVAS_API_URL=https://x.test\n');
    assert.equal(env.CANVAS_COURSE_ID, '');
    assert.equal(env.CANVAS_API_URL, 'https://x.test');
  });

  it('reads a CRLF file the same as an LF one', () => {
    // `.` never matches a carriage return and `$` without the `m` flag does
    // not match before one, so `KEY=value\r` used to match nothing at all: a
    // .env written on Windows read as empty, and "Open in Canvas" reported no
    // Canvas configuration on a workspace that had one, while every CLI
    // command read the same file through dotenv without trouble.
    const crlf = writeEnv(
      'CANVAS_API_URL=https://x.test\r\nCANVAS_COURSE_ID=45083\r\n',
    );
    assert.deepStrictEqual(crlf, {
      CANVAS_API_URL: 'https://x.test',
      CANVAS_COURSE_ID: '45083',
    });
    assert.deepStrictEqual(
      writeEnv('CANVAS_API_URL=https://x.test\nCANVAS_COURSE_ID=45083\n'),
      crlf,
    );
  });

  it('reads a file that mixes the two endings', () => {
    // One author on Windows and one on macOS editing the same .env, or an
    // editor that appends in its own ending: every line is read whichever way
    // it ends, the last one included when it ends with nothing at all.
    assert.deepStrictEqual(
      writeEnv(
        '# Canvas credentials\r\nCANVAS_API_URL=https://x.test\nCANVAS_API_TOKEN=abc123\r\n\r\nCANVAS_COURSE_ID=45083',
      ),
      {
        CANVAS_API_URL: 'https://x.test',
        CANVAS_API_TOKEN: 'abc123',
        CANVAS_COURSE_ID: '45083',
      },
    );
  });

  it('takes the quotes off a CRLF line too', () => {
    // The two rules meet on the line a Windows author is most likely to have
    // both of: a quoted URL, ending in CRLF.
    assert.deepStrictEqual(writeEnv('CANVAS_API_URL="https://x.test"\r\n'), {
      CANVAS_API_URL: 'https://x.test',
    });
  });

  it('returns nothing at all when there is no .env to read', () => {
    // The state a fresh clone is in until Init runs; the caller shows its own
    // "no Canvas configuration" warning rather than failing.
    assert.deepStrictEqual(readEnvConfig(root), {});
  });
});

describe('helpers: readEnvConfig takes off surrounding quotes', () => {
  // Quoting a value is ordinary .env practice, and dotenv — which every CLI
  // command loads the same file with — unwraps it. Reading the quotes as part
  // of the value gave the CLI the right host and "Open in Canvas" a URL
  // starting with a quote character.
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-env-quotes-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const value = (line) => {
    fs.writeFileSync(path.join(root, '.env'), `${line}\n`, 'utf8');
    return readEnvConfig(root).KEY;
  };

  it('leaves an unquoted value exactly as it is', () => {
    assert.equal(
      value('KEY=https://school.instructure.com/api/v1'),
      'https://school.instructure.com/api/v1',
    );
  });

  it('takes off a matched pair of double quotes', () => {
    assert.equal(
      value('KEY="https://school.instructure.com/api/v1"'),
      'https://school.instructure.com/api/v1',
    );
  });

  it('takes off a matched pair of single quotes', () => {
    assert.equal(value("KEY='45083'"), '45083');
  });

  it('leaves two different quote characters alone', () => {
    // Neither end closes the other, so nothing here is a wrapper.
    assert.equal(value('KEY="45083\''), '"45083\'');
    assert.equal(value('KEY=\'45083"'), '\'45083"');
  });

  it('leaves a quote at one end only alone', () => {
    assert.equal(value('KEY="45083'), '"45083');
    assert.equal(value('KEY=45083"'), '45083"');
    // One quote and nothing else is a one-character value, not a wrapper.
    assert.equal(value('KEY="'), '"');
  });

  it('leaves a quote inside the value alone', () => {
    assert.equal(value('KEY=pa"ss'), 'pa"ss');
    assert.equal(value("KEY=pa'ss"), "pa'ss");
    // Only the outer pair comes off; the inner one is part of the value.
    assert.equal(value('KEY="say "hi""'), 'say "hi"');
  });

  it('reads an empty quoted value as an empty string', () => {
    fs.writeFileSync(path.join(root, '.env'), 'KEY=""\nOTHER=x\n', 'utf8');
    const env = readEnvConfig(root);
    assert.equal(env.KEY, '');
    assert.equal(env.OTHER, 'x');
    // Quoted or bare, an emptied-out value reads the same way.
    assert.equal(value('KEY='), '');
  });

  it('keeps a = inside a quoted value', () => {
    assert.equal(value('KEY="abc==def"'), 'abc==def');
  });

  it('trims outside the quotes and preserves what is inside them', () => {
    // Quotes are how a .env says the whitespace is part of the value.
    assert.equal(value('KEY =  "  spaced  "  '), '  spaced  ');
    assert.equal(value('KEY =   45083  '), '45083');
  });

  it('reads a quoted file whole, past comments and blank lines', () => {
    fs.writeFileSync(
      path.join(root, '.env'),
      '# Canvas credentials\n\nCANVAS_API_URL="https://school.instructure.com/api/v1"\n\nCANVAS_COURSE_ID=\'45083\'\n# "not a value"\n',
      'utf8',
    );
    assert.deepStrictEqual(readEnvConfig(root), {
      CANVAS_API_URL: 'https://school.instructure.com/api/v1',
      CANVAS_COURSE_ID: '45083',
    });
  });
});

describe('helpers: readEnvConfig reads a hand-edited .env', () => {
  // docs/new-academic-year.md tells the author to open .env and change the
  // course id by hand, so the shapes a person writes are the shapes that have
  // to work. Each of these used to drop the line, or keep a comment inside the
  // value, while every CLI command read the same file through dotenv.
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-env-hand-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const value = (line) => {
    fs.writeFileSync(path.join(root, '.env'), `${line}\n`, 'utf8');
    return readEnvConfig(root).K;
  };

  it('drops an inline comment after a bare value', () => {
    assert.equal(value('K=45083 # last year was 44012'), '45083');
    // No space needed before the #, the way dotenv reads it.
    assert.equal(value('K=45083# terse'), '45083');
  });

  it('drops an inline comment after a quoted value', () => {
    // The likelier of the two: quoting a URL is what invites a trailing note.
    assert.equal(value('K="https://x.test" # sandbox'), 'https://x.test');
    assert.equal(value("K='45083' # sandbox"), '45083');
  });

  it('keeps a # that the quotes protect', () => {
    assert.equal(value('K="https://x.test/#anchor"'), 'https://x.test/#anchor');
    // Unquoted, the fragment is a comment — to dotenv as well, so the CLI and
    // the extension are wrong about this one together rather than separately.
    assert.equal(value('K=https://x.test/#anchor'), 'https://x.test/');
  });

  it('reads a line the author left an export on', () => {
    assert.equal(value('export K=45083'), '45083');
    assert.equal(value('export K="https://x.test"'), 'https://x.test');
  });

  it('reads a line the author indented', () => {
    assert.equal(value('  K=45083'), '45083');
    assert.equal(value('\tK=45083'), '45083');
  });

  it('reads an emptied-out value as empty rather than dropping the key', () => {
    // Clearing the value is how an author parks a setting. Dropping the key
    // said "no configuration at all", which is a different thing.
    fs.writeFileSync(path.join(root, '.env'), 'K=\nOTHER=x\n', 'utf8');
    const env = readEnvConfig(root);
    assert.equal(env.K, '');
    assert.equal(env.OTHER, 'x');
    assert.equal(value('K= # nothing yet'), '');
  });

  it('still tells a commented-out key from a live one', () => {
    fs.writeFileSync(path.join(root, '.env'), '  # K=99999\nK=45083\n', 'utf8');
    assert.deepStrictEqual(readEnvConfig(root), { K: '45083' });
  });

  it('reads a whole hand-edited file', () => {
    fs.writeFileSync(
      path.join(root, '.env'),
      '# Canvas credentials\nCANVAS_API_URL="https://x.test"  # sandbox\nexport CANVAS_API_TOKEN=abc  \n  CANVAS_COURSE_ID=45083\n# CANVAS_COURSE_ID=99999\n',
      'utf8',
    );
    assert.deepStrictEqual(readEnvConfig(root), {
      CANVAS_API_URL: 'https://x.test',
      CANVAS_API_TOKEN: 'abc',
      CANVAS_COURSE_ID: '45083',
    });
  });
});

describe('helpers: readEnvConfig agrees with dotenv', () => {
  // The CLI loads this same file through dotenv (cli/index.js), so any shape
  // the two read differently is a file the author has configured for one half
  // of the tool and not the other. readEnvConfig cannot call dotenv — the
  // installed extension has no node_modules — so agreement is held by this
  // corpus instead. A dotenv upgrade that moves either list shows up here.
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-env-dotenv-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  const read = (content) => {
    fs.writeFileSync(path.join(root, '.env'), content, 'utf8');
    return readEnvConfig(root);
  };

  const AGREED = [
    ['plain', 'CANVAS_API_URL=https://school.instructure.com/api/v1'],
    ['double quoted', 'CANVAS_API_URL="https://school.instructure.com/api/v1"'],
    ['single quoted', "CANVAS_COURSE_ID='45083'"],
    ['inline comment, bare', 'K=45083 # my course'],
    ['inline comment, quoted', 'K="https://x.test" # prod'],
    ['inline comment, no space', 'K=45083# terse'],
    ['comment only after =', 'K= # nothing yet'],
    ['export', 'export K=value'],
    ['export quoted', 'export K="value"'],
    ['leading whitespace', '   K=value'],
    ['leading tab', '\tK=value'],
    ['empty value', 'K='],
    ['empty quoted value', 'K=""'],
    ['quoted whitespace', 'K="  spaced  "'],
    ['loose spacing', 'K =  45083  '],
    ['comment line', '# comment'],
    ['commented-out key', '# CANVAS_COURSE_ID=99999'],
    ['commented-out key, indented', '  # CANVAS_COURSE_ID=99999'],
    ['blank line', ''],
    ['mismatched quotes', 'K="45083\''],
    ['open quote', 'K="45083'],
    ['close quote', 'K=45083"'],
    ['bare quote', 'K="'],
    ['internal quote', 'K=pa"ss'],
    ['nested quotes', 'K="say "hi""'],
    ['equals in value', 'K=abc==def'],
    ['equals in quoted value', 'K="abc==def"'],
    ['url fragment, quoted', 'K="https://x.test/#anchor"'],
    // A # inside single quotes, with and without a comment after the closing
    // quote: the single-quote branch of the pattern is the only thing that
    // keeps the # out of the comment, and the `\s*` before the comment is the
    // only thing that lets a comment follow a quoted value at all.
    ['single-quoted #', "K='a#b'"],
    ['single-quoted # with a comment after it', "K='a#b' # c"],
    // An escaped quote inside double quotes, which the `\\"` alternative of
    // the double-quote branch is there for. dotenv leaves the backslash in
    // place as well: only \n and \r are expanded.
    ['escaped quote inside double quotes', 'K="a\\" # b"'],
    ['underscore key', '_K=1'],
    ['digit in key', 'K2=1'],
    ['file, LF', 'A=1\nB=2\n'],
    ['file, CRLF', 'A=1\r\nB=2\r\n'],
    // CRLF and an inline comment together, which no other row combines. The
    // pattern's trailing `\s*` swallows a stray \r on a plain line, so this is
    // the shape — and the only shape here — that the CRLF split is still
    // load-bearing for: `#.*` stops at the \r and the line is dropped whole.
    ['file, CRLF with inline comment', 'A=1 # note\r\nB=2\r\n'],
    ['file, mixed', '# creds\r\nA=1\nB=2\r\n\r\nC=3'],
    [
      'file, hand-edited',
      '# Canvas credentials\nCANVAS_API_URL="https://x.test"  # sandbox\nexport CANVAS_API_TOKEN=abc  \n  CANVAS_COURSE_ID=45083\n# CANVAS_COURSE_ID=99999\n',
    ],
  ];

  // Shapes left to dotenv alone. Listed rather than ignored, so a later reader
  // sees the edge was considered and an implementation that closes one of them
  // fails this test on purpose.
  //
  // Almost all of them are here because nothing writes them: this project's
  // keys are the three CANVAS_* names that `npx coursewright init` writes. One is
  // not. Since init began quoting what it writes, a value holding a line break
  // goes out as `K="a\nb"`, which is the `escape inside double quotes` row
  // below, and this reader gives back the backslash and the n rather than the
  // line break. It stays a divergence rather than a defect because of which
  // keys reach this reader: the extension reads CANVAS_API_URL and
  // CANVAS_COURSE_ID, and init refuses a course id that is not a positive
  // integer and a URL that does not survive `normaliseBaseUrl`, so neither can
  // hold a line break by the time it is written. The token, which could, is
  // never read here.
  //
  // Both sides are spelled out. Asserting only that the two differ would pass
  // for any difference at all, including one where the reader has started
  // reading a shape it is documented not to read — `[^#\r]*` widened to
  // `[^#]*` leaves the lone-CR file parsing as {A: '1\rB=2'}, a malformed line
  // read as live configuration, and "they still differ" calls that fine.
  const DIVERGES = [
    {
      name: 'dotted key',
      input: 'K.WITH.DOTS=1',
      ours: {},
      theirs: { 'K.WITH.DOTS': '1' },
    },
    {
      name: 'hyphenated key',
      input: 'K-WITH-DASH=1',
      ours: {},
      theirs: { 'K-WITH-DASH': '1' },
    },
    {
      name: 'colon separator',
      input: 'K: value',
      ours: {},
      theirs: { K: 'value' },
    },
    {
      name: 'backtick quotes',
      input: 'K=`value`',
      ours: { K: '`value`' },
      theirs: { K: 'value' },
    },
    {
      name: 'escape inside double quotes',
      input: 'K="line1\\nline2"',
      ours: { K: 'line1\\nline2' },
      theirs: { K: 'line1\nline2' },
    },
    {
      name: 'value spanning lines',
      input: 'K="line1\nline2"\n',
      ours: { K: '"line1' },
      theirs: { K: 'line1\nline2' },
    },
    {
      // dotenv replaces /\r\n?/mg with \n before it matches anything, so it
      // reads both pairs. Normalising that wide here would turn one malformed
      // line into configuration, so the file goes on reading as nothing.
      name: 'lone CR endings',
      input: 'A=1\rB=2\r',
      ours: {},
      theirs: { A: '1', B: '2' },
    },
    {
      // dotenv matches one global /m pattern whose `\s*=` crosses the newline;
      // this reads a line at a time. Unreachable in a file anyone hand-edits.
      name: 'key and = on separate lines',
      input: 'A\n=v',
      ours: {},
      theirs: { A: 'v' },
    },
  ];

  for (const [name, content] of AGREED) {
    it(`agrees on ${name}`, () => {
      assert.deepStrictEqual(read(content), dotenv.parse(content));
    });
  }

  for (const { name, input, ours, theirs } of DIVERGES) {
    it(`knowingly differs on ${name}`, () => {
      assert.deepStrictEqual(
        read(input),
        ours,
        `readEnvConfig has moved on this shape. If it now reads it the way dotenv does, move the row to AGREED; if it reads it some third way, that is a bug.`,
      );
      assert.deepStrictEqual(
        dotenv.parse(input),
        theirs,
        `dotenv has moved on this shape, which takes a deliberate version bump (package-lock.json pins it and CI runs npm ci). Re-derive the rules from node_modules/dotenv/lib/main.js, then move the row to AGREED if the two now agree.`,
      );
      assert.notDeepStrictEqual(
        ours,
        theirs,
        `this row claims a divergence but spells the same result on both sides — it belongs in AGREED`,
      );
    });
  }
});

describe('helpers: parseConfigTitle', () => {
  // The CLI reads course.config.yml with js-yaml; the extension cannot load
  // it, so it reads the title by hand. Every shape it claims to read has to
  // come out as js-yaml reads it.
  const yaml = require('js-yaml');
  const SHAPES = [
    'title: Programming Fundamentals\n',
    'title: Programming Fundamentals # the course\n',
    'title: "Web: Basics"\n',
    'title: "Say \\"hi\\" \\\\ there" # comment\n',
    "title: 'It''s a course'\n",
    "title: 'Hash # inside'  # outside\n",
    'title:   Spaced out   \n',
    'language: nl\ntitle: Webontwikkeling\ntheme: github\n',
    'title: Webontwikkeling\r\nlanguage: nl\r\n',
    'title: Één cursus 📘\n',
    // As gray-matter's older writer and a long line leave them.
    'title: "\\U0001F4D8 Caf\\u00e9 \\xe9"\n',
    'title: >-\n  Programming\n  Fundamentals\nlanguage: nl\n',
    'title: |-\n  Programming Fundamentals\n',
    'title:\n  Programming Fundamentals\n',
    'title: Programming\n  Fundamentals\n',
    '"title": Programming Fundamentals\n',
    '\uFEFF# yaml-language-server: $schema=x.json\n\ntitle: Mine # ours\n',
  ];

  for (const text of SHAPES) {
    it(`reads ${JSON.stringify(text)} as js-yaml does`, () => {
      assert.equal(parseConfigTitle(text), yaml.load(text).title);
    });
  }

  it('reads a title without the space around it, as the CLI takes it', () => {
    // `loadCourseConfig` trims what it reads, and the site is named by that.
    const { loadCourseConfig } = require('../../lib/config/course-config');
    for (const text of [
      'title: "  Padded  "\n',
      'title: >\n  Folded\n',
      'title: |+\n  Kept\n\n',
    ]) {
      // A folder each: the CLI reads the settings of a folder once.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-title-'));
      try {
        fs.writeFileSync(path.join(dir, 'course.config.yml'), text);
        assert.equal(readSiteTitle(dir), loadCourseConfig(dir).title, text);
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('returns null without a top-level title', () => {
    assert.equal(parseConfigTitle('language: nl\n'), null);
    assert.equal(parseConfigTitle('labels:\n  title: Nested\n'), null);
    assert.equal(parseConfigTitle('# title: Commented\n'), null);
  });

  it('returns null for a shape it does not read, rather than guessing', () => {
    assert.equal(parseConfigTitle('title: "unterminated\n'), null);
    assert.equal(parseConfigTitle('title: [a, b]\n'), null);
    assert.equal(parseConfigTitle('title: &a Anchored\n'), null);
    assert.equal(parseConfigTitle('title: One\ntitle: Two\n'), null);
    assert.equal(parseConfigTitle('title:\n'), null);
    assert.equal(parseConfigTitle('title: ""\n'), null);
  });

  it('returns null for what is a number to one YAML, which the other may not read so', () => {
    // The reader is YAML 1.1, as frontmatter is, and the CLI reads this file
    // as YAML 1.2: `12:30` and `1_000` are numbers to the first alone, `08`,
    // `0o17` and `+.5` to the second alone. Without a title the probe goes by
    // the generator.
    for (const value of [
      '2026',
      '010',
      '08',
      '1_000',
      '12:30',
      '0o17',
      '0x1F',
    ]) {
      assert.equal(parseConfigTitle(`title: ${value}\n`), null, value);
    }
    for (const value of ['08', '+.5', '+.5e3', '0o17', '.inf']) {
      assert.notEqual(yaml.load(`title: ${value}\n`).title, value, value);
      assert.equal(parseConfigTitle(`title: ${value}\n`), null, value);
    }
    // Between quotes and over two lines, the space before the break stays in
    // the one and goes in the other.
    assert.equal(yaml.load('title: "One \n  two"\n').title, 'One two');
    assert.equal(parseConfigTitle('title: "One \n  two"\n'), null);
    assert.equal(parseConfigTitle('title: |\n  One\n  two\n'), null);
    assert.equal(parseConfigTitle('title: 3D Printing\n'), '3D Printing');
    assert.equal(parseConfigTitle('title: 2026 in Review\n'), '2026 in Review');
  });

  it('reads the file from the workspace, null when there is none', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-site-title-'));
    try {
      assert.equal(readSiteTitle(dir), null);
      fs.writeFileSync(path.join(dir, 'course.config.yml'), 'title: Mine\n');
      assert.equal(readSiteTitle(dir), 'Mine');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('helpers: classifyPreviewResponse', () => {
  const page = (title, generator = 'Docusaurus v3.10.2') =>
    `<!DOCTYPE html><html><head><meta charset="utf-8">` +
    `<meta name="generator" content="${generator}">` +
    `<title data-rh="true">${title}</title></head><body></body></html>`;

  it("accepts the dev server's shell for this course", () => {
    // The template `npm start` serves, filled in the way html-webpack-plugin
    // fills it: <%= %> escapes the title.
    const template = fs.readFileSync(
      require.resolve('@docusaurus/core/lib/webpack/templates/dev.html.template.ejs'),
      'utf8',
    );
    const html = template
      .replace(/<%= htmlWebpackPlugin\.options\.title %>/, 'R&amp;D Basics')
      .replace(/<%=[^%]*%>/g, '');
    assert.equal(classifyPreviewResponse(200, html, 'R&D Basics'), 'ours');
  });

  it('accepts a page of the built site, titled "<page> | <site>"', () => {
    assert.equal(
      classifyPreviewResponse(200, page('Welcome | My Course'), 'My Course'),
      'ours',
    );
  });

  it('refuses another course served by Docusaurus', () => {
    assert.equal(
      classifyPreviewResponse(200, page('Other Course'), 'My Course'),
      'foreign',
    );
    assert.equal(
      classifyPreviewResponse(200, page('Not My Course'), 'My Course'),
      'foreign',
    );
  });

  it('refuses a site that is not Docusaurus', () => {
    const html =
      '<html><head><meta name="generator" content="Hugo 0.120">' +
      '<title>My Course</title></head></html>';
    assert.equal(classifyPreviewResponse(200, html, 'My Course'), 'foreign');
  });

  it('refuses an error status, whatever the body says', () => {
    assert.equal(
      classifyPreviewResponse(404, page('My Course'), 'My Course'),
      'foreign',
    );
    assert.equal(
      classifyPreviewResponse(500, page('My Course'), 'My Course'),
      'foreign',
    );
  });

  it('goes on the generator tag alone when the title is unknown', () => {
    assert.equal(classifyPreviewResponse(200, page('Anything'), null), 'ours');
    assert.equal(
      classifyPreviewResponse(200, '<html></html>', null),
      'foreign',
    );
  });
});

describe('helpers: canvasInUse agrees with the CLI', () => {
  // The coursewright.canvasInUse context key and `npx coursewright --help` hide the same
  // commands by one rule, written twice because the extension loads nothing
  // outside its own folder. The CLI asks its environment after dotenv has
  // loaded .env into it, which keeps a value the shell set; this builds that
  // environment the same way and runs both over every combination.
  const cli = require('../../lib/project/canvas-in-use');

  let root;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-in-use-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('reads the same three variables', () => {
    assert.deepEqual(CANVAS_ENV_KEYS, cli.CANVAS_ENV_KEYS);
  });

  it('answers as the CLI does, for every sync file, .env and shell', () => {
    const FILES = [
      null,
      '',
      'CANVAS_COURSE_ID=\n',
      'CANVAS_COURSE_ID=   \n',
      'CANVAS_COURSE_ID=""\n',
      'CANVAS_COURSE_ID=42\n',
      '# CANVAS_API_TOKEN=secret\n',
      'export CANVAS_API_URL="https://school.instructure.com"\n',
      'CANVAS_API_TOKEN=abc # token\nOTHER=1\n',
      'UNRELATED=1\n',
    ];
    const SHELLS = [
      {},
      { CANVAS_COURSE_ID: '' },
      { CANVAS_COURSE_ID: '  ' },
      { CANVAS_COURSE_ID: '7' },
      { CANVAS_API_TOKEN: 'shell' },
      { OTHER: 'x' },
    ];
    let inUse = 0;
    let rows = 0;
    for (const withSyncFile of [false, true]) {
      for (const file of FILES) {
        for (const shell of SHELLS) {
          fs.rmSync(path.join(root, '.env'), { force: true });
          fs.rmSync(path.join(root, '.canvas-sync.json'), { force: true });
          if (file !== null) fs.writeFileSync(path.join(root, '.env'), file);
          if (withSyncFile) {
            fs.writeFileSync(path.join(root, '.canvas-sync.json'), '{}\n');
          }
          const loaded = { ...dotenv.parse(file ?? ''), ...shell };
          const expected = cli.canvasInUse({ projectRoot: root, env: loaded });
          const label = JSON.stringify({ withSyncFile, file, shell });
          assert.equal(canvasInUse(root, shell), expected, label);
          rows += 1;
          if (expected) inUse += 1;
        }
      }
    }
    // Both answers have to occur, or the corpus proves nothing.
    assert.ok(inUse > 0 && inUse < rows, `${inUse} of ${rows} in use`);
  });

  it('is false with no workspace', () => {
    assert.equal(canvasInUse(undefined, {}), false);
  });
});

describe('helpers: isWebUrl agrees with the CLI', () => {
  // Open External Link opens only what `validate`, the site and the push
  // accept as a web address, by one rule written twice: the extension loads
  // nothing outside its own folder.
  const cli = require('../../lib/convert/web-url');
  const { WEB, NOT_WEB, NOT_STRINGS } = require('../helpers/web-url-corpus');

  it('answers as the CLI does, for every value in the corpus', () => {
    for (const value of [...WEB, ...NOT_WEB, ...NOT_STRINGS]) {
      assert.equal(isWebUrl(value), cli.isWebUrl(value), JSON.stringify(value));
    }
  });

  it('is the same function, character for character', () => {
    assert.equal(isWebUrl.toString(), cli.isWebUrl.toString());
  });
});

describe('helpers: stateEnvMismatch agrees with assertStateMatchesEnv', () => {
  // "Open in Canvas" refuses the same mismatch every CLI command refuses, with
  // a copy of the check: the extension ships no dependencies and loads no file
  // outside its own folder. This corpus holds the copy to the original, so a
  // change to either rule shows up here.
  const { assertStateMatchesEnv } = require('../../lib/sync/state');
  const { normaliseBaseUrl } = require('../../lib/project/sync-file');

  const URLS = [
    undefined,
    '',
    'https://school.instructure.com',
    'https://school.instructure.com/',
    'https://school.instructure.com//',
    'https://school.instructure.com/api/v1',
    'https://school.instructure.com/api/v1/',
    'https://school.instructure.com/api/v1//',
    'https://other.instructure.com',
    'https://school.instructure.com/api',
    'http://localhost:3000/api/v1',
  ];

  it('normalises every URL the way normaliseBaseUrl does', () => {
    for (const url of URLS) {
      assert.equal(normaliseCanvasBaseUrl(url), normaliseBaseUrl(url), url);
    }
  });

  const COURSES = [undefined, null, 0, '0', 42, '42', 43, '43'];
  const ENV_COURSES = [undefined, '', '0', '42', '43'];
  const STATE_URLS = [
    undefined,
    'https://school.instructure.com',
    'https://other.instructure.com',
  ];
  const ENV_URLS = [
    undefined,
    'https://school.instructure.com/api/v1',
    'https://other.instructure.com/',
  ];

  it('refuses exactly the pairs the CLI refuses', () => {
    let refused = 0;
    let rows = 0;
    for (const course_id of COURSES) {
      for (const canvas_base_url of STATE_URLS) {
        for (const CANVAS_COURSE_ID of ENV_COURSES) {
          for (const CANVAS_API_URL of ENV_URLS) {
            const state = { course_id, canvas_base_url, modules: {} };
            const env = { CANVAS_COURSE_ID, CANVAS_API_URL };
            const label = JSON.stringify({ state, env });
            let cliRefuses = false;
            try {
              // The CLI adopts what the state does not claim, so it gets a copy.
              assertStateMatchesEnv(structuredClone(state), env);
            } catch (err) {
              cliRefuses = true;
              assert.equal(err.name, 'RefusalError', label);
            }
            const ours = stateEnvMismatch(state, env);
            assert.equal(ours !== null, cliRefuses, label);
            if (ours) refused += 1;
            rows += 1;
          }
        }
      }
    }
    // A corpus that never refuses, or always does, would prove nothing.
    assert.ok(refused > 0 && refused < rows, `${refused} of ${rows}`);
  });

  it('names each difference, course first', () => {
    assert.deepEqual(
      stateEnvMismatch(
        { course_id: 42, canvas_base_url: 'https://school.instructure.com' },
        {
          CANVAS_COURSE_ID: '43',
          CANVAS_API_URL: 'https://other.instructure.com/api/v1',
        },
      ),
      [
        'course 42 (.env names course 43)',
        'https://school.instructure.com (.env names https://other.instructure.com)',
      ],
    );
  });

  it('finds nothing to compare without a sync state', () => {
    assert.equal(stateEnvMismatch(null, { CANVAS_COURSE_ID: '42' }), null);
  });
});

describe('helpers: the delete and merge confirmations', () => {
  // Each modal used to name a bare file name ("Delete 03-loops.md?"), and the
  // merge said only that the source "will be deleted", which read as deleted
  // on Canvas too. They now name titles, places and paths, and say the change
  // is local.
  let root;
  let mod;
  let sub;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-prompts-'));
    mod = path.join(root, 'course', '03-control-flow');
    sub = path.join(mod, '02-loops');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(
      path.join(mod, '_category_.json'),
      JSON.stringify({ label: 'Control Flow' }),
    );
    fs.writeFileSync(
      path.join(sub, '_category_.json'),
      JSON.stringify({ label: 'Loops' }),
    );
    fs.writeFileSync(
      path.join(mod, '01-if.md'),
      '---\ntitle: If Statements\n---\n',
    );
    fs.writeFileSync(
      path.join(sub, '01-for.md'),
      '---\ntitle: For Loops\n---\n',
    );
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('places an item by the labels the tree shows', () => {
    assert.equal(itemPlace(root, path.join(mod, '01-if.md')), 'Control Flow');
    assert.equal(
      itemPlace(root, path.join(sub, '01-for.md')),
      'Control Flow › Loops',
    );
    assert.equal(
      itemPlace(root, sub),
      'Control Flow',
      'a subsection sits in its module',
    );
    assert.equal(itemPlace(root, path.join(root, 'README.md')), null);
  });

  it('names paths the way the CLI prints them', () => {
    assert.equal(
      projectPath(root, path.join(sub, '01-for.md')),
      'course/03-control-flow/02-loops/01-for.md',
    );
    const outside = path.join(os.tmpdir(), 'elsewhere.md');
    assert.equal(projectPath(root, outside), outside);
  });

  it('asks to delete an item by title, and says where it goes from', () => {
    const { message, detail } = deleteItemPrompt(
      root,
      path.join(sub, '01-for.md'),
    );
    assert.equal(message, 'Delete "For Loops"?');
    assert.match(
      detail,
      /^Removes course\/03-control-flow\/02-loops\/01-for\.md from Control Flow › Loops;/,
    );
    assert.ok(detail.endsWith(LOCAL_CHANGE_NOTE));
  });

  it('says a subsection takes its items with it', () => {
    const { message, detail } = deleteItemPrompt(root, sub);
    assert.equal(message, 'Delete the subsection "Loops" and all its items?');
    assert.match(
      detail,
      /the subsection folder course\/03-control-flow\/02-loops\/ and every item in it from Control Flow;/,
    );
  });

  it('asks to delete a module by its label, naming the folder', () => {
    const { message, detail } = deleteModulePrompt(root, '03-control-flow');
    assert.equal(
      message,
      'Delete the module "Control Flow" and all its contents?',
    );
    assert.match(detail, /course\/03-control-flow\//);
    assert.ok(detail.endsWith(LOCAL_CHANGE_NOTE));
  });

  it('says which item a merge keeps and which file it removes', () => {
    const { message, detail } = mergePrompt(
      root,
      path.join(sub, '01-for.md'),
      path.join(mod, '01-if.md'),
    );
    assert.equal(message, 'Merge "For Loops" into "If Statements"?');
    assert.match(
      detail,
      /^Keeps "If Statements" \(course\/03-control-flow\/01-if\.md, in Control Flow\)/,
    );
    assert.match(
      detail,
      /Removes "For Loops" \(course\/03-control-flow\/02-loops\/01-for\.md, in Control Flow › Loops\)\./,
    );
    assert.ok(detail.endsWith(LOCAL_CHANGE_NOTE));
  });

  it('lists an item in the palette pick by title, with its file name', () => {
    assert.deepEqual(
      itemPickEntry(mod, { name: '01-if.md', isDirectory: false }),
      {
        label: 'If Statements',
        description: '01-if.md',
        entry: { name: '01-if.md', isDirectory: false },
      },
    );
    assert.deepEqual(
      itemPickEntry(mod, { name: '02-loops', isDirectory: true }),
      {
        label: 'Loops',
        description: '02-loops · subsection',
        entry: { name: '02-loops', isDirectory: true },
      },
    );
    fs.writeFileSync(path.join(mod, '03-notes.pdf'), '');
    assert.equal(
      itemPickEntry(mod, { name: '03-notes.pdf', isDirectory: false }).label,
      'Notes',
    );
  });

  it('leaves Canvas out of all three for a course that does not use it', () => {
    const quiet = { canvas: false };
    const prompts = [
      deleteItemPrompt(root, path.join(sub, '01-for.md'), quiet),
      deleteModulePrompt(root, '03-control-flow', quiet),
      mergePrompt(
        root,
        path.join(sub, '01-for.md'),
        path.join(mod, '01-if.md'),
        quiet,
      ),
    ];
    for (const { detail } of prompts) {
      assert.ok(!detail.includes(LOCAL_CHANGE_NOTE), detail);
      assert.doesNotMatch(detail, /Canvas/);
      assert.match(detail, /\.$/);
    }
    assert.equal(
      prompts[1].detail,
      'Removes the folder course/03-control-flow/ and every item in it; the modules after it renumber.',
    );
  });

  it('tells the author Canvas is untouched until a push, and a prune', () => {
    assert.match(LOCAL_CHANGE_NOTE, /course\/ only/);
    assert.match(LOCAL_CHANGE_NOTE, /next push/);
    assert.match(LOCAL_CHANGE_NOTE, /without a prune flag deletes nothing/);
  });
});

describe('helpers: batchStopMessage', () => {
  it('names the stop, its reason and every row not tried', () => {
    assert.equal(
      batchStopMessage({
        moved: 2,
        total: 4,
        stoppedAt: 'Loops',
        reason: 'Error: no such module.',
        notMoved: ['Arrays'],
      }),
      'Moved 2 of 4; stopped at "Loops": Error: no such module. Not moved: "Arrays".',
    );
  });

  it('leaves out the list when the last row is the one that failed', () => {
    assert.equal(
      batchStopMessage({
        moved: 0,
        total: 1,
        stoppedAt: 'Loops',
        reason: 'locked',
        notMoved: [],
      }),
      'Moved 0 of 1; stopped at "Loops": locked.',
    );
  });

  it('counts what it does not list', () => {
    assert.match(
      batchStopMessage({
        moved: 1,
        total: 10,
        stoppedAt: 'B',
        reason: 'x',
        notMoved: ['C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'],
      }),
      / Not moved: "C", "D", "E", 5 more\.$/,
    );
  });

  it('says something when the run gave no reason', () => {
    assert.match(
      batchStopMessage({
        moved: 0,
        total: 2,
        stoppedAt: 'A',
        reason: null,
        notMoved: ['B'],
      }),
      /stopped at "A": the command failed\./,
    );
  });
});

describe('helpers: splitCliResult and resultTarget', () => {
  const { RESULT_PREFIX } = require('../../cli/result');

  it('reads the line cli/result.js writes, and takes it out of the text', () => {
    const line = `${RESULT_PREFIX}{"created":["course/01-a/02-b.md"]}`;
    assert.deepEqual(splitCliResult(`[new-item] Created 02-b.md\n${line}\n`), {
      text: '[new-item] Created 02-b.md\n',
      result: { created: ['course/01-a/02-b.md'] },
    });
  });

  it('reads renames and moves, and keeps only the fields it knows', () => {
    const { result } = splitCliResult(
      'CW_RESULT {"renamed":{"from":"course/a.md","to":"course/b.md"},"extra":1}',
    );
    assert.deepEqual(result, {
      renamed: { from: 'course/a.md', to: 'course/b.md' },
    });
    assert.deepEqual(
      splitCliResult('CW_RESULT {"moved":{"from":"a","to":"b"}}').result,
      { moved: { from: 'a', to: 'b' } },
    );
  });

  it('reads nothing into output without a well-formed result', () => {
    for (const stdout of [
      '',
      'plain output\n',
      'CW_RESULT not json',
      'CW_RESULT []',
      'CW_RESULT {"created":[1]}',
      'CW_RESULT {"moved":{"from":"a"}}',
      'CW_RESULT {}',
      'CW_RESULTS {"created":["course/a.md"]}',
    ]) {
      assert.equal(splitCliResult(stdout).result, null, stdout);
    }
    // A malformed line is still not the author's to read.
    assert.equal(splitCliResult('CW_RESULT oops\nok').text, 'ok');
  });

  it('hands back a stdout that is not a string untouched', () => {
    const odd = { trimEnd() {} };
    assert.equal(splitCliResult(odd).text, odd);
    assert.equal(splitCliResult(odd).result, null);
  });

  it('points at the created path, or where a rename or move ended', () => {
    const root = path.join(os.tmpdir(), 'cw-root');
    assert.equal(
      resultTarget(root, { created: ['course/01-a/02-b.md', 'course/x.md'] }),
      path.join(root, 'course', '01-a', '02-b.md'),
    );
    assert.equal(
      resultTarget(root, {
        renamed: { from: 'course/a.md', to: 'course/b.md' },
      }),
      path.join(root, 'course', 'b.md'),
    );
    assert.equal(
      resultTarget(root, { moved: { from: 'course/a.md', to: 'course/c.md' } }),
      path.join(root, 'course', 'c.md'),
    );
  });

  it('refuses a path that leaves the workspace', () => {
    const root = path.join(os.tmpdir(), 'cw-root');
    for (const rel of ['../elsewhere.md', '/etc/passwd', 'C:\\x.md', '']) {
      assert.equal(resultTarget(root, { created: [rel] }), null, rel);
    }
    assert.equal(resultTarget(root, null), null);
  });
});

describe('helpers: courseWorkspaceRoot', () => {
  it('takes the first folder that carries the CLI', () => {
    const hasCli = (root) => root === '/b' || root === '/c';
    assert.equal(courseWorkspaceRoot(['/a', '/b', '/c'], hasCli), '/b');
  });

  it('falls back to the first folder when none carries it', () => {
    assert.equal(
      courseWorkspaceRoot(['/a', '/b'], () => false),
      '/a',
    );
  });

  it('answers undefined with no folder open', () => {
    assert.equal(
      courseWorkspaceRoot([], () => true),
      undefined,
    );
    assert.equal(courseWorkspaceRoot(undefined), undefined);
  });

  it('takes a folder holding course.config.yml before one with a CLI', () => {
    // The project marker is the project format's rule, so a thin project that
    // has not run `npm install` yet is still the one picked, and the runner
    // can tell its author to install rather than to open another folder.
    const hasCli = (root) => root === '/legacy';
    const isProject = (root) => root === '/thin';
    assert.equal(
      courseWorkspaceRoot(['/notes', '/legacy', '/thin'], hasCli, isProject),
      '/thin',
    );
    assert.equal(
      courseWorkspaceRoot(['/notes', '/legacy'], hasCli, isProject),
      '/legacy',
      'a 1.x course without its course.config.yml is still found by its CLI',
    );
  });

  it('looks for course.config.yml on disk by default', () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ws-plain-'));
    const thin = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ws-thin-'));
    try {
      fs.writeFileSync(path.join(thin, 'course.config.yml'), 'title: T\n');
      assert.equal(isCourseProject(thin), true);
      assert.equal(isCourseProject(plain), false);
      assert.equal(isCourseProject(undefined), false);
      assert.equal(courseWorkspaceRoot([plain, thin]), thin);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
      fs.rmSync(thin, { recursive: true, force: true });
    }
  });

  it('looks for cli/index.js on disk by default', () => {
    const plain = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ws-plain-'));
    const course = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-ws-course-'));
    try {
      fs.mkdirSync(path.join(course, 'cli'));
      fs.writeFileSync(path.join(course, 'cli', 'index.js'), '');
      assert.equal(courseWorkspaceRoot([plain, course]), course);
    } finally {
      fs.rmSync(plain, { recursive: true, force: true });
      fs.rmSync(course, { recursive: true, force: true });
    }
  });
});

describe('helpers: itemDisplayName, the rename default', () => {
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-display-name-'));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("offers a markdown item's frontmatter title, not its file name", () => {
    const file = path.join(dir, '03-loops.md');
    fs.writeFileSync(file, '---\ntitle: "📘 For Loops"\n---\n\nBody.\n');
    assert.equal(itemDisplayName(file), '📘 For Loops');
  });

  it('falls back to the display title of the name, extension off', () => {
    const file = path.join(dir, '03-for-loops.md');
    fs.writeFileSync(file, 'No frontmatter.\n');
    assert.equal(itemDisplayName(file), 'For loops');
    const binary = path.join(dir, '04-cheat-sheet.pdf');
    fs.writeFileSync(binary, 'x');
    assert.equal(itemDisplayName(binary), 'Cheat sheet');
  });

  it("offers a subsection's _category_.json label", () => {
    const sub = path.join(dir, '02-exercises');
    fs.mkdirSync(sub);
    assert.equal(itemDisplayName(sub), 'Exercises');
    fs.writeFileSync(
      path.join(sub, '_category_.json'),
      JSON.stringify({ label: 'Practice Set' }),
    );
    assert.equal(itemDisplayName(sub), 'Practice Set');
  });

  it('agrees with the tree row for every file shape', () => {
    // CourseTreeProvider labels a file row with fileItemTitle too.
    assert.equal(fileItemTitle('01-a-b.md', null), 'A b');
    assert.equal(fileItemTitle('01-a-b.md', 'Title'), 'Title');
    assert.equal(fileItemTitle('02-slides.pptx', null), 'Slides');
  });
});

describe('helpers: renameRequested', () => {
  it('ignores a cancelled, empty or unchanged answer', () => {
    assert.equal(renameRequested(undefined, 'Loops'), false);
    assert.equal(renameRequested('   ', 'Loops'), false);
    assert.equal(renameRequested('Loops', 'Loops'), false);
    assert.equal(renameRequested('  Loops ', 'Loops'), false);
  });

  it('takes a changed name', () => {
    assert.equal(renameRequested('For Loops', 'Loops'), true);
    assert.equal(renameRequested('loops', 'Loops'), true);
  });
});

describe('helpers: isCourseItemLocation', () => {
  it('takes an item at module root or one subsection down', () => {
    assert.equal(
      isCourseItemLocation({ moduleFolder: '01-a', segments: ['01-p.md'] }),
      true,
    );
    assert.equal(
      isCourseItemLocation({
        moduleFolder: '01-a',
        segments: ['02-sub', '01-p.md'],
      }),
      true,
    );
  });

  it('refuses an asset, an internal entry, a deeper file and no location', () => {
    assert.equal(isCourseItemLocation(null), false);
    assert.equal(
      isCourseItemLocation({
        moduleFolder: '01-a',
        segments: ['_files', 'pack.md'],
      }),
      false,
    );
    assert.equal(
      isCourseItemLocation({ moduleFolder: '01-a', segments: ['_draft.md'] }),
      false,
    );
    assert.equal(
      isCourseItemLocation({
        moduleFolder: '01-a',
        segments: ['02-sub', '03-deep', '01-p.md'],
      }),
      false,
    );
  });
});

describe('helpers: previewPort', () => {
  it('falls back to 3000 when nothing is configured', () => {
    assert.deepEqual(previewPort(undefined), {
      port: DEFAULT_PREVIEW_PORT,
      rejected: null,
    });
    assert.deepEqual(previewPort(null), {
      port: DEFAULT_PREVIEW_PORT,
      rejected: null,
    });
    assert.equal(DEFAULT_PREVIEW_PORT, 3000);
  });

  it('takes a configured port', () => {
    assert.deepEqual(previewPort(3001), { port: 3001, rejected: null });
    assert.deepEqual(previewPort(1), { port: 1, rejected: null });
    assert.deepEqual(previewPort(65535), { port: 65535, rejected: null });
  });

  it('takes the digits-only string a settings file invites', () => {
    // The manifest says integer; settings.json is a text file and VS Code
    // hands over what it finds there regardless.
    assert.deepEqual(previewPort('3001'), { port: 3001, rejected: null });
    assert.deepEqual(previewPort(' 3001 '), { port: 3001, rejected: null });
  });

  it('hands back what it refused, so the author can be told', () => {
    // Falling back silently is how someone ends up watching a preview on 3000
    // while their setting says 3001.
    for (const bad of [
      0,
      -1,
      70000,
      3000.5,
      '',
      'abc',
      '3001x',
      true,
      {},
      NaN,
      Infinity,
    ]) {
      const resolved = previewPort(bad);
      assert.equal(
        resolved.port,
        DEFAULT_PREVIEW_PORT,
        `${JSON.stringify(bad)} should fall back`,
      );
      assert.notEqual(
        resolved.rejected,
        null,
        `${JSON.stringify(bad)} should be reported, not swallowed`,
      );
    }
  });

  it('refuses a leading zero rather than reading it as a smaller port', () => {
    // `"007"` in a settings file is a typo. Read as 7 it would put the preview
    // on a privileged port, silently, and the author would be looking for it
    // on 7 without knowing.
    assert.equal(previewPort('007').port, DEFAULT_PREVIEW_PORT);
    assert.equal(previewPort('007').rejected, '007');
    assert.equal(previewPort('0700').rejected, '0700');
    assert.deepEqual(previewPort('700'), { port: 700, rejected: null });
  });

  it('refuses 0, which means something else entirely to a server', () => {
    // Port 0 asks the OS for any free port. Whatever it picks, the poller has
    // no way to learn it.
    assert.equal(previewPort(0).port, DEFAULT_PREVIEW_PORT);
    assert.equal(previewPort(0).rejected, 0);
  });
});

describe('helpers: previewTerminalEntry', () => {
  const NAME = 'Coursewright: Preview';
  const terminal = (name) => ({ name });

  it('answers null when there is nothing open under that name', () => {
    // The caller opens one, and stamps it with the shell it opened in.
    assert.equal(previewTerminalEntry([], NAME, null), null);
    assert.equal(previewTerminalEntry([terminal('bash')], NAME, null), null);
  });

  it('keeps the stamp of the terminal it stamped', () => {
    const ours = terminal(NAME);
    const known = { terminal: ours, flavour: 'posix' };
    assert.equal(previewTerminalEntry([ours], NAME, known), known);
  });

  it('answers null for a terminal of that name it did not open', () => {
    // Left from before a window reload, or somebody else's: its shell is not
    // recorded, so a line with a value to quote is not for it, and the caller
    // opens one.
    const ours = terminal(NAME);
    const theirs = terminal(NAME);
    const known = { terminal: ours, flavour: 'posix' };
    assert.equal(previewTerminalEntry([theirs], NAME, known), null);
    assert.equal(previewTerminalEntry([theirs], NAME, null), null);
  });

  it('takes such a terminal for a line that needs no quoting, without a stamp', () => {
    // The preview's line, whose one value is a port number: the terminal from
    // before the reload is used again, and no second one opens under the name.
    const first = terminal(NAME);
    const closed = { terminal: terminal(NAME), flavour: 'cmd' };
    for (const known of [null, closed]) {
      assert.deepEqual(
        previewTerminalEntry(
          [terminal('other'), first, terminal(NAME)],
          NAME,
          known,
          { unquoted: true },
        ),
        { terminal: first, flavour: null },
      );
    }
    // And again the next time, as the one it took then.
    const taken = { terminal: first, flavour: null };
    assert.equal(
      previewTerminalEntry([first], NAME, taken, { unquoted: true }),
      taken,
    );
    assert.equal(previewTerminalEntry([first], NAME, taken), null);
    assert.equal(
      previewTerminalEntry([], NAME, null, { unquoted: true }),
      null,
    );
  });

  it('finds its own behind another of the same name', () => {
    const ours = terminal(NAME);
    const known = { terminal: ours, flavour: 'posix' };
    for (const options of [undefined, { unquoted: true }]) {
      assert.equal(
        previewTerminalEntry([terminal(NAME), ours], NAME, known, options),
        known,
      );
    }
  });

  it('survives a host that hands over no terminals at all', () => {
    assert.equal(previewTerminalEntry(undefined, NAME, null), null);
  });
});

describe('helpers: bareDigits', () => {
  it('answers the digits of a whole number, which no shell reads otherwise', () => {
    assert.equal(bareDigits(3000), '3000');
    assert.equal(bareDigits(1), '1');
    assert.equal(bareDigits('65535'), '65535');
    assert.equal(bareDigits(previewPort(undefined).port), '3000');
    assert.equal(bareDigits(previewPort('3001').port), '3001');
  });

  it('answers null for anything a shell could read as more than a number', () => {
    for (const value of [
      '3000; touch MARK',
      '3000 ',
      ' 3000',
      '$(id)',
      '%OS:W=w%',
      '3000\n',
      '-1',
      '+1',
      '1e3',
      '0x10',
      '１２',
      '',
      3000.5,
      -1,
      1e21,
      NaN,
      Infinity,
      null,
      undefined,
      true,
      [3000],
      { toString: () => '3000' },
    ]) {
      assert.equal(bareDigits(value), null, String(value));
    }
  });
});

describe('helpers: directoryReadError', () => {
  const thrown = (code) =>
    Object.assign(new Error(`${code}: readdir`), { code });

  it('says nothing about a folder that is simply not there', () => {
    // The refresh behind the change draws the truth a moment later, so a
    // notification would be noise about something already fixed.
    assert.equal(directoryReadError('/course/03-week', thrown('ENOENT')), null);
  });

  it('says nothing about a folder that is not a folder any more', () => {
    assert.equal(
      directoryReadError('/course/03-week', thrown('ENOTDIR')),
      null,
    );
  });

  it('reports a folder that is there and cannot be read', () => {
    // The case an empty listing misrepresents: the module still has its items,
    // and the tree is about to draw it empty.
    const message = directoryReadError('/course/03-week', thrown('EACCES'));
    assert.match(message, /\/course\/03-week/, 'it has to name the folder');
    assert.match(message, /EACCES/, 'and why, or there is nothing to act on');
    assert.match(message, /empty/, 'and what the tree did instead');
  });

  it('reports the other read failures too, not only permissions', () => {
    for (const code of ['EPERM', 'EMFILE', 'ENFILE', 'ELOOP', 'EIO']) {
      const message = directoryReadError('/course', thrown(code));
      assert.ok(message, `${code} left the tree empty with nothing said`);
      assert.match(message, new RegExp(code));
    }
  });

  it('falls back to the message, and then to a word, for a code-less error', () => {
    assert.match(
      directoryReadError('/course', new Error('something odd')),
      /something odd/,
    );
    assert.match(directoryReadError('/course', undefined), /unknown error/);
  });
});

describe('helpers: validatePoints', () => {
  const accepts = (value) =>
    assert.equal(
      validatePoints(value),
      null,
      `${JSON.stringify(value)} should be accepted`,
    );
  const refuses = (value) => {
    const message = validatePoints(value);
    assert.equal(
      typeof message,
      'string',
      `${JSON.stringify(value)} should be refused`,
    );
    assert.ok(message.length > 0, 'a refusal has to say something');
    return message;
  };

  it('takes a whole number of points', () => {
    accepts('100');
    accepts('1');
    accepts('007');
    accepts(' 50 ');
  });

  it('takes zero: an assignment worth no points is an ordinary one', () => {
    accepts('0');
  });

  it('takes an empty box as the default the CLI would use', () => {
    // The box is pre-filled with 100 and the CLI's own prompt defaults to 100
    // on an empty answer. Refusing here would be stricter than the tool behind
    // it for no gain.
    accepts('');
    accepts('   ');
    accepts(undefined);
  });

  it('takes a fraction, because Canvas and the CLI both do', () => {
    // `points_possible: 2.5` is an ordinary Canvas assignment, and
    // `lib/sync/canvas-write.js` sends whatever the frontmatter holds. The box
    // used to refuse this and point at the frontmatter as the way to get one
    // in, which was a detour around a flag that can carry it.
    accepts('2.5');
    accepts('0.5');
    accepts('33.333');
  });

  it('refuses a decimal point with nothing on one side of it', () => {
    // A `.5` is as easily a stray keystroke as it is a half, and a `2.` is a
    // `2.5` that lost its tail. `0.5` is right there for anyone who means one.
    refuses('.5');
    refuses('5.');
    refuses('1.2.3');
  });

  it('refuses what is not a number at all', () => {
    refuses('abc');
    refuses('100 points');
    refuses('1,5');
  });

  it('refuses a notation nobody writes a number of points in', () => {
    // Each of these is a number to `Number` and not to a person filling in a
    // points box, so reading one would be a guess about what was meant.
    refuses('1e5');
    refuses('0e2');
    refuses('0x10');
    refuses('1_000');
    refuses('5 5');
  });

  it('refuses a negative, which is not a number of points at all', () => {
    refuses('-5');
    refuses('-0');
    refuses('-2.5');
    refuses('+5');
  });

  it('refuses more digits than a number keeps', () => {
    accepts(String(Number.MAX_SAFE_INTEGER));
    refuses(String(Number.MAX_SAFE_INTEGER) + '0');
    refuses('9'.repeat(30));
    // The same defect past the decimal point: what would be written out is
    // `2.5`, and `2.5` is not what was typed.
    refuses('2.5000000000000001');
  });

  it('answers the shared table of cases the CLI is held to as well', () => {
    // The cross-check, and the reason `test/helpers/points-cases.js` exists.
    // This function is a copy of `readPoints` in `cli/new-item.js`, kept by
    // hand because the packaged extension has no `node_modules` and no `cli/`
    // to require the original out of, and a copy is only worth having while it
    // still says the same thing.
    //
    // Both are held to the same table of concrete values, each in its own
    // test, so changing one implementation on its own fails the other's test.
    // What used to stand here modelled the CLI as a hardcoded `parseInt(...)`
    // expression rather than running it, and went on passing after the CLI
    // stopped using `parseInt`: it agreed with a function nobody runs.
    for (const [typed, points] of POINTS_CASES) {
      assert.equal(
        validatePoints(typed) === null,
        points !== null,
        `${JSON.stringify(typed)} is worth ${points} to the CLI, and this box ` +
          `says ${JSON.stringify(validatePoints(typed))}`,
      );
    }
  });

  /**
   * Every spelling worth trying, built out of the pieces a points answer is
   * made of rather than listed one by one.
   *
   * A list only covers the cases somebody thought of, and what is being guarded
   * here is a rule written out twice by hand: the divergence that matters is
   * the one nobody thought of, which is precisely what a list cannot hold.
   *
   * Built as several small sweeps rather than one big product, because a
   * product multiplies the boring dimensions together. Padding used to be a
   * factor of the main sweep and made it six times the size while adding
   * nothing to the 58 distinct values that come out accepted. It is its own
   * sweep now, over far more kinds of space than six, and the whole corpus is
   * smaller than it was. What is worth counting is the classes covered, not the
   * cases.
   */
  function generatedCorpus() {
    const values = new Set();
    const add = (value) => values.add(value);

    // How a number is spelled: sign, digits, decimal tail, trailing notation.
    const signs = ['', '-', '+'];
    const wholes = [
      '',
      '0',
      '00',
      '5',
      '05',
      '007',
      '12',
      '100',
      // Around the precision boundary, where the digits stop being kept, and
      // around the magnitude where `String` gives up and writes `1e+21`.
      '9007199254740991',
      '9007199254740992',
      '9007199254740993',
      '1' + '0'.repeat(20),
      '1' + '0'.repeat(21),
      '9'.repeat(30),
    ];
    const fractions = [
      '',
      '.',
      '.0',
      '.5',
      '.50',
      '.05',
      '.123456789',
      // The last magnitude a number spells out, and the first it does not.
      '.000001',
      '.0000001',
      '.5000000000000001',
    ];
    const tails = ['', 'e2', 'E2', 'e-2', '_0', 'x10', 'abc', ','];
    for (const sign of signs) {
      for (const whole of wholes) {
        for (const fraction of fractions) {
          for (const tail of tails) {
            add(`${sign}${whole}${fraction}${tail}`);
          }
        }
      }
    }

    // What might or might not count as space around a value. `trim` strips
    // Unicode whitespace and the byte-order mark and leaves NUL and the bidi
    // marks where they are, and both readers have to draw that line in the
    // same place, whichever way it falls.
    const spaces = [
      ' ',
      '\t',
      '\n',
      '\r',
      '\f',
      '\v',
      '\u00a0', // no-break space
      '\u2002', // en space
      '\u3000', // ideographic space
      '\u2028', // line separator
      '\ufeff', // byte-order mark
      '\u0000', // NUL, which is not space at all
      '\u200e', // left-to-right mark
      '\u202a', // left-to-right embedding
      '\u2066', // left-to-right isolate
    ];
    for (const space of spaces) {
      for (const base of ['5', '2.5', '0']) {
        add(`${space}${base}`);
        add(`${base}${space}`);
        add(`${space}${base}${space}`);
      }
      add(`5${space}5`);
      add(space);
    }

    // Digits that are digits to a reader and not to `\d` or to `Number`. Both
    // readers refuse them today; what matters is that they go on refusing them
    // together.
    const foreignDigits = [
      '٥', // Arabic-Indic five
      '۵', // Extended Arabic-Indic five
      '५', // Devanagari five
      '５', // Fullwidth five
      '௧', // Tamil one
      '½', // one half
      '⁵', // superscript five
      '₅', // subscript five
      'Ⅴ', // Roman numeral five
      '๕', // Thai five
    ];
    for (const digit of foreignDigits) {
      add(digit);
      add(`${digit}0`);
      add(`5${digit}`);
      add(`5.${digit}`);
      add(`${digit}.5`);
    }

    // Every one- and two-character string over the punctuation a number is
    // written with, which is where the short nonsense lives: `.-`, `+.`, `e5`,
    // `5,`, `..` and the rest, without anyone having to think of them.
    const alphabet = ['0', '5', '.', '-', '+', 'e', 'x', '_', ',', ' ', '\t'];
    for (const first of alphabet) {
      add(first);
      for (const second of alphabet) add(`${first}${second}`);
    }

    // Notations of their own, and digits with something in the middle.
    const odd = [
      '0x10',
      '0b101',
      '0o17',
      'Infinity',
      '-Infinity',
      'NaN',
      '1,5',
      '1 000',
      '5 5',
      '1_000',
      '1.2.3',
      '1..2',
      '',
      '   ',
    ];
    for (const value of odd) add(value);

    // What is not a string at all. Both readers start with `String(value ?? '')`
    // and take whatever comes out, and neither of the CLI's two paths promises
    // a string: `--points` arrives from commander and the prompt from readline
    // today, but `readPoints` is also called on the flag before the prompt
    // sees it. An array stringifies to its contents, an object to
    // `[object Object]`, a bigint to its digits, and each has to land the same
    // way on both sides.
    const notStrings = [
      undefined,
      null,
      0,
      -0,
      25,
      2.5,
      -5,
      NaN,
      Infinity,
      10n,
      [],
      [5],
      [5, 6],
      { toString: () => '7' },
      {},
      true,
      false,
    ];
    for (const value of notStrings) values.add(value);

    return [...values];
  }

  it('decides every generated spelling exactly as the CLI reader does', () => {
    // The differential, and the guard this pair of functions actually needs.
    // `validatePoints` is a copy of `readPoints` in `cli/new-item.js`, written
    // out by hand because the packaged extension has no `node_modules` and no
    // `cli/` to require the original out of (AGENTS.md). What fits a
    // duplication is a check that says the two agree, over a space wide enough
    // that a divergence has nowhere to hide. The table above states the rule
    // readably; this catches what a table cannot hold.
    //
    // The two answer in different shapes — a number or null against null or a
    // complaint — so what is held against each other is the decision: whether
    // each takes the value, and, where both do, that the number the CLI reads
    // is the language's own reading of those digits, at or above zero and
    // finite. That last part is what fails if either reader ever starts
    // rounding or truncating the value it was handed.
    // A failure has to name the value it failed on, and half this corpus is
    // invisible or is not a string. `JSON.stringify` escapes a string's spaces
    // legibly, throws outright on a bigint, and answers `undefined` for several
    // of the rest, so anything but a string is described rather than quoted.
    const show = (value) => {
      if (typeof value === 'string') return JSON.stringify(value);
      if (value === null || value === undefined) return String(value);
      return `${typeof value} ${String(value)}`;
    };

    const corpus = generatedCorpus();
    let accepted = 0;

    for (const value of corpus) {
      // The same coercion both readers open with, so that `undefined` and an
      // empty array are held against the rule the way the readers see them
      // rather than as the words "undefined" and "".
      const typed = String(value ?? '').trim();
      const points = readPoints(value);
      const complaint = validatePoints(value);
      const where =
        `${show(value)}: the CLI reads ${show(points)} ` +
        `and the box says ${show(complaint)}`;

      if (typed === '') {
        // The one divergence there is, and the two still end at the same
        // number: an empty box is the 100 it was pre-filled with, and an empty
        // answer at the CLI is no answer, which its caller turns into 100.
        assert.equal(complaint, null, where);
        assert.equal(points, null, where);
        continue;
      }

      assert.equal(complaint === null, points !== null, where);
      if (points === null) continue;
      accepted++;
      assert.equal(points, Number(typed), where);
      assert.ok(points >= 0 && Number.isFinite(points), where);
    }

    assert.ok(corpus.length > 1000, 'a sweep this narrow is not a sweep');
    assert.ok(accepted > 0, 'a sweep that accepts nothing proves nothing');
  });

  it('takes the empty answers the CLI turns into the same default', () => {
    // The one row where the two differ in shape and agree on the outcome: the
    // CLI reads these as no answer and falls back to 100 out loud, and the box
    // lets them through as the 100 it was pre-filled with.
    for (const typed of EMPTY_POINTS) accepts(typed);
  });
});

describe('helpers: newItemTypes', () => {
  const typesOf = (options) => newItemTypes(options).map((row) => row.type);

  it('offers all six at module root', () => {
    assert.deepEqual(typesOf(), [
      'page',
      'assignment',
      'discussion',
      'url',
      'subsection',
      'file',
    ]);
    assert.deepEqual(typesOf({ inSubsection: false }), typesOf());
  });

  it('drops the subsection inside a subsection, and nothing else', () => {
    // The CLI exits 1 on `--type subsection --subsection X`, so offering the
    // row there was a question with a wrong answer in it.
    assert.deepEqual(typesOf({ inSubsection: true }), [
      'page',
      'assignment',
      'discussion',
      'url',
      'file',
    ]);
  });

  it('keeps the order the same in both places', () => {
    const root = typesOf().filter((type) => type !== 'subsection');
    assert.deepEqual(typesOf({ inSubsection: true }), root);
  });

  it('marks the subsection row as the one with a place rule', () => {
    const row = newItemTypes().find((item) => item.type === 'subsection');
    assert.equal(row.label, 'Subsection');
    assert.match(
      row.description,
      /module root/i,
      'its absence lower down has to read as a rule, not as a gap',
    );
    for (const item of newItemTypes({ inSubsection: true })) {
      assert.equal(
        item.description,
        undefined,
        `${item.type} carries a note that only the subsection row needs`,
      );
    }
  });

  it('spells every type the way the CLI does', () => {
    // These go straight to `--type`, and the CLI matches them against a list
    // of its own. A rename on either side is a command that exits 1.
    const source = fs.readFileSync(
      path.join(__dirname, '../../cli/new-item.js'),
      'utf8',
    );
    const declared = source.match(/const VALID_TYPES = \[([^\]]+)\]/);
    assert.ok(declared, 'cli/new-item.js should declare VALID_TYPES');
    const validTypes = [...declared[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    assert.deepEqual([...typesOf()].sort(), [...validTypes].sort());
  });
});

describe('helpers: curatedTocPath', () => {
  it('names the file export-toc writes, under the workspace root', () => {
    assert.equal(
      curatedTocPath(path.join('/tmp', 'course-project')),
      path.join('/tmp', 'course-project', 'exports', 'toc.md'),
    );
  });

  it('builds the path with the separator of the platform it runs on', () => {
    // The value goes to fs.existsSync and to openTextDocument, both of which
    // want a native path: a hardcoded 'exports/toc.md' would be a Windows bug
    // waiting for a Windows author.
    const built = curatedTocPath(path.join('C:', 'work'));
    assert.ok(
      built.endsWith(path.join('exports', 'toc.md')),
      `curatedTocPath produced ${built}`,
    );
  });

  it('answers null without a workspace, rather than throwing', () => {
    // activate() runs with no folder open, and path.join(undefined, …) throws
    // where a null lets the caller skip the whole restore.
    assert.equal(curatedTocPath(undefined), null);
    assert.equal(curatedTocPath(null), null);
    assert.equal(curatedTocPath(''), null);
  });
});

describe('helpers: terminalNumber', () => {
  const BASE = 'Coursewright';

  it('numbers the bare base name 1 and "<base> N" its N', () => {
    assert.equal(terminalNumber(BASE, BASE), 1);
    assert.equal(terminalNumber(`${BASE} 2`, BASE), 2);
    assert.equal(terminalNumber(`${BASE} 10`, BASE), 10);
  });

  it('rejects "<base> 1", a name the pool never issues', () => {
    assert.equal(terminalNumber(`${BASE} 1`, BASE), null);
  });

  it('rejects foreign names: the preview terminal, a user shell, prose', () => {
    assert.equal(terminalNumber(`${BASE}: Preview`, BASE), null);
    assert.equal(terminalNumber('zsh', BASE), null);
    assert.equal(terminalNumber(`${BASE} two`, BASE), null);
    assert.equal(terminalNumber(`${BASE} 2 extra`, BASE), null);
  });
});

describe('helpers: pickTerminal', () => {
  // The pool is most recently used last; index is into that ordering.
  const t = (name, busy) => ({ name, busy });

  it('creates the bare-named terminal for an empty pool', () => {
    assert.deepStrictEqual(pickTerminal([], 'CM'), {
      action: 'create',
      name: 'CM',
    });
  });

  it('reuses the lowest-numbered idle terminal, not the most recent one', () => {
    const pool = [t('CM 2', false), t('CM', false)];
    assert.deepStrictEqual(pickTerminal(pool, 'CM'), {
      action: 'reuse',
      index: 1,
    });
  });

  it('creates "<base> 2" instead of typing into the busy bare terminal', () => {
    assert.deepStrictEqual(pickTerminal([t('CM', true)], 'CM'), {
      action: 'create',
      name: 'CM 2',
    });
  });

  it('fills the lowest number a closed terminal freed', () => {
    const pool = [t('CM', true), t('CM 3', true)];
    assert.deepStrictEqual(pickTerminal(pool, 'CM'), {
      action: 'create',
      name: 'CM 2',
    });
  });

  it('recreates the bare name when only numbered terminals remain', () => {
    const pool = [t('CM 2', true), t('CM 3', true)];
    assert.deepStrictEqual(pickTerminal(pool, 'CM'), {
      action: 'create',
      name: 'CM',
    });
  });

  it('reuses the most recently used terminal at the cap, busy and all', () => {
    const pool = [
      t('CM', true),
      t('CM 2', true),
      t('CM 4', true),
      t('CM 5', true),
      t('CM 3', true),
    ];
    assert.deepStrictEqual(pickTerminal(pool, 'CM'), {
      action: 'reuse',
      index: 4,
    });
  });

  it('still prefers an idle terminal at the cap', () => {
    const pool = [
      t('CM', true),
      t('CM 2', false),
      t('CM 3', true),
      t('CM 4', true),
      t('CM 5', true),
    ];
    assert.deepStrictEqual(pickTerminal(pool, 'CM'), {
      action: 'reuse',
      index: 1,
    });
  });

  it('honours a caller-supplied cap', () => {
    const pool = [t('CM', true), t('CM 2', true)];
    assert.deepStrictEqual(pickTerminal(pool, 'CM', { cap: 2 }), {
      action: 'reuse',
      index: 1,
    });
  });

  // A terminal without a recorded shell, for a line that needs to know it.
  const adopted = (name, busy) => ({ name, busy, flavour: null });
  const own = (name, busy) => ({ name, busy, flavour: 'cmd' });
  const pickRecorded = (pool) =>
    pickTerminal(pool, 'CM', { recordedOnly: true });

  it('passes over a terminal whose shell is not recorded, when asked to', () => {
    const pool = [adopted('CM', false), own('CM 3', false), own('CM 2', true)];
    assert.deepStrictEqual(pickTerminal(pool, 'CM'), {
      action: 'reuse',
      index: 0,
    });
    assert.deepStrictEqual(pickRecorded(pool), { action: 'reuse', index: 1 });
  });

  it('passes over an entry that says nothing of its shell at all', () => {
    // Not known is not known, whether the stamp is null or was never set.
    const pool = [{ name: 'CM', busy: false }, own('CM 2', false)];
    assert.deepStrictEqual(pickRecorded(pool), { action: 'reuse', index: 1 });
    assert.deepStrictEqual(pickRecorded([pool[0]]), {
      action: 'create',
      name: 'CM 2',
    });
  });

  it('gives a new one a number no open terminal has, recorded or not', () => {
    const pool = [adopted('CM', false), own('CM 2', true)];
    assert.deepStrictEqual(pickRecorded(pool), {
      action: 'create',
      name: 'CM 3',
    });
  });

  it('counts only the terminals it may pick towards the cap', () => {
    // Counting the others would type into a busy terminal sooner: with five
    // left from before a reload, the second command already.
    const left = [1, 2, 3, 4, 5].map((n) =>
      adopted(n === 1 ? 'CM' : `CM ${n}`, false),
    );
    assert.deepStrictEqual(pickRecorded([...left, own('CM 6', true)]), {
      action: 'create',
      name: 'CM 7',
    });
    const full = [6, 7, 8, 9, 10].map((n) => own(`CM ${n}`, true));
    assert.deepStrictEqual(pickRecorded([...full, ...left]), {
      action: 'reuse',
      index: 4,
    });
  });
});

// --- Shell quoting -------------------------------------------------------
//
// Golden strings alone would only pin the implementation to itself: had the
// cmd rule been written with `\"` instead of `""`, the golden strings would
// have been written to match it and the suite would have stayed green while
// shipping an injection. So the two flavours that cannot be executed here are
// judged by independent models of the parsers they have to satisfy, written
// from the documented algorithms. `crtArgv` is validated against Microsoft's
// published examples; the other four have no published example table to check
// against, so each is validated below against worked cases of the rules it
// implements. The three flavours that can be executed are executed instead.

/**
 * The MSVC CRT's command-line parser — the one that matters here, because
 * `node.exe` has a `wmain` and so takes its argv from the CRT rather than from
 * `CommandLineToArgvW`. 2n backslashes before a `"` are n backslashes and the
 * quote is a delimiter; 2n+1 are n backslashes and a literal quote; and inside
 * a quoted region `""` is one literal quote that leaves the region open. That
 * last rule is where the two parsers part company: `CommandLineToArgvW` wants
 * three consecutive quotes for the same effect, so a program taking its argv
 * from that would split several of these values.
 */
function crtArgv(line) {
  const args = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === ' ' || line[i] === '\t') i++;
    if (i >= line.length) break;
    let arg = '';
    let quoted = false;
    while (i < line.length) {
      const c = line[i];
      if (!quoted && (c === ' ' || c === '\t')) break;
      if (c === '\\') {
        let slashes = 0;
        while (line[i] === '\\') {
          slashes++;
          i++;
        }
        if (line[i] === '"') {
          arg += '\\'.repeat(slashes >> 1);
          if (slashes % 2 === 1) {
            arg += '"';
            i++;
          }
        } else {
          arg += '\\'.repeat(slashes);
        }
        continue;
      }
      if (c === '"') {
        if (quoted && line[i + 1] === '"') {
          arg += '"';
          i += 2;
          continue;
        }
        quoted = !quoted;
        i++;
        continue;
      }
      arg += c;
      i++;
    }
    args.push(arg);
  }
  return args;
}

/**
 * cmd.exe percent expansion, command-line rules: an undefined `%VAR%` and a
 * lone `%` are left exactly as typed, and substituted text is not rescanned. A
 * name ends at a `%` or at the `:` of `%VAR:old=new%` and `%VAR:~0,3%`.
 */
function cmdPercent(line, env) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    const [, typed, end] = /^%([^%:]+)([%:])/.exec(line.slice(i)) ?? [];
    const name = Object.keys(env).find(
      (key) => key.toLowerCase() === typed?.toLowerCase(),
    );
    const after = i + 2 + (typed?.length ?? 0);
    if (name !== undefined && end === '%') {
      out += env[name];
      i = after;
      continue;
    }
    const change = /^(?:~[^%]*|([^%=]+)=([^%]*))%/.exec(line.slice(after));
    if (name !== undefined && change) {
      const [whole, from, to] = change;
      // Which part of the value `~` takes does not matter here.
      out += from === undefined ? env[name] : env[name].split(from).join(to);
      i = after + whole.length;
      continue;
    }
    out += line[i++];
  }
  return out;
}

/**
 * cmd.exe's caret and quote pass. Returns the text cmd hands on, and every
 * command-splitting metacharacter that was live when it got there — a caret
 * only escapes outside a quoted region, and only there do `&`, `|`, `<` and
 * `>` split the line.
 */
function cmdSpecial(line) {
  let text = '';
  let quoted = false;
  const live = [];
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '^' && !quoted) {
      if (i + 1 < line.length) text += line[++i];
      continue;
    }
    if (c === '"') quoted = !quoted;
    else if (!quoted && '&|<>'.includes(c)) live.push(c);
    text += c;
  }
  return { text, live, quoted };
}

/** What PowerShell takes for a single quote, the curly ones included. */
const PS_QUOTE = /['\u2018-\u201B]/;

/**
 * A PowerShell single-quoted string literal: of two quotes in a row, whichever
 * they are, the second is the value's, and nothing else escapes.
 */
function psSingleQuoted(token) {
  assert.equal(token[0], "'", 'not a single-quoted token');
  let value = '';
  let i = 1;
  for (;;) {
    if (i >= token.length) throw new Error('unterminated single-quoted string');
    if (PS_QUOTE.test(token[i])) {
      if (PS_QUOTE.test(token[i + 1] ?? '')) {
        value += token[i + 1];
        i += 2;
        continue;
      }
      i++;
      break;
    }
    value += token[i++];
  }
  assert.equal(i, token.length, 'trailing text after the closing quote');
  return value;
}

/**
 * What PowerShell appends to the command line of a `.cmd` for one argument:
 * `AppendOneNativeArgument` and `NeedQuotes` in PowerShell's
 * `NativeCommandParameterBinder.cs`, the passing its documentation calls
 * Legacy. Windows PowerShell 5.1 differs in one thing: it does not double the
 * backslashes at the end of an argument it puts quotes around.
 */
function psNativeArgument(value, version) {
  if (value === '') return '';
  let quotes = 0;
  let needsQuotes = false;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === '"' && value[i - 1] !== '\\') quotes++;
    else if (/\s/.test(value[i]) && quotes % 2 === 0) needsQuotes = true;
  }
  if (!needsQuotes) return value;
  const tail = version === '5.1' ? '' : /\\*$/.exec(value)[0];
  return `"${value}${tail}"`;
}

/**
 * The same under `$PSNativeCommandArgumentPassing = 'Standard'`, where .NET
 * builds the command line (`PasteArguments`).
 */
function psStandardArgument(value) {
  if (value !== '' && !/[\s"]/.test(value)) return value;
  return `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

/** PowerShell argument tokens, honouring both quote forms. */
function psTokens(line) {
  const tokens = [];
  let i = 0;
  while (i < line.length) {
    while (line[i] === ' ') i++;
    if (i >= line.length) break;
    const start = i;
    while (i < line.length && line[i] !== ' ') {
      if (line[i] === "'") {
        i++;
        while (i < line.length) {
          if (line[i] === "'" && line[i + 1] === "'") i += 2;
          else if (line[i] === "'") {
            i++;
            break;
          } else i++;
        }
        continue;
      }
      if (line[i] === '"') {
        i++;
        while (i < line.length && line[i] !== '"') i++;
        i++;
        continue;
      }
      i++;
    }
    tokens.push(line.slice(start, i));
  }
  return tokens;
}

/** A fish single-quoted string literal: only `\\` and `\'` escape. */
function fishSingleQuoted(token) {
  assert.equal(token[0], "'", 'not a single-quoted token');
  let value = '';
  let i = 1;
  for (;;) {
    if (i >= token.length) throw new Error('unterminated single-quoted string');
    const c = token[i];
    if (c === "'") {
      i++;
      break;
    }
    if (c === '\\' && (token[i + 1] === '\\' || token[i + 1] === "'")) {
      value += token[i + 1];
      i += 2;
      continue;
    }
    value += c;
    i++;
  }
  assert.equal(i, token.length, 'trailing text after the closing quote');
  return value;
}

// The values that separate one quoting rule from another: a lone quote and a
// run of them, a trailing backslash, every expansion sigil, both history
// forms, and a command-chaining attempt for each shell family.
const HOSTILE = [
  '',
  'flexbox',
  'two words',
  "'",
  "it's",
  "''''",
  'he said "hi"',
  'a"b&c',
  '$HOME',
  '$(whoami)',
  '`whoami`',
  'wow!!',
  '!important',
  'a!b',
  'a\\!b',
  '%PATH%',
  '100% done',
  'a; echo PWNED',
  'a && echo PWNED',
  'a | echo PWNED',
  '*.md ?[a-z]',
  'a > /tmp/pwned',
  'C:\\dir\\',
  'a\\\\b',
  'C:\\Users\\lars\\file.md',
  'x^y(z)|w<v>u',
  'café — 日本語',
  '$(id)`id`"x"\'y\'!;&|><*~%A% \\ end',
  'Lina’s R&D ‘page’',
  '“50%” & more',
  // `%PATH:a=b%` is not here: the rules below carry it to npm, which was the
  // point of the caret before the colon, and npm does not carry it further, so
  // it is refused (see NPM_FILLS_IN).
  '%PATH:~0,3% & calc',
  'two words\\',
  'a\\"b c',
  'a\u00a0b&c',
];

describe('helpers: the parser models these tests judge by', () => {
  // An oracle nobody checked is just a second copy of the bug. crtArgv has
  // Microsoft's table; these four have to be pinned against worked cases of
  // the rules they claim to implement, or the assertions built on them mean
  // nothing. cmdSpecial carries the most weight of any of them: every
  // `live === []` claim in the cmd suite is its word.
  it('cmdSpecial: a caret escapes outside quotes and is literal inside', () => {
    assert.deepStrictEqual(cmdSpecial('echo a&b').live, ['&']);
    assert.deepStrictEqual(cmdSpecial('echo a^&b'), {
      text: 'echo a&b',
      live: [],
      quoted: false,
    });
    // Inside a quoted region the metacharacter is inert and the caret is not
    // an escape — it stays in the text.
    assert.deepStrictEqual(cmdSpecial('echo "a&b"'), {
      text: 'echo "a&b"',
      live: [],
      quoted: false,
    });
    assert.deepStrictEqual(cmdSpecial('echo "a^b"').text, 'echo "a^b"');
    // A caret-escaped quote does not open a region, so what follows is live.
    assert.deepStrictEqual(cmdSpecial('echo ^"a&b^"'), {
      text: 'echo "a&b"',
      live: ['&'],
      quoted: false,
    });
    assert.equal(cmdSpecial('^^').text, '^');
    assert.equal(cmdSpecial('echo "a').quoted, true);
    assert.deepStrictEqual(cmdSpecial('a|b<c>d').live, ['|', '<', '>']);
  });

  it('cmdPercent: expands a defined name, leaves everything else as typed', () => {
    const env = { PATH: 'C:\\Windows', A: '%B%', B: 'x' };
    assert.equal(cmdPercent('%PATH%', env), 'C:\\Windows');
    assert.equal(cmdPercent('%path%', env), 'C:\\Windows', 'names fold case');
    assert.equal(cmdPercent('%NOPE%', env), '%NOPE%');
    assert.equal(cmdPercent('100% done', env), '100% done');
    assert.equal(cmdPercent('%PATH', env), '%PATH');
    // Substituted text is not rescanned, which is why %A% stops at %B%.
    assert.equal(cmdPercent('%A%', env), '%B%');
    // The caret trick this module relies on: the name no longer matches. With
    // a colon in it the name ends there, so that is where the caret has to be.
    assert.equal(cmdPercent('^%PATH^%', env), '^%PATH^%');
    assert.equal(cmdPercent('%PATH:C=D%', env), 'D:\\Windows');
    assert.equal(cmdPercent('^%PATH:C=D^%', env), '^D^:\\Windows');
    assert.equal(cmdPercent('^%PATH^:C=D^%', env), '^%PATH^:C=D^%');
    // An undefined name gives up its first `%` only.
    assert.equal(cmdPercent('%NOPE%PATH%', env), '%NOPEC:\\Windows');
  });

  it('psSingleQuoted: doubled quotes are one quote, nothing else escapes', () => {
    assert.equal(psSingleQuoted("''"), '');
    assert.equal(psSingleQuoted("'a'"), 'a');
    assert.equal(psSingleQuoted("'it''s'"), "it's");
    assert.equal(psSingleQuoted("'$HOME`n\\'"), '$HOME`n\\');
    assert.equal(psSingleQuoted("'a’’b'"), 'a’b');
    assert.throws(() => psSingleQuoted("'a’b'"), 'a curly quote closes it too');
    assert.throws(() => psSingleQuoted("'unterminated"));
    assert.throws(() => psSingleQuoted("'a' trailing"));
  });

  it('psTokens: quotes hold a token together, either kind', () => {
    assert.deepStrictEqual(psTokens('& "node" cli.js'), [
      '&',
      '"node"',
      'cli.js',
    ]);
    assert.deepStrictEqual(psTokens("a 'b c' d"), ['a', "'b c'", 'd']);
    assert.deepStrictEqual(psTokens("'it''s here'"), ["'it''s here'"]);
    assert.deepStrictEqual(psTokens(`'a "b" c'`), [`'a "b" c'`]);
  });

  it('psNativeArgument: quotes around whitespace, and nothing else', () => {
    for (const version of ['5.1', '7']) {
      const q = (value) => psNativeArgument(value, version);
      assert.equal(q(''), '', 'an empty argument is dropped');
      assert.equal(q('a&b'), 'a&b');
      assert.equal(q('two words'), '"two words"');
      assert.equal(q('"two words"'), '"two words"');
      assert.equal(
        q('a "b" c'),
        '"a "b" c"',
        'an embedded quote is not escaped',
      );
    }
    assert.equal(psNativeArgument('a b\\', '5.1'), '"a b\\"');
    assert.equal(psNativeArgument('a b\\', '7'), '"a b\\\\"');
  });

  it("fishSingleQuoted: only \\\\ and \\' escape", () => {
    assert.equal(fishSingleQuoted("'a'"), 'a');
    assert.equal(fishSingleQuoted("'a\\\\b'"), 'a\\b');
    assert.equal(fishSingleQuoted("'a\\'b'"), "a'b");
    // A backslash before anything else is literal, both characters kept.
    assert.equal(fishSingleQuoted("'a\\nb'"), 'a\\nb');
    assert.throws(() => fishSingleQuoted("'unterminated"));
  });
});

describe('helpers: shellQuote refuses what it cannot represent', () => {
  // Refusing is the whole mechanism: there is no string that means "a value
  // with a line break in it" to csh or cmd, so returning anything at all would
  // be returning something that runs a second command.
  for (const flavour of ['csh', 'cmd', 'powershell', 'pwsh']) {
    it(`refuses a line break for ${flavour}`, () => {
      for (const value of ['a\nb', 'a\r\nb', 'a\rb', '\n', 'x\ntouch /tmp/p']) {
        assert.throws(
          () => shellQuote(value, flavour),
          (error) => {
            assert.ok(error instanceof UnquotableValue);
            assert.equal(error.flavour, flavour);
            assert.match(error.message, /line break/);
            return true;
          },
          JSON.stringify(value),
        );
      }
    });
  }

  for (const flavour of ['posix', 'fish']) {
    it(`carries a line break for ${flavour}, which is verified there`, () => {
      assert.equal(typeof shellQuote('a\nb', flavour), 'string');
      assert.ok(shellQuote('a\nb', flavour).includes('\n'));
    });
  }

  it('refuses a null byte everywhere, since no argv entry can hold one', () => {
    for (const flavour of [
      'posix',
      'fish',
      'csh',
      'cmd',
      'powershell',
      'pwsh',
    ]) {
      assert.throws(() => shellQuote('a\0b', flavour), UnquotableValue);
    }
  });

  // Measured, not modelled: Windows 11 with npm 11.19.1, the line typed into
  // Windows PowerShell 5.1 and into cmd, and what the project's CLI was handed.
  // The value reaches npm as it is. npm then starts the project's
  // `coursewright.cmd` through a cmd of its own, with an escape of its own
  // that puts a caret before a `%` and none before a `:`, and cmd takes
  // `%NAME:a=b^%` for a substitution in the variable NAME. No quoting of the
  // line the extension types reaches that far.
  const NPM_FILLS_IN = [
    ['%OS:W=w%', 'windows_NT'],
    ['%os:w=W%', 'WindoWs_NT'],
    ['%OS:W=%', '^indos_NT'],
    ['%OS:*i=%', '^ndows_NT'],
    ['%OS:W==%', '=indo=s_NT'],
    ['%OS:W=w%OS:n=N%', 'windows_NTOS:n=N%'],
    ['%CD:a=a%', 'the folder of the project'],
    ['%RANDOM:1=1%', 'a number'],
    ['x %PATH:a=b% y', 'the PATH npm runs a script with, in several arguments'],
    ['%OS:=%', 'nothing: the line broke, and no CLI ran'],
  ];
  const NPM_LEAVES_ALONE = [
    '%OS%',
    '%PATH%',
    '100% done',
    '%OS:~0%',
    '%OS:~1%',
    '%OS:~-2%',
    '%OS:~0,2%',
    '%OS:~1,2%',
    '%OS:x%',
    '%OS: %',
    '%OS:%',
    '50%: then 60%',
    '%OS%:a=b%',
    'a%OS:W=w',
  ];

  it('refuses a value npm would fill in from a variable on Windows', () => {
    for (const [value] of NPM_FILLS_IN) {
      for (const [flavour, platform] of [
        ['cmd', 'win32'],
        ['powershell', 'win32'],
        // Git Bash runs the same npm, which starts the same cmd.
        ['posix', 'win32'],
        ['fish', 'win32'],
        ['csh', 'win32'],
      ]) {
        assert.throws(
          () => shellQuote(value, flavour, platform),
          (error) => {
            assert.ok(error instanceof UnquotableValue);
            assert.match(error.message, /%NAME:a=b%/);
            assert.match(error.message, /when npm starts the command/);
            return true;
          },
          `${value} for ${flavour}`,
        );
      }
      // A cmd or a Windows PowerShell is on Windows, whatever asks.
      assert.throws(() => shellQuote(value, 'cmd', 'linux'), UnquotableValue);
      assert.throws(() => shellQuote(value, 'powershell'), UnquotableValue);
    }
  });

  it('carries that form where no cmd comes after npm', () => {
    for (const [value] of NPM_FILLS_IN) {
      for (const platform of ['darwin', 'linux']) {
        for (const flavour of ['posix', 'fish', 'csh', 'pwsh']) {
          assert.equal(typeof shellQuote(value, flavour, platform), 'string');
        }
      }
    }
  });

  it('carries the forms with a percent sign that npm leaves alone', () => {
    for (const value of NPM_LEAVES_ALONE) {
      for (const flavour of ['cmd', 'powershell', 'posix']) {
        assert.equal(
          typeof shellQuote(value, flavour, 'win32'),
          'string',
          `${value} for ${flavour}`,
        );
      }
    }
  });

  it('names the value and the shell, so the author can act on it', () => {
    const error = (() => {
      try {
        shellQuote('01-intro\ntouch /tmp/pwned', 'csh');
      } catch (e) {
        return e;
      }
    })();
    assert.match(error.message, /01-intro/);
    assert.match(error.message, /csh would run as a second command/);
    assert.equal(error.value, '01-intro\ntouch /tmp/pwned');
  });

  it('shortens a long value rather than pasting a whole path into a popup', () => {
    const error = (() => {
      try {
        shellQuote(`${'x'.repeat(200)}\n`, 'cmd');
      } catch (e) {
        return e;
      }
    })();
    assert.ok(error.message.length < 130, error.message.length);
    assert.match(error.message, /…/);
  });

  it('refuses a flavour it does not know instead of guessing POSIX', () => {
    // Silently falling through to POSIX would quote for the wrong shell, which
    // is the injection this module exists to prevent.
    assert.throws(() => shellQuote('x', 'nushell'), /unknown shell flavour/);
    assert.throws(() => shellQuote('x', undefined), /unknown shell flavour/);
  });
});

describe('helpers: shellFlavour', () => {
  it('reads the flavour off the shell name, not the platform', () => {
    assert.equal(shellFlavour('/bin/zsh', 'darwin'), 'posix');
    assert.equal(shellFlavour('/bin/bash', 'linux'), 'posix');
    assert.equal(shellFlavour('/bin/dash', 'linux'), 'posix');
    assert.equal(shellFlavour('/usr/bin/fish', 'darwin'), 'fish');
    assert.equal(shellFlavour('/bin/tcsh', 'darwin'), 'csh');
    assert.equal(shellFlavour('/bin/csh', 'freebsd'), 'csh');
    assert.equal(
      shellFlavour('C:\\Windows\\System32\\cmd.exe', 'win32'),
      'cmd',
    );
    assert.equal(
      shellFlavour('C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'win32'),
      'powershell',
    );
    assert.equal(
      shellFlavour(
        'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
        'win32',
      ),
      'powershell',
    );
  });

  it('tells PowerShell on Windows from PowerShell elsewhere', () => {
    assert.equal(shellFlavour('/usr/local/bin/pwsh', 'darwin'), 'pwsh');
    assert.equal(shellFlavour('/usr/bin/pwsh', 'linux'), 'pwsh');
  });

  it('keeps the POSIX shells that ship on Windows POSIX', () => {
    assert.equal(
      shellFlavour('C:\\Program Files\\Git\\bin\\bash.exe', 'win32'),
      'posix',
    );
    assert.equal(
      shellFlavour('C:\\Windows\\System32\\wsl.exe', 'win32'),
      'posix',
    );
    assert.equal(
      shellFlavour('C:\\msys64\\usr\\bin\\sh.exe', 'win32'),
      'posix',
    );
  });

  it('ignores case and accepts either separator', () => {
    assert.equal(
      shellFlavour('C:\\WINDOWS\\SYSTEM32\\CMD.EXE', 'win32'),
      'cmd',
    );
    assert.equal(shellFlavour('C:/Windows/System32/cmd.exe', 'win32'), 'cmd');
    assert.equal(
      shellFlavour('C:/Program Files/pwsh.EXE', 'win32'),
      'powershell',
    );
  });

  it('survives a trailing space, quotes, and appended arguments', () => {
    // Any of these used to slip past the .exe suffix and land on the platform
    // guess, which on Windows is the unsafe direction.
    assert.equal(
      shellFlavour('C:\\Windows\\System32\\cmd.exe ', 'win32'),
      'cmd',
    );
    assert.equal(
      shellFlavour('"C:\\Windows\\System32\\cmd.exe"', 'win32'),
      'cmd',
    );
    assert.equal(
      shellFlavour(
        '"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -NoLogo',
        'win32',
      ),
      'powershell',
    );
    assert.equal(
      shellFlavour(
        'C:\\Program Files\\PowerShell\\7\\pwsh.exe -NoLogo -NoProfile',
        'win32',
      ),
      'powershell',
    );
    assert.equal(shellFlavour('/bin/bash -l', 'linux'), 'posix');
    assert.equal(shellFlavour('  /bin/zsh  ', 'darwin'), 'posix');
    // A stray trailing quote defeated the .exe strip and sent cmd.exe to the
    // platform guess — the unsafe direction on Windows.
    assert.equal(
      shellFlavour('C:\\Windows\\System32\\cmd.exe"', 'win32'),
      'cmd',
    );
    assert.equal(shellFlavour('\\\\server\\share\\cmd.exe', 'win32'), 'cmd');
    assert.equal(
      shellFlavour('C:\\Windows\\System32\\wsl.exe -d Ubuntu', 'win32'),
      'posix',
    );
  });

  it('falls back on the platform for a name it does not know', () => {
    // A shell with its own rules must not be guessed at: on win32 the likelier
    // shell is PowerShell, and a wrong POSIX guess there is the unsafe one.
    assert.equal(shellFlavour('C:\\tools\\nu.exe', 'win32'), 'powershell');
    assert.equal(shellFlavour('C:\\tools\\xonsh.exe', 'win32'), 'powershell');
    assert.equal(shellFlavour('/usr/local/bin/nu', 'darwin'), 'posix');
    assert.equal(shellFlavour('/usr/local/bin/xonsh', 'linux'), 'posix');
  });

  it('falls back on the platform when there is no name at all', () => {
    assert.equal(shellFlavour(undefined, 'darwin'), 'posix');
    assert.equal(shellFlavour(undefined, 'win32'), 'powershell');
    assert.equal(shellFlavour('', 'linux'), 'posix');
    assert.equal(shellFlavour('   ', 'win32'), 'powershell');
  });
});

describe('helpers: shellQuote (posix)', () => {
  const q = (value) => shellQuote(value, 'posix');

  it('single-quotes a plain value, empty string included', () => {
    assert.equal(q(''), "''");
    assert.equal(q('flexbox'), "'flexbox'");
    assert.equal(q('two words'), "'two words'");
  });

  it('closes, escapes and reopens around an embedded single quote', () => {
    assert.equal(q("it's"), "'it'\\''s'");
    assert.equal(q("'"), "''\\'''");
  });

  it('leaves everything else to the quotes', () => {
    assert.equal(q('he said "hi"'), '\'he said "hi"\'');
    assert.equal(q('$HOME'), "'$HOME'");
    assert.equal(q('`whoami`'), "'`whoami`'");
    assert.equal(q('wow!!'), "'wow!!'");
    assert.equal(q('a && echo PWNED'), "'a && echo PWNED'");
    assert.equal(q('%PATH%'), "'%PATH%'");
    assert.equal(q('C:\\dir\\'), "'C:\\dir\\'");
    assert.equal(q('line1\nline2'), "'line1\nline2'");
    assert.equal(q('café — 日本語'), "'café — 日本語'");
  });
});

describe('helpers: shellQuote (csh)', () => {
  const q = (value) => shellQuote(value, 'csh');

  it('escapes the bang inside the quotes, which csh needs and POSIX does not', () => {
    // csh runs history expansion before it parses quotes, so 'wow!!' aborts
    // the line with "Event not found" and 'a\!b' silently loses its backslash.
    assert.equal(q('wow!!'), "'wow\\!\\!'");
    assert.equal(q('!important'), "'\\!important'");
    assert.equal(q('a\\!b'), "'a\\\\!b'");
  });

  it('keeps the POSIX idiom for an embedded single quote', () => {
    assert.equal(q("it's"), "'it'\\''s'");
    assert.equal(q("it's a !bang"), "'it'\\''s a \\!bang'");
  });

  it('leaves the rest alone, backslashes included', () => {
    assert.equal(q('$HOME'), "'$HOME'");
    assert.equal(q('a && echo PWNED'), "'a && echo PWNED'");
    assert.equal(q('C:\\dir\\'), "'C:\\dir\\'");
  });
});

describe('helpers: shellQuote (fish)', () => {
  const q = (value) => shellQuote(value, 'fish');

  it('escapes the backslash, which POSIX single quotes do not', () => {
    assert.equal(q('C:\\dir\\'), "'C:\\\\dir\\\\'");
    assert.equal(q('a\\\\b'), "'a\\\\\\\\b'");
    assert.equal(q("it's"), "'it\\'s'");
  });

  it("round-trips every hostile value through fish's quoting rule", () => {
    // The model of fish's documented rule: inside single quotes only \\ and \'
    // escape. Executed against a real fish below, where one is installed.
    for (const value of HOSTILE) {
      assert.equal(fishSingleQuoted(q(value)), value, JSON.stringify(value));
    }
  });

  it('shows why the POSIX rule cannot be reused here', () => {
    // A path ending in a backslash escapes fish's closing quote and hangs the
    // line on a continuation prompt; a doubled backslash silently loses one.
    assert.throws(() => fishSingleQuoted(shellQuote('C:\\dir\\', 'posix')));
    assert.equal(fishSingleQuoted(shellQuote('a\\\\b', 'posix')), 'a\\b');
  });
});

/**
 * What node gets for `quoted`, a value as it stands in a line cmd reads: cmd's
 * percent pass, cmd's caret and quote pass, the npx.cmd shim forwarding %* into
 * a line cmd parses again, and finally the CRT. `live` holds every
 * metacharacter that would have split a line on the way.
 */
function throughNpxCmd(quoted, env) {
  const head = 'npx.cmd --no-install coursewright search ';
  const prompt = cmdSpecial(cmdPercent(head + quoted, env));
  // The shim forwards its arguments verbatim through %*; substituted text is
  // not percent-expanded a second time, so only the caret pass runs again.
  const shim = cmdSpecial(
    `node "npx-cli.js" ${prompt.text.slice(head.length)}`,
  );
  return { live: [...prompt.live, ...shim.live], argv: crtArgv(shim.text) };
}

/** An environment with something to expand, and something to break out with. */
const WINDOWS_ENV = { PATH: 'C:\\a & calc', A: 'boom', FOO: 'x & calc' };

describe('helpers: shellQuote (pwsh)', () => {
  const q = (value) => shellQuote(value, 'pwsh');

  it('single-quotes, doubling an embedded quote, a curly one included', () => {
    assert.equal(q(''), "''");
    assert.equal(q('two words'), "'two words'");
    assert.equal(q("it's"), "'it''s'");
    assert.equal(q('it’s'), "'it’’s'");
    assert.equal(q("''"), `''''''`);
    assert.equal(q('$HOME'), "'$HOME'");
    assert.equal(q('C:\\dir\\'), "'C:\\dir\\'");
  });

  it('is one literal that reads back as the value', () => {
    for (const value of HOSTILE) {
      assert.equal(psSingleQuoted(q(value)), value, JSON.stringify(value));
    }
  });
});

describe('helpers: shellQuote (powershell)', () => {
  const q = (value) => shellQuote(value, 'powershell');

  it('leaves an ordinary value a plain literal', () => {
    assert.equal(q('01-intro'), "'01-intro'");
    assert.equal(q('two words'), "'two words'");
    assert.equal(q("it's"), "'it''s'");
    assert.equal(q('it’s'), "'it’’s'");
    assert.equal(q('this & that'), "'this & that'");
    assert.equal(q('$HOME'), "'$HOME'");
  });

  it('quotes for cmd what PowerShell hands on as it is', () => {
    assert.equal(q(''), `'^"^"'`);
    assert.equal(q('r&d'), `'^"r^&d^"'`);
    assert.equal(q('100% done'), `'^"100^% done^"'`);
    assert.equal(q('say "hi"'), `'^"say ^"^"hi^"^"^"'`);
    assert.equal(q('two words\\'), `'^"two words\\\\^"'`);
  });

  for (const version of ['5.1', '7']) {
    it(`delivers every hostile value to node as one argument, from PowerShell ${version}`, () => {
      for (const value of HOSTILE) {
        const token = q(value);
        assert.deepStrictEqual(psTokens(token), [token], 'one token');
        const passed = psNativeArgument(psSingleQuoted(token), version);
        const { live, argv } = throughNpxCmd(passed, WINDOWS_ENV);
        const shown = JSON.stringify(value);
        assert.deepStrictEqual(live, [], `live metacharacter for ${shown}`);
        assert.deepStrictEqual(argv, ['node', 'npx-cli.js', value], shown);
      }
    });
  }

  it('needs more than the literal that was enough for npx.ps1', () => {
    // The rule this one replaced. `npx.ps1` read the literal a second time;
    // cmd reads what PowerShell made of it.
    const through = (value) =>
      throughNpxCmd(
        psNativeArgument(psSingleQuoted(shellQuote(value, 'pwsh')), '5.1'),
        WINDOWS_ENV,
      );
    assert.deepStrictEqual(through('r&d').live[0], '&', 'd runs as a command');
    assert.notEqual(through('%A% b').argv[2], '%A% b');
    assert.notEqual(through('say "hi" now').argv[2], 'say "hi" now');
    assert.equal(through('').argv.length, 2, 'an empty value is gone');
  });

  it('keeps the plain literal right under the Standard passing too', () => {
    // The preference an author of 7.3 or later can set for every program.
    for (const value of HOSTILE) {
      const token = q(value);
      if (token.startsWith(`'^"`)) continue;
      const { live, argv } = throughNpxCmd(
        psStandardArgument(psSingleQuoted(token)),
        WINDOWS_ENV,
      );
      assert.deepStrictEqual(live, [], JSON.stringify(value));
      assert.equal(argv[2], value);
    }
  });
});

describe('helpers: commandLineFor', () => {
  const line = 'npx --no-install coursewright search npx';

  it('names npx.cmd for the two Windows shells, and only as the program', () => {
    for (const flavour of ['powershell', 'cmd']) {
      assert.equal(
        commandLineFor(line, flavour),
        'npx.cmd --no-install coursewright search npx',
      );
    }
  });

  it('leaves every other shell its npx', () => {
    for (const flavour of ['posix', 'pwsh', 'csh', 'fish']) {
      assert.equal(commandLineFor(line, flavour), line);
    }
  });
});

describe('helpers: shellQuote (cmd)', () => {
  const q = (value) => shellQuote(value, 'cmd');

  it('models the CRT parser correctly before using it as an oracle', () => {
    // Microsoft's published "Parsing C++ command-line arguments" examples,
    // plus the documented doubled-quote rule.
    const cases = [
      ['"a b c" d e', ['a b c', 'd', 'e']],
      ['"ab\\"c" "\\\\" d', ['ab"c', '\\', 'd']],
      ['a\\\\\\b d"e f"g h', ['a\\\\\\b', 'de fg', 'h']],
      ['a\\\\\\"b c d', ['a\\"b', 'c', 'd']],
      ['a\\\\\\\\"b c" d e', ['a\\\\b c', 'd', 'e']],
      ['"a""b"', ['a"b']],
      ['""', ['']],
      ['x "" y', ['x', '', 'y']],
    ];
    for (const [line, expected] of cases) {
      assert.deepStrictEqual(crtArgv(line), expected, line);
    }
  });

  it('caret-escapes the quotes so cmd never enters a quoted section', () => {
    assert.equal(q(''), '^"^"');
    assert.equal(q('flexbox'), '^"flexbox^"');
    assert.equal(q('two words'), '^"two words^"');
  });

  it('escapes %, which quoting alone would not stop expanding', () => {
    assert.equal(q('%PATH%'), '^"^%PATH^%^"');
    assert.equal(q('100% done'), '^"100^% done^"');
  });

  it('escapes every cmd metacharacter, ! and ^ included', () => {
    assert.equal(q('wow!!'), '^"wow^!^!^"');
    assert.equal(q('x^y(z)|w<v>u'), '^"x^^y^(z^)^|w^<v^>u^"');
    assert.equal(q('a && echo PWNED'), '^"a ^&^& echo PWNED^"');
  });

  it('writes an embedded double quote as "" and doubles the backslashes before it', () => {
    assert.equal(q('he said "hi"'), '^"he said ^"^"hi^"^"^"');
    assert.equal(q('C:\\dir\\'), '^"C^:\\dir\\\\^"');
    assert.equal(q('a\\"b'), '^"a\\\\^"^"b^"');
  });

  it('delivers every hostile value to node as exactly one argument', () => {
    for (const value of HOSTILE) {
      const { live, argv } = throughNpxCmd(q(value), WINDOWS_ENV);
      assert.deepStrictEqual(
        live,
        [],
        `live metacharacter for ${JSON.stringify(value)}`,
      );
      assert.deepStrictEqual(
        argv,
        ['node', 'npx-cli.js', value],
        JSON.stringify(value),
      );
    }
  });

  it('catches the backslash-escaped variant this rule was chosen over', () => {
    // `\"` is what list2cmdline and cross-spawn emit. It parses correctly in
    // the CRT, but cmd does not know backslash escapes, so at the shim's
    // re-parse the quoted section closes early and the `&` goes live.
    const naive = (value) => {
      const crt = `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
      return crt.replace(/[()%!^"<>&|]/g, '^$&');
    };
    const { live } = throughNpxCmd(naive('a" & calc & "b'), {});
    assert.ok(live.length > 0, 'the naive form should break out, and does');
    assert.deepStrictEqual(throughNpxCmd(q('a" & calc & "b'), {}).live, []);
  });
});

// The POSIX and csh rules can be proved rather than modelled, so they are:
// every value goes through a real shell and has to come back as its own argv
// entry, byte for byte. Passing the whole corpus in one command line also
// proves no value bleeds into its neighbour. Skipped where the shell is not
// installed, and on Windows, where none of these is the shell being quoted for.
describe('helpers: shellQuote survives a real shell', () => {
  const PRINT = 'JSON.stringify(process.argv.slice(1))';
  // tcsh aborts on some LS_COLORS values before it ever reads the line, so the
  // colour variables are dropped for these runs.
  const shellEnv = { ...process.env };
  delete shellEnv.LS_COLORS;
  delete shellEnv.LSCOLORS;

  // fish is asked not to read the user's config: what is being tested is
  // fish's parser, not whatever a developer has in config.fish.
  const flagsFor = (shell) => (shell === 'fish' ? ['--no-config'] : []);

  function available(shell) {
    try {
      execFileSync(shell, [...flagsFor(shell), '-c', 'exit 0'], {
        stdio: 'ignore',
        env: shellEnv,
      });
      return true;
    } catch {
      return false;
    }
  }

  function argvThrough(shell, flavour, values) {
    const head = [process.execPath, '-p', PRINT]
      .map((part) => shellQuote(part, flavour))
      .join(' ');
    const line = `${head} ${values.map((v) => shellQuote(v, flavour)).join(' ')}`;
    const out = execFileSync(shell, [...flagsFor(shell), '-c', line], {
      encoding: 'utf8',
      env: shellEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const lines = out.split('\n').filter((l) => l.trim());
    return JSON.parse(lines[lines.length - 1]);
  }

  for (const shell of ['sh', 'bash', 'zsh', 'dash', 'ksh']) {
    it(`hands ${shell} every hostile value back unchanged`, (t) => {
      if (process.platform === 'win32') return t.skip('POSIX shells only');
      if (!available(shell)) return t.skip(`${shell} is not installed`);
      const values = [...HOSTILE, 'line1\nline2'];
      assert.deepStrictEqual(argvThrough(shell, 'posix', values), values);
    });
  }

  for (const shell of ['csh', 'tcsh']) {
    it(`hands ${shell} every hostile value back unchanged`, (t) => {
      if (process.platform === 'win32') return t.skip('POSIX shells only');
      if (!available(shell)) return t.skip(`${shell} is not installed`);
      // No newline in the corpus: shellQuote refuses that one for csh, and the
      // test below is why.
      assert.deepStrictEqual(argvThrough(shell, 'csh', HOSTILE), HOSTILE);
    });
  }

  it('hands fish every hostile value back unchanged', (t) => {
    if (process.platform === 'win32') return t.skip('POSIX shells only');
    if (!available('fish')) return t.skip('fish is not installed');
    assert.deepStrictEqual(argvThrough('fish', 'fish', HOSTILE), HOSTILE);
  });

  it('needs the csh rule for csh: the POSIX rule breaks there', (t) => {
    if (process.platform === 'win32') return t.skip('POSIX shells only');
    if (!available('tcsh')) return t.skip('tcsh is not installed');
    // Loud failure on a search term a CSS course types every week...
    assert.throws(() => argvThrough('tcsh', 'posix', ['!important']));
    // ...and silent corruption when the bang is already escaped.
    assert.deepStrictEqual(argvThrough('tcsh', 'posix', ['a\\!b']), ['a!b']);
  });

  it('shows why a newline is refused for csh rather than quoted', (t) => {
    if (process.platform === 'win32') return t.skip('POSIX shells only');
    if (!available('tcsh')) return t.skip('tcsh is not installed');
    // This is the value a module folder named with a line break produces — a
    // real object on a POSIX filesystem, where every byte but NUL and / is a
    // legal name. Quoted by any rule that does not refuse it, csh reports
    // "Unmatched '" for the first line and then runs the second as a fresh
    // command. The marker is the proof, and the reason shellQuote throws.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cw-csh-'));
    const marker = path.join(dir, 'ran');
    const value = `01-intro\ntouch ${marker}\nx`;

    assert.throws(
      () => shellQuote(value, 'csh'),
      UnquotableValue,
      'the refusal is the fix; the rest of this test is the reason for it',
    );

    try {
      execFileSync('tcsh', ['-c', `echo ${shellQuote(value, 'posix')}`], {
        encoding: 'utf8',
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      /* csh exits 1 on the unmatched quote — and runs line 2 regardless */
    }
    assert.ok(
      fs.existsSync(marker),
      'expected csh to run the injected line, which is why the refusal exists',
    );
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('protects a bang from history expansion where double quotes do not', (t) => {
    if (process.platform === 'win32') return t.skip('POSIX shells only');
    if (!available('bash')) return t.skip('bash is not installed');
    // History expansion is off in a non-interactive bash, so it is switched on
    // explicitly and the history seeded — otherwise this test would pass on a
    // shell that never expanded anything and prove nothing.
    const run = (argument) => {
      const script = [
        'set -o history',
        'set -H',
        'echo seeded',
        `${shellQuote(process.execPath, 'posix')} -p ${shellQuote(PRINT, 'posix')} ${argument}`,
      ].join('\n');
      const out = execFileSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: shellEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      const lines = out.split('\n').filter((l) => l.trim());
      return JSON.parse(lines[lines.length - 1]);
    };

    // The control: with expansion on, a double-quoted bang is rewritten.
    assert.notDeepStrictEqual(run('"wow!!"'), ['wow!!']);
    // The claim: single quotes hold.
    assert.deepStrictEqual(run(shellQuote('wow!!', 'posix')), ['wow!!']);
  });
});

describe('helpers: cliEntryPoint', () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-cli-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('finds the CLI the template ships beside course/', () => {
    fs.mkdirSync(path.join(tmpDir, 'cli'));
    fs.writeFileSync(path.join(tmpDir, 'cli', 'index.js'), '', 'utf8');
    assert.equal(
      cliEntryPoint(tmpDir),
      path.join(tmpDir, 'cli', 'index.js'),
      'the runner needs the absolute path it will hand to node',
    );
  });

  it('returns null rather than a second way to fail', () => {
    // What used to happen here was `execFile('npx', ['course', ...])`, which
    // on Windows cannot work at all: the program is npx.cmd, libuv resolves no
    // .cmd from PATH, and Node refuses to run one without a shell. The author
    // got an ENOENT naming a program they never typed. Null is the runner's
    // cue to say which file is missing instead.
    assert.equal(cliEntryPoint(tmpDir), null, 'no cli/ at all');
    fs.mkdirSync(path.join(tmpDir, 'cli'));
    assert.equal(cliEntryPoint(tmpDir), null, 'a cli/ with no index.js in it');
  });

  it('takes a missing workspace root without throwing', () => {
    // Defence, not a live path, and worth being exact about which. No call
    // site can reach it today: every palette command checks the workspace
    // first, and with no folder open the tree draws no rows at all, so a drop
    // has nothing to land on. What it replaces is not a crash either —
    // path.join(undefined, …) throws inside a promise executor, which rejects
    // the promise, so the author gets a bare "command failed". The guard is
    // here to make the answer total: a root or nothing, never a TypeError.
    assert.equal(cliEntryPoint(undefined), null);
    assert.equal(cliEntryPoint(null), null);
    assert.equal(cliEntryPoint(''), null);
  });
});

describe('helpers: cliEntryPoint, with the engine installed', () => {
  let root;
  let engineDir;

  /** Install a stand-in engine whose package.json is `manifest`. */
  function installEngine(manifest, files = ['cli/index.js']) {
    fs.mkdirSync(engineDir, { recursive: true });
    fs.writeFileSync(
      path.join(engineDir, 'package.json'),
      typeof manifest === 'string' ? manifest : JSON.stringify(manifest),
    );
    for (const file of files) {
      fs.mkdirSync(path.dirname(path.join(engineDir, file)), {
        recursive: true,
      });
      fs.writeFileSync(path.join(engineDir, file), '');
    }
  }

  /** The 1.x CLI beside course/. */
  function legacyCli() {
    fs.mkdirSync(path.join(root, 'cli'), { recursive: true });
    fs.writeFileSync(path.join(root, 'cli', 'index.js'), '');
    return path.join(root, 'cli', 'index.js');
  }

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-engine-'));
    engineDir = path.join(root, 'node_modules', 'coursewright');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('finds the bin the installed engine declares for `course`', () => {
    installEngine({ name: 'coursewright', bin: { course: './cli/index.js' } });
    assert.equal(cliEntryPoint(root), path.join(engineDir, 'cli', 'index.js'));
  });

  it('prefers the installed engine over a cli/index.js beside it', () => {
    // What `npx coursewright` in the terminal runs, and in a project that depends
    // on the engine a root cli/index.js is the author's own file.
    legacyCli();
    installEngine({ name: 'coursewright', bin: { course: 'cli/index.js' } });
    assert.equal(cliEntryPoint(root), path.join(engineDir, 'cli', 'index.js'));
  });

  it('falls back to the 1.x cli/index.js when the engine has no usable bin', () => {
    const legacy = legacyCli();
    const unusable = [
      '{ not json',
      '[]',
      { name: 'coursewright' },
      { name: 'coursewright', bin: './cli/index.js' },
      { name: 'coursewright', bin: { coursewright: './cli/index.js' } },
      { name: 'coursewright', bin: { course: 42 } },
      { name: 'coursewright', bin: { course: './cli/missing.js' } },
      { name: 'coursewright', bin: { course: './cli' } },
      { name: 'coursewright', bin: { course: '.' } },
      { name: 'coursewright', bin: { course: '../../cli/index.js' } },
      { name: 'coursewright', bin: { course: legacy } },
    ];
    for (const manifest of unusable) {
      fs.rmSync(engineDir, { recursive: true, force: true });
      installEngine(manifest);
      assert.equal(cliEntryPoint(root), legacy, JSON.stringify(manifest));
    }
  });

  it('returns null with an unusable engine and no 1.x CLI', () => {
    installEngine({ name: 'coursewright', bin: { course: '../x.js' } });
    assert.equal(cliEntryPoint(root), null);
  });

  it('refuses a bin that leaves the package for a file that is there', () => {
    // The fallback cases above cannot tell a refusal from a miss: their
    // escaping paths name the 1.x CLI itself, or nothing at all. These name
    // real files that are neither, so only the containment check keeps them
    // out. The last folder shares the package's name as a prefix, which a
    // comparison of path strings would let through.
    const outside = path.join(root, 'tools', 'run.js');
    const sibling = path.join(root, 'node_modules', 'coursewright-x', 'run.js');
    for (const file of [outside, sibling]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '');
    }
    const escaping = [
      '../../tools/run.js',
      './cli/../../../tools/run.js',
      '../coursewright-x/run.js',
      outside,
    ];
    for (const bin of escaping) {
      fs.rmSync(engineDir, { recursive: true, force: true });
      installEngine({ name: 'coursewright', bin: { course: bin } });
      assert.equal(cliEntryPoint(root), null, bin);
    }
    const legacy = legacyCli();
    for (const bin of escaping) {
      fs.rmSync(engineDir, { recursive: true, force: true });
      installEngine({ name: 'coursewright', bin: { course: bin } });
      assert.equal(cliEntryPoint(root), legacy, bin);
    }
  });

  it('takes a bin whose `..` stays inside the package', () => {
    installEngine({
      name: 'coursewright',
      bin: { course: './lib/../cli/index.js' },
    });
    assert.equal(cliEntryPoint(root), path.join(engineDir, 'cli', 'index.js'));
  });

  it('reads the engine manifest as data and nothing else', () => {
    // Nothing in the workspace is required into the extension host: the
    // manifest is parsed, and its `main` is never looked at.
    installEngine({
      name: 'coursewright',
      version: '1.9.3',
      main: './boom.js',
      bin: { course: './cli/index.js' },
    });
    fs.writeFileSync(
      path.join(engineDir, 'boom.js'),
      'throw new Error("loaded");',
    );
    const engine = installedEngine(root);
    assert.equal(engine.dir, engineDir);
    assert.equal(engine.manifest.version, '1.9.3');
    assert.equal(installedEngine(undefined), null);
    assert.equal(installedEngine(path.join(root, 'nowhere')), null);
  });

  it('requires nothing but Node built-ins, each by literal name', () => {
    // The rule AGENTS.md gives for helpers.js, held to its source. The case
    // above only shows that the package's `main` is not run, which requiring
    // its `package.json` would not do either. A computed argument is how a
    // workspace path would reach `require`, and an npm package has nothing to
    // resolve against once the extension is installed.
    const code = fs
      .readFileSync(path.join(__dirname, '../../vscode/helpers.js'), 'utf8')
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\/?\*)/.test(line))
      .join('\n');
    const loads = [
      ...code.matchAll(/\b(?:require(?:\.resolve)?|import)\s*\(([^)]*)\)/g),
    ].map((match) => match[1].trim());
    assert.ok(loads.length >= 3, 'the scan found no require to check');
    for (const argument of loads) {
      const literal = /^'([^']+)'$/.exec(argument);
      assert.ok(literal, `require(${argument}) is not a string literal`);
      assert.ok(
        isBuiltin(literal[1]),
        `require('${literal[1]}') is not a Node built-in`,
      );
    }
  });
});

describe('helpers: missingCliMessage', () => {
  let root;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-missing-cli-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('says to run npm install when package.json asks for the engine', () => {
    for (const field of ['dependencies', 'devDependencies']) {
      fs.writeFileSync(
        path.join(root, 'package.json'),
        JSON.stringify({ name: 'my-course', [field]: { coursewright: '^2' } }),
      );
      const message = missingCliMessage(root);
      assert.match(message, /lists coursewright in package\.json/, field);
      assert.match(message, /node_modules\/coursewright is not installed/);
      assert.match(message, /Run `npm install` in the project folder/);
    }
  });

  it('says to open the project folder otherwise', () => {
    const cases = [
      null,
      '{ not json',
      JSON.stringify({ name: 'coursewright' }),
      JSON.stringify({ name: 'x', dependencies: { other: '1' } }),
    ];
    for (const content of cases) {
      const file = path.join(root, 'package.json');
      fs.rmSync(file, { force: true });
      if (content !== null) fs.writeFileSync(file, content);
      const message = missingCliMessage(root);
      assert.match(
        message,
        /neither node_modules\/coursewright nor cli\/index\.js/,
      );
      assert.match(message, /Open the course project folder itself/);
      assert.match(message, /course\.config\.yml/);
    }
    assert.match(missingCliMessage(undefined), /Open the course project/);
  });
});

describe('helpers: parseEngineRange', () => {
  it('reads the one form the manifest uses', () => {
    assert.deepEqual(parseEngineRange('>=1.9.3 <2.0.0'), {
      min: [1, 9, 3],
      max: [2, 0, 0],
    });
    assert.deepEqual(parseEngineRange('>=0.0.0 <10.20.30'), {
      min: [0, 0, 0],
      max: [10, 20, 30],
    });
  });

  it('refuses everything else, loudly', () => {
    // Not a semver parser: each of these is something a general one would
    // accept or bend into shape, and here each is a manifest mistake.
    const refused = [
      undefined,
      null,
      42,
      '',
      '*',
      '^1.9.3',
      '~1.9.3',
      '1.9.3',
      '>=1.9.3',
      '<2.0.0',
      '>= 1.9.3 < 2.0.0',
      '>=1.9.3  <2.0.0',
      ' >=1.9.3 <2.0.0',
      '>=1.9.3 <2.0.0 ',
      '>=1.9 <2.0.0',
      '>=v1.9.3 <2.0.0',
      '>1.9.3 <2.0.0',
      '>=1.9.3 <=2.0.0',
      '<2.0.0 >=1.9.3',
      '>=1.9.3 <2.0.0 || >=3.0.0',
      '>=1.9.3-beta.1 <2.0.0',
      '1.9.3 - 2.0.0',
    ];
    for (const range of refused) {
      assert.throws(
        () => parseEngineRange(range),
        /is not of the form ">=a\.b\.c <d\.e\.f"/,
        JSON.stringify(range),
      );
    }
  });

  it('refuses a range no version satisfies', () => {
    assert.throws(
      () => parseEngineRange('>=2.0.0 <2.0.0'),
      /admits no version/,
    );
    assert.throws(
      () => parseEngineRange('>=2.0.1 <2.0.0'),
      /admits no version/,
    );
  });
});

describe('helpers: engineCompatibility', () => {
  const range = '>=1.9.3 <2.0.0';

  it('places a version below, inside or above the range', () => {
    assert.equal(engineCompatibility('1.9.2', range), 'older');
    assert.equal(engineCompatibility('0.9.9', range), 'older');
    assert.equal(
      engineCompatibility('1.9.3', range),
      'ok',
      'lower bound included',
    );
    assert.equal(
      engineCompatibility('1.10.0', range),
      'ok',
      'numeric, not text',
    );
    assert.equal(engineCompatibility('1.99.99', range), 'ok');
    assert.equal(
      engineCompatibility('2.0.0', range),
      'newer',
      'upper bound excluded',
    );
    assert.equal(engineCompatibility('12.0.0', range), 'newer');
  });

  it('compares the numeric core and ignores a pre-release suffix', () => {
    assert.deepEqual(parseEngineVersion('2.0.0-beta.1'), [2, 0, 0]);
    assert.equal(engineCompatibility('2.0.0-beta.1', range), 'newer');
    assert.equal(engineCompatibility('1.9.3+build.5', range), 'ok');
  });

  it('answers unknown for a version it cannot read', () => {
    for (const version of [
      undefined,
      '',
      'latest',
      '2',
      '2.0',
      'v2.0.0',
      '2.x.0',
    ]) {
      assert.equal(
        engineCompatibility(version, range),
        'unknown',
        String(version),
      );
    }
  });

  it('throws on a range it cannot read, whatever the version', () => {
    assert.throws(() => engineCompatibility('2.0.0', '^2.0.0'));
  });
});

describe('helpers: installedEngineVersion and engineVersionWarning', () => {
  const range = '>=1.9.3 <2.0.0';
  let root;

  const writeJson = (file, value) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  // Each with the CLI file its layout runs: a version is read only from the
  // engine the runner would start (`resolveEngine`).
  const project = (value) => {
    writeJson(path.join(root, 'package.json'), value);
    writeJson(path.join(root, 'cli', 'index.js'), {});
  };
  const installed = (value) => {
    const engineDir = path.join(root, 'node_modules', 'coursewright');
    writeJson(path.join(engineDir, 'package.json'), {
      bin: { course: 'cli/index.js' },
      ...value,
    });
    writeJson(path.join(engineDir, 'cli', 'index.js'), {});
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'helpers-engine-version-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('reads the installed engine first, then a 1.x project of its own', () => {
    project({ name: 'coursewright', version: '1.9.3' });
    assert.deepEqual(installedEngineVersion(root), {
      version: '1.9.3',
      layout: 'template',
    });
    installed({ name: 'coursewright', version: '2.1.0' });
    assert.deepEqual(installedEngineVersion(root), {
      version: '2.1.0',
      layout: 'installed',
    });
  });

  it('reads nothing from a project package.json under another name', () => {
    project({ name: 'my-course', version: '0.1.0' });
    assert.equal(installedEngineVersion(root), null);
    assert.equal(engineVersionWarning(root, range), null);
    assert.equal(installedEngineVersion(undefined), null);
  });

  it('tells a project below the range to update the project', () => {
    installed({ name: 'coursewright', version: '1.8.0' });
    const installedWarning = engineVersionWarning(root, range);
    assert.match(installedWarning, /engine is 1\.8\.0/);
    assert.match(installedWarning, /needs 1\.9\.3 or later/);
    assert.match(
      installedWarning,
      /Update the project: run `npm install coursewright@latest`/,
    );

    fs.rmSync(path.join(root, 'node_modules'), { recursive: true });
    project({ name: 'coursewright', version: '1.8.0' });
    assert.match(
      engineVersionWarning(root, range),
      /Update the project: this course was made from the 1\.x template, so move it to Coursewright 2 with npx coursewright@2 migrate, as the guide at https:\/\/github\.com\/lars-derichter\/coursewright\/blob\/main\/docs\/migrating-to-2\.md describes, and do not run its update-from-upstream\.sh, /,
    );
  });

  it('tells a project at or above the upper bound to update the extension', () => {
    installed({ name: 'coursewright', version: '2.0.0' });
    const warning = engineVersionWarning(root, range, '1.10.0');
    assert.match(warning, /Update the extension: /);
    assert.match(
      warning,
      /engine is 2\.0\.0, newer than this version of the extension supports \(below 2\.0\.0\)/,
    );
    assert.doesNotMatch(warning, /Update the project/);
  });

  it('names the place the newer extension is in', () => {
    const hint = (own, engine) => {
      installed({ name: 'coursewright', version: engine });
      return engineVersionWarning(root, range, own);
    };
    // A stable one came from a marketplace, which has the update, or from the
    // file on the site, which is then where the next one is. The extension
    // cannot tell which, and a listing is not the repository's to promise, so
    // the one text has to be true of both.
    const stable = hint('1.10.0', '2.0.0');
    assert.match(
      stable,
      /choose Update for Coursewright in the Extensions view, which VS Code does by itself for an extension from a marketplace unless/,
    );
    assert.match(
      stable,
      /If the view offers no update, download the latest coursewright\.vsix from https:\/\/coursewright\.md\/download\/coursewright\.vsix and install it over this one\.$/,
    );
    // A prerelease, which no marketplace takes.
    const prerelease = hint('1.10.0-beta.1', '2.0.0');
    assert.match(prerelease, /this one is a prerelease \(1\.10\.0-beta\.1\)/);
    assert.match(
      prerelease,
      /https:\/\/coursewright\.md\/download\/coursewright\.vsix /,
    );
    assert.doesNotMatch(prerelease, /Extensions view/);
    // A prerelease of the engine: its extension is on its release alone.
    for (const own of ['1.10.0', '1.10.0-beta.1']) {
      const beta = hint(own, '2.0.0-beta.1');
      assert.match(beta, /coursewright\/releases\/tag\/v2\.0\.0-beta\.1\./);
      assert.doesNotMatch(beta, /Extensions view|coursewright\.md/);
    }
  });

  it('says nothing inside the range or when the version is unreadable', () => {
    installed({ name: 'coursewright', version: '1.10.0' });
    assert.equal(engineVersionWarning(root, range), null);
    installed({ name: 'coursewright', version: 'next' });
    assert.equal(engineVersionWarning(root, range), null);
    installed({ name: 'coursewright' });
    assert.equal(engineVersionWarning(root, range), null);
  });

  it('reads the engine the runner starts, not one whose bin is unusable', () => {
    // The runner falls back to the 1.x cli/index.js when the installed
    // engine names no usable bin, so the version is the 1.x one's too.
    project({ name: 'coursewright', version: '1.9.3' });
    writeJson(path.join(root, 'node_modules', 'coursewright', 'package.json'), {
      name: 'coursewright',
      version: '2.1.0',
      bin: { course: 'cli/missing.js' },
    });
    assert.deepEqual(installedEngineVersion(root), {
      version: '1.9.3',
      layout: 'template',
    });
    assert.equal(resolveEngine(root).entry, path.join(root, 'cli', 'index.js'));
  });

  it('reads no version where there is no CLI to run', () => {
    writeJson(path.join(root, 'package.json'), {
      name: 'coursewright',
      version: '1.9.3',
    });
    assert.equal(installedEngineVersion(root), null);
    assert.equal(resolveEngine(root), null);
  });
});

describe('helpers: cliChildEnv', () => {
  it('takes ELECTRON_RUN_AS_NODE out, since the child is plain node', () => {
    // The extension host's process.env carries it (VS Code's bootstrap assigns
    // it at runtime); the author's own node needs nothing of the kind, and a
    // child that kept it would hand it to anything Electron-based it started.
    assert.equal('ELECTRON_RUN_AS_NODE' in cliChildEnv({}), false);
    assert.equal(
      'ELECTRON_RUN_AS_NODE' in cliChildEnv({ ELECTRON_RUN_AS_NODE: '1' }),
      false,
    );
  });

  it('asks the item commands for their result line', () => {
    // cli/result.js prints it only under this variable; the name is pinned to
    // the CLI's own constant so neither side can rename it alone.
    const { RESULT_ENV } = require('../../cli/result');
    assert.equal(cliChildEnv({})[RESULT_ENV], '1');
  });

  it('keeps the rest of the environment and copies rather than mutates', () => {
    // The child needs PATH, HOME and the rest to behave like a hand-run
    // command, and process.env itself must not be edited on the way past.
    const source = {
      PATH: '/usr/bin',
      CANVAS_API_URL: 'https://example.test',
      ELECTRON_RUN_AS_NODE: '1',
    };
    const child = cliChildEnv(source);
    assert.equal(child.PATH, '/usr/bin');
    assert.equal(child.CANVAS_API_URL, 'https://example.test');
    assert.deepStrictEqual(source, {
      PATH: '/usr/bin',
      CANVAS_API_URL: 'https://example.test',
      ELECTRON_RUN_AS_NODE: '1',
    });
  });
});

/**
 * The `node` the background runner starts the CLI with. The editor's own
 * Electron binary used to run it, and VS Code 1.93 bundles Node 20.15, which
 * cannot load the CLI's ESM-only dependencies. A fixture directory stands in
 * for PATH, holding a fake `node` script; `execFile` is a stub that answers
 * `--version` with whatever the test says.
 */
describe('helpers: resolveCliNode', () => {
  let root;
  let binDir;
  let fakeNode;

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-node-'));
    binDir = path.join(root, 'bin');
    fs.mkdirSync(binDir);
    fakeNode = path.join(
      binDir,
      process.platform === 'win32' ? 'node.exe' : 'node',
    );
    fs.writeFileSync(fakeNode, '#!/bin/sh\n', { mode: 0o755 });
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ engines: { node: '>=24.0.0' } }),
    );
    // The 1.x layout's CLI, which makes the package.json above the one whose
    // engines.node counts (`resolveEngine`).
    fs.mkdirSync(path.join(root, 'cli'));
    fs.writeFileSync(path.join(root, 'cli', 'index.js'), '');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** A `child_process` stand-in answering `--version`, recording its calls. */
  function answering(stdout, err = null) {
    const calls = [];
    const childProcess = {
      execFile: (file, args, options, callback) => {
        calls.push({ file, args, options });
        setImmediate(() => callback(err, stdout, ''));
      },
    };
    return { calls, childProcess };
  }

  it("checks against the installed engine's engines.node when there is one", async () => {
    // A project that depends on the engine may declare an older Node, or
    // none; the code that runs is the engine's.
    const engineDir = path.join(root, 'node_modules', 'coursewright');
    fs.mkdirSync(engineDir, { recursive: true });
    fs.writeFileSync(
      path.join(engineDir, 'package.json'),
      JSON.stringify({
        name: 'coursewright',
        bin: { course: 'cli/index.js' },
        engines: { node: '>=26.0.0' },
      }),
    );
    fs.mkdirSync(path.join(engineDir, 'cli'));
    fs.writeFileSync(path.join(engineDir, 'cli', 'index.js'), '');
    const { childProcess } = answering('v24.1.0\n');
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      childProcess,
    });
    assert.equal(result.ok, false);
    assert.match(result.message, /needs 26\.0\.0 or later/);
  });

  it('finds node on PATH and accepts a version the project allows', async () => {
    const { calls, childProcess } = answering('v26.13.0\n');
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      childProcess,
    });

    assert.deepEqual(result, {
      ok: true,
      nodePath: fakeNode,
      version: 'v26.13.0',
    });
    // Run in the workspace, so a version manager's shim answers for the
    // version the project pins.
    assert.equal(calls[0].file, fakeNode);
    assert.deepEqual(calls[0].args, ['--version']);
    assert.equal(calls[0].options.cwd, root);
  });

  it('refuses a node older than engines.node, naming both versions', async () => {
    const { childProcess } = answering('v20.15.1\n');
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      childProcess,
    });

    assert.equal(result.ok, false);
    assert.match(result.message, /v20\.15\.1/);
    assert.match(result.message, /24\.0\.0 or later/);
    assert.match(result.message, /restart VS Code/);
    assert.match(result.message, /coursewright\.nodePath/);
  });

  it('says plainly when there is no node on PATH, and spawns nothing', async () => {
    const { calls, childProcess } = answering('v26.13.0\n');
    const result = await resolveCliNode({
      env: { PATH: path.join(root, 'empty') },
      workspaceRoot: root,
      childProcess,
    });

    assert.equal(result.ok, false);
    assert.match(result.message, /No `node` found on the PATH/);
    assert.deepEqual(calls, []);
  });

  it('reads PATH under the casing Windows gives it', async () => {
    const { childProcess } = answering('v24.0.0\n');
    const result = await resolveCliNode({
      env: { Path: binDir },
      workspaceRoot: root,
      childProcess,
    });
    assert.equal(result.ok, true);
  });

  it('takes coursewright.nodePath over PATH', async () => {
    const other = path.join(root, 'other-node');
    fs.writeFileSync(other, '#!/bin/sh\n', { mode: 0o755 });
    const { calls, childProcess } = answering('v26.0.0\n');
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      configuredPath: other,
      childProcess,
    });

    assert.equal(result.ok, true);
    assert.equal(calls[0].file, other);
  });

  it('refuses a coursewright.nodePath that is not an executable file', async () => {
    const { calls, childProcess } = answering('v26.0.0\n');
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      configuredPath: path.join(root, 'missing'),
      childProcess,
    });

    assert.equal(result.ok, false);
    assert.match(result.message, /coursewright\.nodePath is .*missing/);
    assert.deepEqual(calls, []);
  });

  it('reports a node that cannot say its version', async () => {
    const { childProcess } = answering('', new Error('spawn EACCES'));
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      childProcess,
    });

    assert.equal(result.ok, false);
    assert.match(result.message, /--version failed \(spawn EACCES\)/);
  });

  it('runs any version when engines.node is not a range it can read', async () => {
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({ engines: { node: '^24 || ^26' } }),
    );
    const { childProcess } = answering('v18.0.0\n');
    const result = await resolveCliNode({
      env: { PATH: binDir },
      workspaceRoot: root,
      childProcess,
    });
    assert.equal(result.ok, true);
  });
});

describe('helpers: node version arithmetic', () => {
  it('reads the simple minimum this project writes', () => {
    assert.deepEqual(minimumNodeVersion('>=24.0.0'), [24, 0, 0]);
    assert.deepEqual(minimumNodeVersion('>= 22.12'), [22, 12, 0]);
    assert.equal(minimumNodeVersion('^24'), null);
    assert.equal(minimumNodeVersion(undefined), null);
  });

  it('reads node --version output', () => {
    assert.deepEqual(parseNodeVersion('v26.13.0\n'), [26, 13, 0]);
    assert.equal(parseNodeVersion('garbage'), null);
  });

  it('finds nothing on an empty PATH', () => {
    assert.equal(findNodeOnPath({}), null);
    assert.equal(findNodeOnPath({ PATH: '' }), null);
  });
});

describe('helpers: createSerialQueue', () => {
  /** A promise plus its settle functions, so a task can be held open. */
  const deferred = () => {
    const box = {};
    box.promise = new Promise((resolve, reject) => {
      box.resolve = resolve;
      box.reject = reject;
    });
    return box;
  };

  /** Let every pending microtask and immediate run. */
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  /** Fail loudly instead of hanging the suite when the queue deadlocks. */
  const withTimeout = (promise, message) => {
    let timer;
    const guard = new Promise((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 1000);
    });
    return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
  };

  it('starts the second task only when the first has finished', async () => {
    const queue = createSerialQueue();
    const log = [];
    const first = deferred();
    const second = deferred();

    const a = queue(() => {
      log.push('a:start');
      return first.promise.then(() => log.push('a:end'));
    });
    const b = queue(() => {
      log.push('b:start');
      return second.promise.then(() => log.push('b:end'));
    });

    await tick();
    assert.deepStrictEqual(log, ['a:start'], 'b must not have started');

    first.resolve();
    await a;
    await tick();
    assert.deepStrictEqual(log, ['a:start', 'a:end', 'b:start']);

    second.resolve();
    await b;
    assert.deepStrictEqual(log, ['a:start', 'a:end', 'b:start', 'b:end']);
  });

  it('queues a call arriving while a task is already running', async () => {
    // The case a plain "are we busy?" flag gets wrong. Two commands the author
    // starts seconds apart are exactly the pair that must not overlap: each
    // renumbers a directory and rewrites .canvas-sync.json, and the second
    // would read what the first is halfway through writing.
    const queue = createSerialQueue();
    const log = [];
    const running = deferred();

    const a = queue(() => {
      log.push('a:start');
      return running.promise;
    });
    await tick();

    const b = queue(() => {
      log.push('b:start');
    });
    await tick();
    assert.deepStrictEqual(log, ['a:start'], 'b must wait its turn');

    running.resolve();
    await a;
    await b;
    assert.deepStrictEqual(log, ['a:start', 'b:start']);
  });

  it('runs the tasks in the order they arrived', async () => {
    const queue = createSerialQueue();
    const log = [];
    const results = await Promise.all(
      ['first', 'second', 'third'].map((name) =>
        queue(async () => {
          log.push(name);
          return name;
        }),
      ),
    );
    assert.deepStrictEqual(log, ['first', 'second', 'third']);
    assert.deepStrictEqual(results, ['first', 'second', 'third']);
  });

  it('hands the task result back to the caller', async () => {
    // runCli's true/false is what half the call sites branch on.
    const queue = createSerialQueue();
    assert.equal(await queue(() => true), true);
    assert.equal(await queue(async () => false), false);
  });

  it('lets a failed task through to its own caller without wedging', async () => {
    const queue = createSerialQueue();
    const rejected = queue(() => Promise.reject(new Error('boom')));
    await assert.rejects(rejected, /boom/);

    const thrown = queue(() => {
      throw new Error('thrown');
    });
    await assert.rejects(thrown, /thrown/);

    assert.equal(
      await withTimeout(
        queue(() => 'after'),
        'a failed task wedged the queue: nothing after it ever ran',
      ),
      'after',
      'the queue has to survive a CLI run that blew up',
    );
  });

  it('does not deadlock on a task that queues another and waits for it', async () => {
    // No call site does this today, and a plain promise chain would hang the
    // extension for the rest of the session if one ever did: the inner call
    // waits for the queue to drain, and what the queue is waiting on is the
    // outer call that made it.
    const queue = createSerialQueue();
    const log = [];

    const outer = queue(async () => {
      log.push('outer:start');
      const inner = await queue(() => {
        log.push('inner');
        return 'inner value';
      });
      log.push(`outer:got ${inner}`);
      return 'outer value';
    });

    assert.equal(
      await withTimeout(outer, 'the queue deadlocked on a re-entrant call'),
      'outer value',
    );
    assert.deepStrictEqual(log, [
      'outer:start',
      'inner',
      'outer:got inner value',
    ]);
  });

  it('keeps queueing for everyone else while a re-entrant call runs', async () => {
    // Re-entrancy costs the serialisation guarantee for the nested call only.
    // A command started from the palette in the meantime still waits.
    const queue = createSerialQueue();
    const log = [];
    const held = deferred();

    const outer = queue(async () => {
      log.push('outer:start');
      await queue(() => log.push('nested'));
      await held.promise;
      log.push('outer:end');
    });
    await tick();

    const other = queue(() => log.push('other'));
    await tick();
    assert.deepStrictEqual(log, ['outer:start', 'nested']);

    held.resolve();
    await outer;
    await other;
    assert.deepStrictEqual(log, [
      'outer:start',
      'nested',
      'outer:end',
      'other',
    ]);
  });

  it('queues a call the finished task only seeded', async () => {
    // The escape has to end when the run does. A store is inherited by every
    // async resource started while the task ran, and those outlive it: the
    // timer below is registered inside the run and fires after it, which is
    // exactly the shape of a notification button handler — a Retry on the
    // runner's own error message would be one. Left unscoped, such a call sails
    // past the queue and a second CLI child runs beside whatever is running
    // then. Only a call from a task that is *still going* may skip the queue.
    const queue = createSerialQueue();
    const log = [];
    let seeded;

    await queue(() => {
      log.push('first');
      seeded = new Promise((resolve) => {
        setTimeout(() => resolve(queue(() => log.push('seeded'))), 0);
      });
    });

    const held = deferred();
    const slow = queue(() => {
      log.push('slow:start');
      return held.promise.then(() => log.push('slow:end'));
    });
    // Long enough for a zero-delay timer, which fires on the next turn of the
    // loop; the seeded call has been made by now, and must be waiting.
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.deepStrictEqual(
      log,
      ['first', 'slow:start'],
      'the seeded call jumped the queue and ran beside the slow one',
    );

    held.resolve();
    await slow;
    await seeded;
    assert.deepStrictEqual(log, ['first', 'slow:start', 'slow:end', 'seeded']);
  });
});

describe('helpers: announceIfSlow', () => {
  /** A scheduler with the clock taken out: nothing fires until fire() says so. */
  const manual = () => {
    const windows = [];
    return {
      windows,
      schedule(fn) {
        const entry = { fn, closed: false };
        windows.push(entry);
        return () => {
          entry.closed = true;
        };
      },
      fire() {
        for (const entry of windows) if (!entry.closed) entry.fn();
      },
    };
  };

  const tick = () => new Promise((resolve) => setImmediate(resolve));

  it('says nothing about a run that finished inside the window', async () => {
    const clock = manual();
    let announced = 0;
    announceIfSlow(Promise.resolve(true), () => announced++, clock.schedule);
    await tick();

    clock.fire();
    assert.equal(announced, 0, 'a fast rename must not flash a spinner');
    assert.equal(clock.windows[0].closed, true, 'the window has to be closed');
  });

  it('announces a run still going when the window expires', async () => {
    const clock = manual();
    let announced = 0;
    let finish;
    const work = new Promise((resolve) => {
      finish = resolve;
    });
    announceIfSlow(work, () => announced++, clock.schedule);

    clock.fire();
    assert.equal(announced, 1);

    finish(true);
    await tick();
    assert.equal(announced, 1, 'once, not once per settle path');
  });

  it('closes the window on a failed run too', async () => {
    // The spinner comes down whichever way the run ended, and attaching the
    // rejection handler is also what keeps a failed run from reaching the
    // extension host as an unhandled rejection — which is what this test
    // reports if that handler is ever dropped, since nothing else here
    // catches it.
    const clock = manual();
    let announced = 0;
    announceIfSlow(
      Promise.reject(new Error('the CLI blew up')),
      () => announced++,
      clock.schedule,
    );
    await tick();

    clock.fire();
    assert.equal(announced, 0);
    assert.equal(clock.windows[0].closed, true);
  });
});

describe('helpers: createProgressGate', () => {
  /** A gate with the clock and the indicator taken out. */
  const rig = () => {
    const windows = [];
    const titles = [];
    let live = 0;
    let peak = 0;
    return {
      titles,
      get live() {
        return live;
      },
      get peak() {
        return peak;
      },
      schedule(fn) {
        const window = { fn, closed: false };
        windows.push(window);
        return () => {
          window.closed = true;
        };
      },
      /** Expire every window still open, once each, the way timers fire. */
      fire() {
        for (const window of windows) {
          if (window.closed) continue;
          window.closed = true;
          window.fn();
        }
      },
      show(title) {
        titles.push(title);
        live += 1;
        peak = Math.max(peak, live);
        return () => {
          live -= 1;
        };
      },
    };
  };

  const deferred = () => {
    const box = {};
    box.promise = new Promise((resolve, reject) => {
      box.resolve = resolve;
      box.reject = reject;
    });
    return box;
  };

  const tick = () => new Promise((resolve) => setImmediate(resolve));

  it('opens one indicator for a queue of runs, not one per run', async () => {
    // Ten rows dropped on a module are ten runs, nine of them waiting. Before
    // the gate they opened eight spinners at once and unwound them one at a
    // time.
    const gate = rig();
    const track = createProgressGate(gate.schedule, gate.show);
    const runs = [deferred(), deferred(), deferred(), deferred()];
    runs.forEach((run, i) => track(run.promise, `run ${i}`));

    gate.fire();
    assert.equal(gate.peak, 1, 'one indicator, however many runs are waiting');
    assert.deepStrictEqual(
      gate.titles,
      ['run 0'],
      'titled by whoever opened it',
    );

    for (const run of runs) run.resolve();
    await tick();
    assert.equal(gate.live, 0, 'and it comes down when the last one settles');
  });

  it('holds the indicator until the last run settles, not the first', async () => {
    const gate = rig();
    const track = createProgressGate(gate.schedule, gate.show);
    const first = deferred();
    const last = deferred();
    track(first.promise, 'first');
    track(last.promise, 'last');

    gate.fire();
    assert.equal(gate.live, 1);

    first.resolve();
    await tick();
    assert.equal(gate.live, 1, 'work is still going: the spinner stays');

    last.resolve();
    await tick();
    assert.equal(gate.live, 0);
  });

  it('lets a failed run take the indicator down like any other', async () => {
    // A run can reject — execFile validates its arguments and throws where the
    // run starts. Counting only fulfilment would leave a spinner turning with
    // nothing behind it, for the rest of the session.
    const gate = rig();
    const track = createProgressGate(gate.schedule, gate.show);
    const failing = deferred();
    track(failing.promise, 'failing');
    gate.fire();
    assert.equal(gate.live, 1);

    failing.reject(new Error('spawn threw'));
    await tick();
    assert.equal(gate.live, 0, 'a rejected run has to release the indicator');
    await failing.promise.catch(() => {});
  });

  it('says nothing about runs that finish inside the window', async () => {
    const gate = rig();
    const track = createProgressGate(gate.schedule, gate.show);
    track(Promise.resolve(true), 'quick');
    await tick();

    gate.fire();
    assert.equal(gate.peak, 0, 'a fast rename must not flash a spinner');
  });

  it('opens again for a run that comes after the quiet', async () => {
    const gate = rig();
    const track = createProgressGate(gate.schedule, gate.show);
    const first = deferred();
    track(first.promise, 'first');
    gate.fire();
    first.resolve();
    await tick();
    assert.equal(gate.live, 0);

    const second = deferred();
    track(second.promise, 'second');
    gate.fire();
    assert.equal(gate.live, 1, 'the gate has to rearm');
    assert.deepStrictEqual(gate.titles, ['first', 'second']);
    second.resolve();
    await tick();
    assert.equal(gate.live, 0);
  });
});

describe('helpers: unstartableFolderMessage', () => {
  const { unstartableFolderMessage } = require('../../vscode/helpers');

  // Measured, not modelled: Windows 11 with npm 11.19.1, in projects whose
  // `node_modules\.bin\coursewright.cmd` npm itself wrote, the line the
  // extension types handed to Windows PowerShell 5.1 and to cmd. The launcher
  // reads its own folder with `SET dp0=%~dp0`, without quotes.
  const STOPS_NPM = [
    // "'D' is not recognized as an internal or external command", and node
    // is sent to a `coursewright` beside the project, which is not there.
    ['C:\\Users\\lars\\cwtest\\R&D course (2)', '&'],
    // The same, and `node mark.js` ran, with the project's own `mark.js`.
    ['C:\\Users\\lars\\cwtest\\x&node mark.js&y', '&'],
    ['C:\\Users\\lars\\cwtest\\tail&', '&'],
    // "Cannot find module", in a folder `ab`.
    ['C:\\Users\\lars\\cwtest\\a^b', '^'],
    ['C:\\Users\\lars\\cwtest\\a^b %OS% !x!', '^'],
    // "'coursewright' is not recognized", after a warning of npm's own.
    ['C:\\Users\\lars\\cwtest\\semi;colon, comma = eq', ';'],
  ];
  const STARTS = [
    'C:\\Users\\lars\\cwtest\\plain folder (2)',
    'C:\\Users\\lars\\cwtest\\p %OS% !x! 100% done',
    "C:\\Users\\lars\\cwtest\\tick' `back $env {x} @y #z ~",
    'C:\\Users\\lars\\cwtest\\café 日本 ’q‘',
  ];

  it('says why for a folder npm cannot start a command in on Windows', () => {
    for (const [folder, character] of STOPS_NPM) {
      const message = unstartableFolderMessage(folder, 'win32');
      assert.equal(typeof message, 'string', folder);
      assert.ok(message.includes(folder), 'names the folder');
      assert.ok(
        message.includes(`with ${character} in its path`),
        `${folder}: ${message}`,
      );
      assert.match(message, /on Windows npm cannot start/);
      assert.match(message, /Rename or move the folder/);
    }
    // `%~dp0` is the whole path, so a folder above the project counts.
    assert.match(
      unstartableFolderMessage('D:\\R&D\\courses\\loops', 'win32'),
      /with & in its path/,
    );
  });

  it('has nothing to say of a folder npm starts one in', () => {
    for (const folder of STARTS) {
      assert.equal(unstartableFolderMessage(folder, 'win32'), null, folder);
    }
  });

  it('nor of any folder where npm has no launcher of that kind', () => {
    for (const [folder] of STOPS_NPM) {
      for (const platform of ['darwin', 'linux']) {
        assert.equal(unstartableFolderMessage(folder, platform), null);
      }
    }
    assert.equal(
      unstartableFolderMessage('/home/lars/R&D/a^b;c', 'linux'),
      null,
    );
  });
});
