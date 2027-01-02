const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { _inEitherCase: inEitherCase } = require('../../lib/sync/apply');
const { buildReport } = require('../../cli/canvas/report');

/**
 * A preview plays a plan through twice: once as if every locked file on Canvas
 * had other contents than the file here, and once as if it had the same
 * (`foreseeLocks`). A line that only one of the two gives is said with the
 * condition it hangs on.
 *
 * Since a file opens for its published item under new contents too, no course
 * of the tests and no seed of the lock fuzz (1 to 620, nine variants) has such
 * a line: the two plays agree. So the fork is held here by itself, on what
 * the plays would hand over, or a change that made them differ again would
 * meet code that nothing had run.
 */

const REF = '01-start/_files/course.docx';
const ITEM = '01-start/02-word.md';
const play = (lists = {}) => ({
  unlocked: [],
  leftLocked: [],
  leftOpen: [],
  besideRenamed: [],
  wentOver: [],
  madePlace: [],
  namedBack: [],
  keptBeside: [],
  writtenOver: [],
  otherFolder: [],
  opened: [],
  hadLocked: new Map(),
  marked: [],
  ...lists,
});

describe('what the two plays of a preview say', () => {
  it('is said once where they agree', () => {
    const line = { ref: REF, fileId: 7001, pages: [] };
    const both = inEitherCase(
      play({ unlocked: [line] }),
      play({ unlocked: [line] }),
    );
    assert.deepEqual(both.unlocked, [line]);
  });

  it('hangs on the contents where one of them says it alone', () => {
    const left = { ref: REF, fileId: 7001, closes: ITEM, pages: [] };
    const opened = { ref: REF, fileId: 7001, itemPath: ITEM, pages: [] };
    const both = inEitherCase(
      play({ leftLocked: [left] }),
      play({ opened: [opened] }),
    );
    assert.deepEqual(both.leftLocked, [{ ...left, maybe: 'others' }]);
    assert.deepEqual(both.opened, [{ ...opened, maybe: 'same' }]);
  });

  it('is one line for a file that the contents go over in one of them', () => {
    const left = { ref: REF, fileId: 7001, closes: ITEM, pages: [] };
    const both = inEitherCase(
      // The id is of the new file there, and no reason for a second line.
      play({ leftLocked: [{ ...left, fileId: null, wentOver: true }] }),
      play({ leftLocked: [left] }),
    );
    assert.deepEqual(both.leftLocked, [
      { ...left, fileId: null, wentOver: 'maybe' },
    ]);
  });

  it('counts a wrapper that either play marks only where both do', () => {
    const marks = (itemPath) => ({ type: 'publish-local-item', itemPath });
    const both = inEitherCase(
      play({ marked: [marks(ITEM), marks('01-start/03-other.md')] }),
      play({ marked: [marks(ITEM)] }),
    );
    assert.deepEqual(both.marked, [marks(ITEM)]);
  });

  it('keeps who had a file locked from both', () => {
    const both = inEitherCase(
      play({ hadLocked: new Map([['7001', [ITEM]]]) }),
      play({ hadLocked: new Map([['7002', [ITEM]]]) }),
    );
    assert.deepEqual([...both.hadLocked.keys()].sort(), ['7001', '7002']);
  });
});

describe('a line of a preview that hangs on the contents of a locked file', () => {
  // A report of the planner with nothing in it.
  const NOTHING = {
    actions: [],
    conflicts: [],
    skipped: [],
    adopted: [],
    orphans: { canvas: [], local: [] },
    decisions: [],
    unrecognised: [],
    nothingBehind: [],
    ordering: [],
    pending: { conflicts: [], order: [], renames: [], losses: [], outside: [] },
    collision: null,
    withheld: [],
    unsettled: [],
    unpublished: [],
    sharedFiles: [],
  };
  const linesOf = (options) => buildReport(NOTHING, options).join('\n');

  it('says which contents, in every section that can have one', () => {
    for (const [maybe, said] of [
      ['others', ', if that file has other contents than here'],
      ['same', ', if that file has the contents of here already'],
    ]) {
      const file = { ref: REF, fileId: 7001, pages: [], maybe };
      assert.ok(
        linesOf({ wouldUnlock: [file] }).includes(`  - ${REF}${said}\n`),
        maybe,
      );
      assert.ok(
        linesOf({ wouldOpen: [{ ...file, itemPath: ITEM }] }).includes(
          `  - ${REF} (Canvas file 7001); ${ITEM} opens it${said}\n`,
        ),
        maybe,
      );
      assert.ok(
        linesOf({
          wouldLeaveLocked: [{ ...file, closes: ITEM }],
        }).includes(`${ITEM} would be on it${said}\n`),
        maybe,
      );
    }
  });

  it('says it of the contents alone when the file stays locked either way', () => {
    const printed = linesOf({
      wouldLeaveLocked: [
        { ref: REF, fileId: 7001, pages: [], closes: ITEM, wentOver: 'maybe' },
      ],
    });
    assert.match(printed, /would go over it if it has others\n/);
    assert.doesNotMatch(printed, /if that file has/);
  });

  it('has no condition on a line that both plays give', () => {
    const printed = linesOf({
      wouldUnlock: [{ ref: REF, fileId: 7001, pages: [] }],
    });
    assert.ok(printed.includes(`  - ${REF}\n`), printed);
    assert.doesNotMatch(printed, /if that file has/);
  });
});
