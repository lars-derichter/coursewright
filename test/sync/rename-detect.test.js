const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { detectRenames } = require('../../lib/sync/rename-detect');

/**
 * A base row as the sync state holds it, with only the fields rename detection
 * reads spelled out. `title` is optional on purpose — rows written before this
 * version store none, and the fallback to the Canvas title is a case worth
 * being able to build.
 */
function baseRow(itemPath, overrides = {}) {
  return {
    itemPath,
    row: {
      canvas_type: 'page',
      canvas_id: 1234,
      module_item_id: 5678,
      local_hash: 'hash-welcome',
      ...overrides,
    },
  };
}

/** An item as the working tree holds it. */
function localItem(itemPath, overrides = {}) {
  return {
    itemPath,
    title: 'Welcome',
    localHash: 'hash-welcome',
    ...overrides,
  };
}

/** Just the moves, as `from -> to (confidence)` strings, for readable asserts. */
function moves(result) {
  return result.renames.map((r) => `${r.from} -> ${r.to} (${r.confidence})`);
}

describe('detectRenames, step 1: identical content', () => {
  it('re-keys a plain rename inside one module', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [localItem('01-intro/01-hello.md')],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (exact)',
    ]);
    assert.deepEqual(result.unmatchedBase, []);
    assert.deepEqual(result.unmatchedLocal, []);
  });

  it('follows a renumber', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [localItem('01-intro/03-welcome.md')],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/03-welcome.md (exact)',
    ]);
  });

  it('follows a file dragged into another module', () => {
    // The hash is strong enough to cross a directory, and this is the case the
    // per-module signature could not express at all.
    const result = detectRenames({
      base: [baseRow('01-intro/02-setup.md', { local_hash: 'hash-setup' })],
      local: [
        localItem('02-basics/01-setup.md', {
          title: 'Setup',
          localHash: 'hash-setup',
        }),
      ],
    });

    assert.deepEqual(moves(result), [
      '01-intro/02-setup.md -> 02-basics/01-setup.md (exact)',
    ]);
  });

  it('leaves a path that still has its file alone', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [
        localItem('01-intro/01-welcome.md'),
        localItem('01-intro/09-copy.md'),
      ],
    });

    assert.deepEqual(moves(result), []);
    assert.deepEqual(
      result.unmatchedLocal,
      ['01-intro/09-copy.md'],
      'a second file with the same content is a new item, not a rename of one ' +
        'that never moved',
    );
  });

  it('ignores a row whose stored hash is missing', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { local_hash: undefined })],
      local: [localItem('01-intro/01-hello.md', { localHash: undefined })],
    });

    assert.deepEqual(
      moves(result),
      [],
      'two unknowns are not a match; matching them would be matching on silence',
    );
    assert.deepEqual(result.unmatchedBase, ['01-intro/01-welcome.md']);
    assert.deepEqual(result.unmatchedLocal, ['01-intro/01-hello.md']);
  });

  it('matches several renames in one pass', () => {
    const result = detectRenames({
      base: [
        baseRow('01-intro/01-welcome.md', { local_hash: 'hash-a' }),
        baseRow('01-intro/02-setup.md', { local_hash: 'hash-b' }),
      ],
      local: [
        localItem('01-intro/01-hello.md', { localHash: 'hash-a' }),
        localItem('01-intro/02-install.md', { localHash: 'hash-b' }),
      ],
    });

    assert.equal(result.renames.length, 2);
    assert.deepEqual(result.unmatchedBase, []);
    assert.deepEqual(result.unmatchedLocal, []);
  });

  it('reads a Windows path as the POSIX key it is stored under', () => {
    const result = detectRenames({
      base: [baseRow('01-intro\\01-welcome.md')],
      local: [localItem('01-intro\\01-hello.md')],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (exact)',
    ]);
  });
});

describe('detectRenames, step 2: an edited file in a folder that moved', () => {
  const header = (itemPath) =>
    baseRow(itemPath, {
      canvas_type: 'sub_header',
      title: 'Theory',
      local_hash: 'hash-theory',
    });
  const headerHere = (itemPath) =>
    localItem(itemPath, {
      canvasType: 'sub_header',
      title: 'Theory',
      localHash: 'hash-theory',
    });
  // `a2` is the file that was `a`, edited: its title is still that of `a`.
  const titleOf = (hash) => `Title of ${hash[0]}`;
  const file = (itemPath, hash) =>
    baseRow(itemPath, { local_hash: hash, title: titleOf(hash) });
  const fileHere = (itemPath, hash, overrides) =>
    localItem(itemPath, {
      canvasType: 'page',
      title: titleOf(hash),
      localHash: hash,
      ...overrides,
    });

  it('follows an edited file in a renamed subfolder', () => {
    const result = detectRenames({
      base: [
        header('01-intro/02-theory'),
        file('01-intro/02-theory/01-a.md', 'a'),
      ],
      local: [
        headerHere('01-intro/03-theory'),
        fileHere('01-intro/03-theory/01-a.md', 'a2'),
      ],
    });
    assert.deepEqual(moves(result), [
      '01-intro/02-theory -> 01-intro/03-theory (exact)',
      '01-intro/02-theory/01-a.md -> 01-intro/03-theory/01-a.md (exact)',
    ]);
  });

  it('follows one in a module and in a subfolder of it, both renamed', () => {
    const result = detectRenames({
      base: [
        file('01-start/01-a.md', 'a'),
        file('01-start/02-b.md', 'b'),
        header('01-start/03-theory'),
        file('01-start/03-theory/01-c.md', 'c'),
      ],
      local: [
        fileHere('01-begin/01-a.md', 'a'),
        fileHere('01-begin/02-b.md', 'b2'),
        headerHere('01-begin/03-chapter'),
        fileHere('01-begin/03-chapter/01-c.md', 'c2'),
      ],
    });
    assert.deepEqual(result.unmatchedBase, []);
    assert.deepEqual(result.unmatchedLocal, []);
  });

  it('goes by the title on Canvas where the row has none', () => {
    const { title: _none, ...row } = file('01-old/02-b.md', 'b').row;
    const result = detectRenames({
      base: [
        file('01-old/01-a.md', 'a'),
        { itemPath: '01-old/02-b.md', row: { ...row, module_item_id: 2 } },
      ],
      local: [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2'),
      ],
      canvas: [{ moduleItemId: 2, title: 'Title of b' }],
    });
    assert.deepEqual(result.unmatchedBase, []);
  });

  it('follows a subfolder under a new title, whose files say where it went', () => {
    const label = { title: 'Practice', localHash: 'hash-practice' };
    const result = detectRenames({
      base: [
        file('01-old/01-a.md', 'a'),
        header('01-old/02-theory'),
        file('01-old/02-theory/01-c.md', 'c'),
      ],
      local: [
        fileHere('02-new/01-a.md', 'a'),
        { ...headerHere('02-new/02-theory'), ...label },
        fileHere('02-new/02-theory/01-c.md', 'c'),
      ],
    });
    assert.deepEqual(result.unmatchedBase, []);
  });

  for (const [what, base, local] of [
    [
      'the header alone is in another module, which may be a new "Theory"',
      [header('01-intro/02-theory'), file('01-intro/02-theory/01-a.md', 'a')],
      [
        headerHere('05-later/02-theory'),
        fileHere('05-later/02-theory/01-a.md', 'a2'),
      ],
    ],
    [
      'the course knew the folder it would have moved to',
      [
        file('01-old/01-a.md', 'a'),
        file('01-old/02-b.md', 'b'),
        file('02-new/03-c.md', 'c'),
      ],
      [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2'),
        fileHere('02-new/03-c.md', 'c'),
      ],
    ],
    [
      'something is left in the folder',
      [
        file('01-old/01-a.md', 'a'),
        file('01-old/02-b.md', 'b'),
        file('01-old/03-c.md', 'c'),
      ],
      [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2'),
        fileHere('01-old/03-c.md', 'c'),
      ],
    ],
    [
      'the files of the folder went to two others',
      [
        file('01-old/01-a.md', 'a'),
        file('01-old/02-b.md', 'b'),
        file('01-old/03-c.md', 'c'),
      ],
      [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2'),
        fileHere('03-more/03-c.md', 'c'),
      ],
    ],
    [
      'the file there is of another type',
      [file('01-old/01-a.md', 'a'), file('01-old/02-b.md', 'b')],
      [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2', { canvasType: 'assignment' }),
      ],
    ],
  ]) {
    it(`does not where ${what}`, () => {
      const result = detectRenames({ base, local });
      assert.equal(result.unmatchedBase.length, 1);
      assert.equal(result.unmatchedLocal.length, 1);
    });
  }

  // The file with a new title, or another one under the name of a deleted one:
  // nothing in a row tells the two apart, so neither is taken for granted.
  for (const [what, base, local] of [
    [
      'the file there has another title',
      [file('01-old/01-a.md', 'a'), file('01-old/02-b.md', 'b')],
      [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2', { title: 'Something else' }),
      ],
    ],
    [
      'nothing says what the title was',
      [
        file('01-old/01-a.md', 'a'),
        baseRow('01-old/02-b.md', { local_hash: 'b' }),
      ],
      [fileHere('02-new/01-a.md', 'a'), fileHere('02-new/02-b.md', 'b2')],
    ],
  ]) {
    it(`asks where ${what}`, () => {
      const result = detectRenames({ base, local });
      assert.deepEqual(result.renames, [
        { from: '01-old/01-a.md', to: '02-new/01-a.md', confidence: 'exact' },
        {
          from: '01-old/02-b.md',
          to: '02-new/02-b.md',
          confidence: 'probable',
          movedFolder: true,
        },
      ]);
      assert.deepEqual(result.unmatchedBase, []);
      assert.deepEqual(result.unmatchedLocal, []);
    });
  }

  it('lists what it asks about behind every rename it is sure of', () => {
    const result = detectRenames({
      base: [
        file('01-old/01-a.md', 'a'),
        file('01-old/02-b.md', 'b'),
        file('03-else/01-c.md', 'c'),
      ],
      local: [
        fileHere('02-new/01-a.md', 'a'),
        fileHere('02-new/02-b.md', 'b2', { title: 'Something else' }),
        fileHere('03-else/02-c.md', 'c'),
      ],
    });
    assert.deepEqual(
      result.renames.map(({ confidence }) => confidence),
      ['exact', 'exact', 'probable'],
    );
  });
});

describe('detectRenames, step 2: a question a run could not ask', () => {
  // The run followed the rest of the folder, so the folder is known where it is
  // now and nothing in it reads as moved.
  const asked = (itemPath, hash, type = 'page') =>
    baseRow(itemPath, {
      local_hash: hash,
      title: 'Before',
      canvas_type: type,
      rename_asked: true,
    });
  const known = (itemPath) => baseRow(itemPath, { local_hash: itemPath });
  const here = (itemPath) => localItem(itemPath, { localHash: itemPath });
  const added = (itemPath, type = 'page') =>
    localItem(itemPath, {
      canvasType: type,
      title: 'After',
      localHash: `new ${itemPath}`,
    });

  it('is asked again while the one file of that name has no row', () => {
    const result = detectRenames({
      base: [known('02-new/01-a.md'), asked('01-old/02-b.md', 'b')],
      local: [here('02-new/01-a.md'), added('02-new/02-b.md')],
    });
    assert.deepEqual(result.renames, [
      {
        from: '01-old/02-b.md',
        to: '02-new/02-b.md',
        confidence: 'probable',
        movedFolder: true,
      },
    ]);
  });

  for (const [what, base, local] of [
    [
      'the row never had the question',
      [known('02-new/01-a.md'), baseRow('01-old/02-b.md', { title: 'Before' })],
      [here('02-new/01-a.md'), added('02-new/02-b.md')],
    ],
    [
      'the file is of another type',
      [asked('01-old/02-b.md', 'b')],
      [added('02-new/02-b.md', 'assignment')],
    ],
    [
      'two files have that name',
      [asked('01-old/02-b.md', 'b')],
      [added('02-new/02-b.md'), added('03-other/02-b.md')],
    ],
    [
      'two rows with the question have that name',
      [asked('01-old/02-b.md', 'b'), asked('04-gone/02-b.md', 'c')],
      [added('02-new/02-b.md')],
    ],
    [
      'the file has a row',
      [asked('01-old/02-b.md', 'b'), known('02-new/02-b.md')],
      [here('02-new/02-b.md')],
    ],
    ['the file is gone', [asked('01-old/02-b.md', 'b')], []],
  ]) {
    it(`is not where ${what}`, () => {
      assert.deepEqual(detectRenames({ base, local }).renames, []);
    });
  }

  it('gives way to the file with the bytes the row has', () => {
    const result = detectRenames({
      base: [asked('01-old/02-b.md', 'b')],
      local: [
        added('02-new/02-b.md'),
        localItem('03-other/05-b.md', { localHash: 'b' }),
      ],
    });
    assert.deepEqual(moves(result), [
      '01-old/02-b.md -> 03-other/05-b.md (exact)',
    ]);
  });
});

describe('detectRenames, step 3: renamed and edited', () => {
  it('reports a same-directory, same-title match as probable', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { title: 'Welcome' })],
      local: [localItem('01-intro/01-hello.md', { localHash: 'hash-edited' })],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (probable)',
    ]);
    assert.deepEqual(result.unmatchedBase, []);
    assert.deepEqual(result.unmatchedLocal, []);
  });

  it('falls back to the Canvas title when the row stores none', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [localItem('01-intro/01-hello.md', { localHash: 'hash-edited' })],
      canvas: [
        {
          moduleItemId: 5678,
          canvasType: 'page',
          canvasId: 1234,
          title: 'Welcome',
        },
      ],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (probable)',
    ]);
  });

  it('finds the Canvas title through the content id as well', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { module_item_id: null })],
      local: [localItem('01-intro/01-hello.md', { localHash: 'hash-edited' })],
      canvas: [{ canvasType: 'page', canvasId: 1234, title: 'Welcome' }],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (probable)',
    ]);
  });

  it('will not cross a directory on a title alone', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/09-summary.md', { title: 'Summary' })],
      local: [
        localItem('02-basics/09-summary.md', {
          title: 'Summary',
          localHash: 'hash-edited',
        }),
      ],
    });

    assert.deepEqual(
      moves(result),
      [],
      'every module has a Summary; a title is not evidence of a move',
    );
    assert.deepEqual(result.unmatchedBase, ['01-intro/09-summary.md']);
    assert.deepEqual(result.unmatchedLocal, ['02-basics/09-summary.md']);
  });

  it('will not match two rows that both name no title', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [
        localItem('01-intro/01-hello.md', {
          title: undefined,
          localHash: 'hash-edited',
        }),
      ],
    });

    assert.deepEqual(moves(result), []);
  });

  it('treats a blank title as no title', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { title: '   ' })],
      local: [
        localItem('01-intro/01-hello.md', {
          title: '',
          localHash: 'hash-edited',
        }),
      ],
    });

    assert.deepEqual(moves(result), []);
  });

  it('compares titles trimmed', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { title: 'Welcome ' })],
      local: [
        localItem('01-intro/01-hello.md', {
          title: ' Welcome',
          localHash: 'hash-edited',
        }),
      ],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (probable)',
    ]);
  });

  it('prefers the hash match and leaves the title match for the leftovers', () => {
    const result = detectRenames({
      base: [
        baseRow('01-intro/01-welcome.md', {
          title: 'Welcome',
          local_hash: 'hash-a',
        }),
        baseRow('01-intro/02-setup.md', {
          title: 'Setup',
          local_hash: 'hash-b',
        }),
      ],
      local: [
        localItem('01-intro/01-hello.md', {
          title: 'Welcome',
          localHash: 'hash-a',
        }),
        localItem('01-intro/02-install.md', {
          title: 'Setup',
          localHash: 'hash-edited',
        }),
      ],
    });

    assert.deepEqual(moves(result), [
      '01-intro/01-welcome.md -> 01-intro/01-hello.md (exact)',
      '01-intro/02-setup.md -> 01-intro/02-install.md (probable)',
    ]);
  });
});

describe('detectRenames, step 3: titles that differ only in Unicode form', () => {
  it('follows each to the file with its own form', () => {
    const composed = { title: 'Caf\u00e9' };
    const split = { title: 'Cafe\u0301' };
    const result = detectRenames({
      base: [
        baseRow('01-intro/01-one.md', { ...composed, local_hash: 'a' }),
        baseRow('01-intro/02-two.md', { ...split, local_hash: 'b' }),
      ],
      local: [
        localItem('01-intro/03-three.md', { ...split, localHash: 'c' }),
        localItem('01-intro/04-four.md', { ...composed, localHash: 'd' }),
      ],
    });

    assert.deepEqual(moves(result), [
      '01-intro/02-two.md -> 01-intro/03-three.md (probable)',
      '01-intro/01-one.md -> 01-intro/04-four.md (probable)',
    ]);
  });
});

describe('detectRenames, step 4: genuine adds and deletes', () => {
  it('reports an unrelated delete and create as exactly that', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { title: 'Welcome' })],
      local: [
        localItem('01-intro/05-loops.md', {
          title: 'Loops',
          localHash: 'hash-loops',
        }),
      ],
    });

    assert.deepEqual(moves(result), []);
    assert.deepEqual(result.unmatchedBase, ['01-intro/01-welcome.md']);
    assert.deepEqual(result.unmatchedLocal, ['01-intro/05-loops.md']);
  });

  it('reports a pure deletion', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [],
    });

    assert.deepEqual(result.unmatchedBase, ['01-intro/01-welcome.md']);
    assert.deepEqual(result.unmatchedLocal, []);
  });

  it('reports a pure addition', () => {
    const result = detectRenames({
      base: [],
      local: [localItem('01-intro/01-welcome.md')],
    });

    assert.deepEqual(result.unmatchedBase, []);
    assert.deepEqual(result.unmatchedLocal, ['01-intro/01-welcome.md']);
  });

  it('says nothing about a course where nothing moved', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [localItem('01-intro/01-welcome.md')],
    });

    assert.deepEqual(result, {
      renames: [],
      unmatchedBase: [],
      unmatchedLocal: [],
    });
  });

  it('copes with being handed nothing at all', () => {
    assert.deepEqual(detectRenames(), {
      renames: [],
      unmatchedBase: [],
      unmatchedLocal: [],
    });
    assert.deepEqual(detectRenames({}), {
      renames: [],
      unmatchedBase: [],
      unmatchedLocal: [],
    });
  });
});

describe('detectRenames refuses ambiguity', () => {
  it('matches nothing when two untracked files share a hash', () => {
    // Two files with identical content genuinely are indistinguishable.
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md')],
      local: [
        localItem('01-intro/01-hello.md'),
        localItem('01-intro/02-hello-again.md'),
      ],
    });

    assert.deepEqual(moves(result), []);
    assert.deepEqual(result.unmatchedBase, ['01-intro/01-welcome.md']);
    assert.deepEqual(result.unmatchedLocal, [
      '01-intro/01-hello.md',
      '01-intro/02-hello-again.md',
    ]);
  });

  it('matches nothing when two base rows share a hash', () => {
    const result = detectRenames({
      base: [
        baseRow('01-intro/01-welcome.md'),
        baseRow('01-intro/02-welcome-copy.md', { canvas_id: 1235 }),
      ],
      local: [localItem('01-intro/01-hello.md')],
    });

    assert.deepEqual(moves(result), []);
    assert.deepEqual(result.unmatchedBase, [
      '01-intro/01-welcome.md',
      '01-intro/02-welcome-copy.md',
    ]);
    assert.deepEqual(result.unmatchedLocal, ['01-intro/01-hello.md']);
  });

  it('matches nothing when two untracked files share a directory and title', () => {
    const result = detectRenames({
      base: [baseRow('01-intro/01-welcome.md', { title: 'Welcome' })],
      local: [
        localItem('01-intro/01-hello.md', { localHash: 'hash-x' }),
        localItem('01-intro/02-hi.md', { localHash: 'hash-y' }),
      ],
    });

    assert.deepEqual(moves(result), []);
  });

  it('matches nothing when two base rows share a directory and title', () => {
    const result = detectRenames({
      base: [
        baseRow('01-intro/01-welcome.md', { title: 'Welcome' }),
        baseRow('01-intro/02-welcome-again.md', {
          title: 'Welcome',
          canvas_id: 1235,
          local_hash: 'hash-other',
        }),
      ],
      local: [localItem('01-intro/01-hello.md', { localHash: 'hash-edited' })],
    });

    assert.deepEqual(moves(result), []);
    assert.deepEqual(result.unmatchedLocal, ['01-intro/01-hello.md']);
  });

  it('still matches the unambiguous pair beside an ambiguous one', () => {
    const result = detectRenames({
      base: [
        baseRow('01-intro/01-welcome.md', { local_hash: 'hash-dup' }),
        baseRow('01-intro/02-copy.md', { local_hash: 'hash-dup' }),
        baseRow('01-intro/03-setup.md', { local_hash: 'hash-setup' }),
      ],
      local: [
        localItem('01-intro/01-hello.md', { localHash: 'hash-dup' }),
        localItem('01-intro/02-hello-copy.md', { localHash: 'hash-dup' }),
        localItem('01-intro/03-install.md', { localHash: 'hash-setup' }),
      ],
    });

    assert.deepEqual(moves(result), [
      '01-intro/03-setup.md -> 01-intro/03-install.md (exact)',
    ]);
    assert.deepEqual(result.unmatchedBase, [
      '01-intro/01-welcome.md',
      '01-intro/02-copy.md',
    ]);
    assert.deepEqual(result.unmatchedLocal, [
      '01-intro/01-hello.md',
      '01-intro/02-hello-copy.md',
    ]);
  });
});
