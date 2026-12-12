const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  applyBlock,
  applyMembers,
  findBlock,
  hashBlock,
  planBlock,
  planMembers,
  projectBlock,
  stringifyLike,
} = require('../../lib/project/managed-parts');

const BEGIN = '# coursewright:begin: kept current';
const END = '# coursewright:end';

const block = (...inner) => [BEGIN, ...inner, END].join('\n');

describe('findBlock', () => {
  it('finds the lines between the two markers', () => {
    const found = findBlock(`mine\n${block('a', 'b')}\nmore\n`);
    assert.equal(found.state, 'block');
    assert.equal(found.begin, 1);
    assert.equal(found.end, 4);
    assert.equal(found.inner, 'a\nb');
  });

  it('reads markdown comment markers too, and ignores the note after them', () => {
    const text = [
      '# Title',
      '<!-- coursewright:begin: npx coursewright upgrade keeps this current -->',
      'x',
      '<!-- coursewright:end -->',
    ].join('\n');
    assert.equal(findBlock(text).inner, 'x');
  });

  it('reads a file without markers as having no block', () => {
    assert.deepEqual(findBlock('node_modules/\n'), { state: 'none' });
  });

  it('calls one marker alone, two of one, or the end first damaged', () => {
    for (const text of [
      `${BEGIN}\nx\n`,
      `x\n${END}\n`,
      `${block('a')}\n${block('b')}\n`,
      `${END}\nx\n${BEGIN}\n`,
    ]) {
      const found = findBlock(text);
      assert.equal(found.state, 'damaged', text);
      assert.match(found.reason, /coursewright:/);
    }
  });

  it('does not take a marker word in the middle of a line for a marker', () => {
    assert.equal(
      findBlock('see coursewright:begin in the docs\n').state,
      'none',
    );
  });
});

describe('hashBlock', () => {
  it('reads a CRLF or BOM copy of a block as the same block', () => {
    const lf = findBlock(`${block('a', 'b')}\n`).inner;
    const crlf = findBlock(
      `\uFEFF${block('a', 'b').replace(/\n/g, '\r\n')}\r\n`,
    ).inner;
    assert.equal(hashBlock(crlf), hashBlock(lf));
  });
});

describe('planBlock', () => {
  const SHIPPED = hashBlock('new');
  const EARLIER = hashBlock('old');
  const EDITED = hashBlock('mine');
  const at = (hash) => ({ kind: 'block', hash });

  const rows = [
    {
      name: 'no file, no record: the whole file is written',
      input: { source: SHIPPED, project: { kind: 'missing' } },
      want: { status: 'missing', op: 'write', mode: 'create', record: SHIPPED },
    },
    {
      name: 'no file, recorded: removed on purpose, left out',
      input: {
        source: SHIPPED,
        project: { kind: 'missing' },
        recorded: EARLIER,
      },
      want: { status: 'removed-locally', op: 'none', record: EARLIER },
    },
    {
      name: 'the block as an earlier release wrote it: replaced',
      input: { source: SHIPPED, project: at(EARLIER), recorded: EARLIER },
      want: {
        status: 'outdated',
        op: 'write',
        mode: 'replace',
        record: SHIPPED,
      },
    },
    {
      name: 'an edited block: kept',
      input: { source: SHIPPED, project: at(EDITED), recorded: EARLIER },
      want: { status: 'edited', op: 'none', record: EARLIER },
    },
    {
      name: 'an edited block under force: replaced',
      input: {
        source: SHIPPED,
        project: at(EDITED),
        recorded: EARLIER,
        force: true,
      },
      want: { status: 'edited', op: 'write', mode: 'replace', record: SHIPPED },
    },
    {
      name: 'no markers, nothing recorded: left alone',
      input: { source: SHIPPED, project: { kind: 'none' } },
      want: { status: 'no-block', op: 'none', record: undefined },
    },
    {
      name: 'no markers, nothing recorded, force: appended',
      input: { source: SHIPPED, project: { kind: 'none' }, force: true },
      want: {
        status: 'no-block',
        op: 'write',
        mode: 'append',
        record: SHIPPED,
      },
    },
    {
      name: 'markers deleted after a record: removed on purpose',
      input: { source: SHIPPED, project: { kind: 'none' }, recorded: EARLIER },
      want: { status: 'removed-locally', op: 'none', record: EARLIER },
    },
    {
      name: 'damaged: left alone, force or not',
      input: {
        source: SHIPPED,
        project: { kind: 'damaged', reason: 'r' },
        recorded: EARLIER,
        force: true,
      },
      want: { status: 'damaged', op: 'none', record: EARLIER, reason: 'r' },
    },
    {
      name: 'a link where the file goes: never touched',
      input: { source: SHIPPED, project: { kind: 'not-a-file' }, force: true },
      want: { status: 'not-a-file', op: 'none', record: undefined },
    },
    {
      name: 'no longer shipped and untouched: removed from the file',
      input: { project: at(EARLIER), recorded: EARLIER },
      want: { status: 'removed', op: 'delete', record: undefined },
    },
  ];
  for (const { name, input, want } of rows) {
    it(name, () => assert.deepEqual(planBlock(input), want));
  }

  it('reads the project through projectBlock', () => {
    assert.deepEqual(projectBlock('missing'), { kind: 'missing' });
    assert.deepEqual(projectBlock('other'), { kind: 'not-a-file' });
    assert.deepEqual(projectBlock('file', 'x\n'), { kind: 'none' });
    assert.deepEqual(projectBlock('file', `${block('a')}\n`), {
      kind: 'block',
      hash: hashBlock('a'),
    });
  });
});

describe('applyBlock', () => {
  const shipped = `${block('new 1', 'new 2')}\n`;

  it('replaces the block and nothing around it', () => {
    const text = `mine 1\n\n${block('old')}\n\nmine 2\n`;
    assert.equal(
      applyBlock(text, shipped, 'replace'),
      `mine 1\n\n${block('new 1', 'new 2')}\n\nmine 2\n`,
    );
  });

  it("keeps the file's CRLF line endings and its BOM", () => {
    const text = `\uFEFFmine\r\n${block('old').replace(/\n/g, '\r\n')}\r\n`;
    assert.equal(
      applyBlock(text, shipped, 'replace'),
      `\uFEFFmine\r\n${block('new 1', 'new 2').replace(/\n/g, '\r\n')}\r\n`,
    );
  });

  it('changes no byte outside the block', () => {
    // A file that does not end in a newline, and one whose lines do not all
    // end the same way: both are the author's, before the block and after it.
    assert.equal(
      applyBlock(`mine 1\n${block('old')}\nmine 2`, shipped, 'replace'),
      `mine 1\n${block('new 1', 'new 2')}\nmine 2`,
    );
    assert.equal(
      applyBlock(`mine 1\n${block('old')}`, shipped, 'replace'),
      `mine 1\n${block('new 1', 'new 2')}`,
    );
    assert.equal(
      applyBlock(
        `mine 1\n${block('old')}\nmine 2\r\nmine 3`,
        shipped,
        'replace',
      ),
      `mine 1\n${block('new 1', 'new 2')}\nmine 2\r\nmine 3`,
    );
    assert.equal(
      applyBlock(`mine 1\r\n${block('old')}\nmine 2\n`, shipped, 'replace'),
      `mine 1\r\n${block('new 1', 'new 2').replace(/\n/g, '\r\n')}\nmine 2\n`,
    );
    assert.equal(
      applyBlock(`mine 1\n\n${block('old')}\n\nmine 2`, '', 'remove'),
      'mine 1\n\nmine 2',
    );
  });

  it('appends after a blank line', () => {
    assert.equal(
      applyBlock('mine\n', shipped, 'append'),
      `mine\n\n${block('new 1', 'new 2')}\n`,
    );
    assert.equal(
      applyBlock('mine', shipped, 'append'),
      `mine\n\n${block('new 1', 'new 2')}\n`,
    );
    assert.equal(
      applyBlock('mine\n\n', shipped, 'append'),
      `mine\n\n${block('new 1', 'new 2')}\n`,
    );
    assert.equal(applyBlock('', shipped, 'append'), shipped);
  });

  it('removes the block, and one of the blank lines that met', () => {
    assert.equal(
      applyBlock(`a\n\n${block('old')}\n\nb\n`, '', 'remove'),
      'a\n\nb\n',
    );
  });
});

describe('planMembers and applyMembers', () => {
  const recordOf = (value) => hashBlock(value);

  it('adds, updates and removes what it shipped, and nothing else', () => {
    const source = {
      start: 'course preview',
      build: 'course build v2',
      fresh: 'course new',
    };
    const project = {
      mine: 'echo mine',
      start: 'course preview',
      build: 'course build v1',
      gone: 'course gone',
      edited: 'course edited by me',
    };
    const recorded = {
      start: recordOf('course preview'),
      build: recordOf('course build v1'),
      gone: recordOf('course gone'),
      edited: recordOf('course edited'),
    };
    const plan = planMembers({ source, project, recorded });
    const byKey = Object.fromEntries(plan.entries.map((e) => [e.key, e]));
    assert.equal(byKey.start.status, 'current');
    assert.equal(byKey.build.status, 'outdated');
    assert.equal(byKey.fresh.status, 'missing');
    assert.equal(byKey.gone.status, 'removed');
    assert.equal(byKey.gone.op, 'delete');
    assert.equal(byKey.edited.status, 'removed-edited');
    assert.equal(byKey.edited.op, 'none');
    assert.equal(byKey.mine, undefined, "the author's own script is no entry");

    const applied = applyMembers(project, source, plan.entries);
    assert.deepEqual(Object.keys(applied), [
      'mine',
      'start',
      'build',
      'fresh',
      'edited',
    ]);
    assert.equal(applied.build, 'course build v2');
    assert.equal(applied.edited, 'course edited by me');
    assert.equal(applied.mine, 'echo mine');
  });

  it('puts a new member before the next shipped one, or else at the end', () => {
    const source = { first: 'a', second: 'b' };
    const project = { mine: 'x', second: 'b' };
    const plan = planMembers({ source, project, recorded: {} });
    assert.deepEqual(Object.keys(applyMembers(project, source, plan.entries)), [
      'mine',
      'first',
      'second',
    ]);
    const alone = { mine: 'x' };
    const fresh = planMembers({ source, project: alone, recorded: {} });
    assert.deepEqual(Object.keys(applyMembers(alone, source, fresh.entries)), [
      'mine',
      'first',
      'second',
    ]);
  });

  it("keeps a member of the author's own whatever it is called", () => {
    // `__proto__` is an ordinary key in JSON, and assigning it is not.
    const project = JSON.parse('{"__proto__": "echo proto", "build": "old"}');
    const source = { build: 'new' };
    const plan = planMembers({
      source,
      project,
      recorded: { build: recordOf('old') },
    });
    assert.equal(
      JSON.stringify(applyMembers(project, source, plan.entries)),
      '{"__proto__":"echo proto","build":"new"}',
    );
  });

  it('leaves out a member the author deleted, until force', () => {
    const source = { build: 'course build' };
    const recorded = { build: recordOf('course build') };
    const kept = planMembers({ source, project: {}, recorded });
    assert.equal(kept.entries[0].status, 'removed-locally');
    assert.equal(kept.entries[0].op, 'none');
    const forced = planMembers({ source, project: {}, recorded, force: true });
    assert.equal(forced.entries[0].op, 'write');
  });
});

describe('stringifyLike', () => {
  it('keeps two spaces, four spaces or a tab, and the final newline', () => {
    const data = { a: { b: 1 } };
    assert.equal(
      stringifyLike('{\n  "x": 1\n}\n', data),
      '{\n  "a": {\n    "b": 1\n  }\n}\n',
    );
    assert.equal(
      stringifyLike('{\n    "x": 1\n}', data),
      '{\n    "a": {\n        "b": 1\n    }\n}',
    );
    assert.equal(
      stringifyLike('{\n\t"x": 1\n}\n', data),
      '{\n\t"a": {\n\t\t"b": 1\n\t}\n}\n',
    );
  });

  it('keeps CRLF line endings', () => {
    assert.equal(
      stringifyLike('{\r\n  "x": 1\r\n}\r\n', { a: 1 }),
      '{\r\n  "a": 1\r\n}\r\n',
    );
  });

  it('keeps a byte-order mark', () => {
    assert.equal(
      stringifyLike('\uFEFF{\n  "x": 1\n}\n', { a: 1 }),
      '\uFEFF{\n  "a": 1\n}\n',
    );
  });
});
