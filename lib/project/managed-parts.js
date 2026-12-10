const { decideFile, hashContent } = require('./managed-files');

/**
 * Parts of files the engine keeps current in a project, inside files the author
 * writes as well: a block between two marker lines (the engine's lines of a
 * `.gitignore`, its section of an `AGENTS.md`), and members of a JSON object
 * (the engine's `scripts` in a `package.json`). Everything outside the part is
 * the author's and is never changed.
 *
 * A part is decided the way a whole file is: by the hash of what ships, of
 * what the project holds and of what a manifest recorded writing,
 * through `decideFile` in `managed-files.js`. So an edited part is kept, a
 * part the author removed stays removed, and `force` overrides both. What
 * differs is what reads the hashes and what applies the decision, which is
 * this file. Like `managed-files.js`, it knows nothing of which files these
 * are: `cli/upgrade.js` names them.
 */

// --- Blocks --------------------------------------------------------------------

/**
 * A marker line: a comment, `#` or `<!--`, whose text starts with
 * `coursewright:begin` or `coursewright:end`. Anything after that on the line
 * is a note to the reader and is not compared.
 */
const MARKER = /^\s*(?:#|<!--)\s*coursewright:(begin|end)\b/;

/**
 * Where the block sits in a text.
 *
 * @param {string} text
 * @returns {{ state: 'block', begin: number, end: number, inner: string }
 *   | { state: 'none' }
 *   | { state: 'damaged', reason: string }} `begin` and `end` are the line
 *   numbers (from 0) of the two marker lines, `inner` the lines between them.
 */
function findBlock(text) {
  const lines = splitLines(text);
  const begins = [];
  const ends = [];
  lines.forEach((line, index) => {
    const match = MARKER.exec(line);
    if (match) (match[1] === 'begin' ? begins : ends).push(index);
  });
  if (begins.length === 0 && ends.length === 0) return { state: 'none' };
  if (begins.length !== 1 || ends.length !== 1) {
    const count = (n, what) => `${n} ${what} marker${n === 1 ? '' : 's'}`;
    return {
      state: 'damaged',
      reason: `it has ${count(begins.length, 'coursewright:begin')} and ${count(ends.length, 'coursewright:end')}, where one of each belongs`,
    };
  }
  if (ends[0] < begins[0]) {
    return {
      state: 'damaged',
      reason: 'its coursewright:end marker comes before coursewright:begin',
    };
  }
  return {
    state: 'block',
    begin: begins[0],
    end: ends[0],
    inner: lines.slice(begins[0] + 1, ends[0]).join('\n'),
  };
}

/** A text's lines, without their line endings or the empty one after the last. */
function splitLines(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/**
 * A text's lines, each with the line ending it has; the last one has none
 * when the text does not end in one. The same lines `splitLines` gives, so a
 * line number from `findBlock` names the same line in both.
 */
function rawLines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/g) || [];
}

/** The line ending a text uses: CRLF when its first line ends in one. */
function eolOf(text) {
  return /^[^\n]*\r\n/.test(text) ? '\r\n' : '\n';
}

/** The hash of a block's lines between its markers. */
function hashBlock(inner) {
  return hashContent(inner);
}

/**
 * What the project holds for a block, as `planBlock` reads it.
 *
 * @param {'file'|'missing'|'other'} entry - What `entryAt` found at the file.
 * @param {string} [text] - The file's text, when it is a file.
 * @returns {{ kind: 'missing' }|{ kind: 'not-a-file' }|{ kind: 'none' }
 *   |{ kind: 'damaged', reason: string }|{ kind: 'block', hash: string }}
 */
function projectBlock(entry, text) {
  if (entry === 'missing') return { kind: 'missing' };
  if (entry === 'other') return { kind: 'not-a-file' };
  const found = findBlock(text);
  if (found.state === 'none') return { kind: 'none' };
  if (found.state === 'damaged') {
    return { kind: 'damaged', reason: found.reason };
  }
  return { kind: 'block', hash: hashBlock(found.inner) };
}

/**
 * The decision for one block.
 *
 * `status` is a `decideFile` status, or one of three of its own:
 * - `no-block`: the file is there with no markers, and nothing says the
 *   engine ever wrote a block into it: a file from before blocks, or one the
 *   author wrote whole. Left alone and reported; `force` appends the block.
 * - `damaged`: one marker without the other, two of one, or the end before
 *   the beginning. Left alone and reported, `force` or not: which lines are
 *   whose cannot be told.
 * - `not-a-file`: a folder or a link where the file goes, or a link on the
 *   way to it. Never read or written.
 *
 * A file the project does not have is written whole, from the shipped file,
 * when nothing was recorded (`missing`), and stays out when the manifest says
 * the engine wrote its block once (`removed-locally`). A file whose markers
 * the author deleted, block and all, after the engine recorded it, is
 * `removed-locally` as well.
 *
 * `mode` says how a `write` is carried out: `create` the whole file, `replace`
 * the block in place, `append` it at the end; a `delete` removes the block.
 *
 * @param {object} input
 * @param {string} [input.source] - Hash of the shipped block; undefined when
 *   the engine no longer ships it.
 * @param {ReturnType<typeof projectBlock>} input.project
 * @param {string} [input.recorded]
 * @param {boolean} [input.force]
 * @returns {{ status: string, op: 'write'|'delete'|'none', mode?: string, record: string|undefined, reason?: string }}
 */
function planBlock({ source, project, recorded, force = false }) {
  if (project.kind === 'not-a-file') {
    return { status: 'not-a-file', op: 'none', record: recorded };
  }
  if (project.kind === 'damaged') {
    return {
      status: 'damaged',
      op: 'none',
      record: recorded,
      reason: project.reason,
    };
  }
  if (project.kind === 'missing') {
    const decision = decideFile({ source, recorded, force });
    return decision.op === 'write' ? { ...decision, mode: 'create' } : decision;
  }
  if (project.kind === 'none') {
    if (source === undefined) {
      return { status: 'removed', op: 'none', record: undefined };
    }
    const status = recorded === undefined ? 'no-block' : 'removed-locally';
    return force
      ? { status, op: 'write', mode: 'append', record: source }
      : { status, op: 'none', record: recorded };
  }
  const decision = decideFile({
    source,
    project: project.hash,
    recorded,
    force,
  });
  if (decision.op === 'write') return { ...decision, mode: 'replace' };
  return decision;
}

/**
 * The text of a file once a planned block change is applied. Every byte
 * outside the block stays as it is: the lines before and after it keep their
 * own line endings, and a file that did not end in a newline still does not.
 * The block's own lines take the line ending of the file's first line.
 *
 * @param {string} text - The file as the project holds it.
 * @param {string} sourceText - The shipped file, whose block (markers
 *   included) goes in.
 * @param {'replace'|'append'|'remove'} mode
 * @returns {string}
 */
function applyBlock(text, sourceText, mode) {
  const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
  const body = text.slice(bom.length);
  const eol = eolOf(body);
  const shipped = findBlock(sourceText);
  const span =
    shipped.state === 'block'
      ? splitLines(sourceText).slice(shipped.begin, shipped.end + 1)
      : [];
  if (mode === 'append') {
    if (span.length === 0) return text;
    let head = body;
    if (head !== '') {
      if (!head.endsWith('\n')) head += eol;
      const lines = splitLines(head);
      if (lines[lines.length - 1].trim() !== '') head += eol;
    }
    return `${bom}${head}${span.join(eol)}${eol}`;
  }
  const found = findBlock(body);
  if (found.state !== 'block') return text;
  const raw = rawLines(body);
  const before = raw.slice(0, found.begin);
  const after = raw.slice(found.end + 1);
  let out;
  if (mode === 'replace') {
    // The end marker's own line ending, or none where the file ends on it.
    const ending = /\r?\n$/.exec(raw[found.end]);
    out = `${before.join('')}${span.join(eol)}${ending ? ending[0] : ''}${after.join('')}`;
  } else {
    // Two blank lines that met where the block was become one.
    if (
      before.length &&
      before[before.length - 1].trim() === '' &&
      (after.length === 0 || after[0].trim() === '')
    ) {
      before.pop();
    }
    out = before.join('') + after.join('');
  }
  return out === '' ? '' : bom + out;
}

// --- Members of a JSON object --------------------------------------------------

/**
 * The plan for the members of one JSON object the engine ships values for,
 * such as the `scripts` of a `package.json`, one `decideFile` per member, by
 * the hash of its value. A member the engine never shipped or recorded is the
 * author's, is in no input, and is never touched.
 *
 * @param {object} input
 * @param {Object<string,string>} input.source - Name to value, what ships.
 * @param {Object<string,*>} input.project - Name to value, what the project
 *   holds.
 * @param {Object<string,string>} input.recorded - Name to hash, from the
 *   manifest.
 * @param {boolean} [input.force]
 * @returns {{ entries: { key: string, status: string, op: string, record: string|undefined }[], records: Object<string,string> }}
 */
function planMembers({ source, project, recorded, force = false }) {
  const hash = (value) =>
    hashContent(typeof value === 'string' ? value : JSON.stringify(value));
  const keys = [...new Set([...Object.keys(source), ...Object.keys(recorded)])];
  const entries = keys.map((key) => ({
    key,
    ...decideFile({
      source: has(source, key) ? hash(source[key]) : undefined,
      project: has(project, key) ? hash(project[key]) : undefined,
      recorded: has(recorded, key) ? recorded[key] : undefined,
      force,
    }),
  }));
  const records = {};
  for (const entry of entries) {
    if (entry.record !== undefined) records[entry.key] = entry.record;
  }
  return { entries, records };
}

/**
 * An object with the planned member changes applied: a written member takes
 * the shipped value where it stands, a new one goes in after the nearest
 * member that comes before it in the shipped object, or else before the
 * nearest that comes after it, or else at the end, and a deleted one goes.
 * Every other member keeps its value and its place.
 *
 * @param {Object<string,*>} project
 * @param {Object<string,*>} source
 * @param {{ key: string, op: string }[]} entries
 * @returns {Object<string,*>} A new object.
 */
function applyMembers(project, source, entries) {
  const writes = new Set(
    entries.filter((e) => e.op === 'write').map((e) => e.key),
  );
  const deletes = new Set(
    entries.filter((e) => e.op === 'delete').map((e) => e.key),
  );
  const order = Object.keys(project).filter((key) => !deletes.has(key));
  const shippedOrder = Object.keys(source);
  for (const key of shippedOrder) {
    if (!writes.has(key) || order.includes(key)) continue;
    const at = shippedOrder.indexOf(key);
    const before = shippedOrder
      .slice(0, at)
      .reverse()
      .find((name) => order.includes(name));
    const after = shippedOrder
      .slice(at + 1)
      .find((name) => order.includes(name));
    if (before !== undefined) order.splice(order.indexOf(before) + 1, 0, key);
    else if (after !== undefined) order.splice(order.indexOf(after), 0, key);
    else order.push(key);
  }
  // Through `fromEntries`, which defines each member: assigning one named
  // `__proto__` would set the object's prototype and lose the member.
  return Object.fromEntries(
    order.map((key) => [key, writes.has(key) ? source[key] : project[key]]),
  );
}

/**
 * A JSON text written back the way it was read: its indentation (two spaces,
 * four, or a tab, from its first indented line), its line ending, whether it
 * ended in one, and the byte-order mark an editor put before it. For a
 * `package.json` that Prettier formatted, the result is what Prettier makes of
 * it as well, because Prettier formats that file as `JSON.stringify` does.
 *
 * @param {string} original
 * @param {*} data
 * @returns {string}
 */
function stringifyLike(original, data) {
  const indentMatch = /\n([ \t]+)\S/.exec(original);
  const indent = indentMatch ? indentMatch[1] : 2;
  const eol = eolOf(original);
  const finalNewline = /\n$/.test(original) || original === '';
  const bom = original.startsWith('\uFEFF') ? '\uFEFF' : '';
  let text = JSON.stringify(data, null, indent);
  if (eol === '\r\n') text = text.replace(/\n/g, '\r\n');
  return `${bom}${text}${finalNewline ? eol : ''}`;
}

function has(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

module.exports = {
  applyBlock,
  applyMembers,
  findBlock,
  hashBlock,
  planBlock,
  planMembers,
  projectBlock,
  stringifyLike,
};
