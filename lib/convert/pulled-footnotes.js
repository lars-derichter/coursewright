/**
 * Which brackets in a page from Canvas are a footnote, for the converter of a
 * pull. A push sends a footnote as the text it is typed as: the marker,
 * `Text[^1].`, and the note in a paragraph that starts with its label,
 * `<p>[^1]: A longer note.</p>`, with a second note right under it on the next
 * line of that paragraph, which Canvas's editor makes a space of. Turndown puts
 * a backslash before every bracket in a text, and `\[^1\]` is no footnote.
 *
 * So the text is looked at before turndown writes it, and what is a footnote
 * gets marks in place of its brackets, which turndown leaves alone and
 * `writeMarks` writes as brackets. Characters Unicode sets apart for use within
 * a program: no page holds one, and one that does is left as it is.
 */
const OPEN = '\u{FDD0}';
const CLOSE = '\u{FDD1}';
/** The space before a note that goes on a line of its own. */
const BREAK = '\u{FDD2}';
/** What keeps the character behind a marker text: `[^1]\: yes`. */
const TEXT = '\u{FDD3}';
const MARKS = /[\u{FDD0}-\u{FDD3}]/u;

/** A label as the website's parser has it (`FOOTNOTE_LABEL`), less backslashes. */
const LABEL = /\[(\^[^\s[\]\\]+)\]/g;

/** Where a bracket is code, or is written past turndown's escape as it is. */
const NOT_READ = new Set(
  'CODE PRE SUMMARY CAPTION IFRAME VIDEO AUDIO SCRIPT STYLE'.split(' '),
);

/** A table with any of these in a cell is written as HTML, where no footnote is. */
const KEEPS_TABLE = 'ul, ol, pre, blockquote, hr, h1, h2, h3, h4, h5, h6';

/** The label of a footnote is one in any case. */
const keyOf = (label) => label.toLowerCase().toUpperCase();

/**
 * Every bracketed label in the text of an element, in the order of the page.
 *
 * @param {Element} element
 * @param {object[]} found - Filled with each: its `text` node, the place `at`,
 *   and the `block` it is in, a paragraph or a list item, where a note can start
 *   (`mayDefine`) with the first text of it (`isFirst`), after a space or on the
 *   line below a `<br>`. A line may be wrapped in front of it (`mayWrap`).
 * @param {{block: Element|null, inTable: boolean}} where
 */
function collect(element, found, where) {
  for (const node of element.childNodes) {
    if (node.nodeType === 3) {
      const { block, inTable } = where;
      for (const { 0: all, 1: label, index } of node.data.matchAll(LABEL)) {
        const isStart = node.data.slice(0, index).trim() === '';
        const isFirst = isStart && node === element.firstChild;
        const before = index === 0 ? node.previousSibling : null;
        const isBehindSpace =
          isFirst || node.data[index - 1] === ' ' || before?.nodeName === 'BR';
        const after = node.data[index + all.length];
        found.push({
          node,
          at: index,
          label,
          key: keyOf(label),
          block,
          isFirst,
          mayWrap: isBehindSpace || / $/.test(before?.textContent),
          after,
          mayDefine:
            after === ':' && isBehindSpace && element === block && !inTable,
        });
      }
    } else if (node.nodeType === 1 && !NOT_READ.has(node.nodeName)) {
      const isTable = node.nodeName === 'TABLE';
      if (isTable && node.querySelector(KEEPS_TABLE)) continue;
      collect(node, found, {
        block: /^(?:P|LI)$/.test(node.nodeName) ? node : where.block,
        inTable: where.inTable || isTable,
      });
    }
  }
}

/**
 * The notes of a page by their label: for each the first that starts a paragraph
 * or a list item, and else the first behind a space in one, for a label that a
 * marker elsewhere has. The website shows no other. One that the text of the
 * page does not lead to is no note either: the website would hide it.
 */
function notesAmong(found) {
  const notes = new Map();
  const markers = new Set(
    found.filter((each) => !each.mayDefine).map(({ key }) => key),
  );
  const add = (each) => notes.has(each.key) || notes.set(each.key, each);
  for (const each of found) if (each.mayDefine && each.isFirst) add(each);
  for (const each of found) {
    if (each.mayDefine && markers.has(each.key)) add(each);
  }

  // What each marker stands in: the text of the page, or a note.
  let note = null;
  let block = null;
  const markersIn = new Map([[null, []]]);
  for (const each of found) {
    if (each.block !== block) note = null;
    block = each.block;
    if (notes.get(each.key) === each) {
      note = each.key;
      markersIn.set(note, []);
    } else if (!(each.mayDefine && each.isFirst)) {
      markersIn.get(note).push(each.key);
    }
  }
  const shown = new Set([null]);
  for (const from of shown) {
    for (const key of markersIn.get(from) ?? []) {
      if (notes.has(key)) shown.add(key);
    }
  }
  for (const key of notes.keys()) if (!shown.has(key)) notes.delete(key);
  return notes;
}

/**
 * Put marks in place of the brackets of every footnote under an element.
 *
 * @param {Element} root - What turndown converts, changed in place.
 */
function markFootnotes(root) {
  const { textContent } = root;
  if (!textContent.includes('[^') || MARKS.test(textContent)) return;
  const found = [];
  collect(root, found, { block: null, inTable: false });
  const notes = notesAmong(found);
  // From the end, so that a place in a text is still one.
  for (const each of found.reverse()) {
    const { node, at, label, key, after } = each;
    const note = notes.get(key);
    // A second note with the label is text, which the website would hide.
    if (!note || (note !== each && each.mayDefine && each.isFirst)) continue;
    let before = node.data.slice(0, at);
    let behind = node.data.slice(at + label.length + 2);
    if (note === each) {
      if (!each.isFirst) before = before.replace(/ $/, BREAK);
    } else if (after === '(' || (after === ':' && each.mayWrap)) {
      // `[^1](x)` is a link to a push, and `[^1]: x` a note at the start of the
      // line that a text may be wrapped at.
      behind = TEXT + behind;
    }
    node.data = before + OPEN + label + CLOSE + behind;
  }
}

/** The marks in a text that turndown has escaped, as markdown. */
function writeMarks(markdown) {
  return markdown
    .replaceAll(BREAK, '\n')
    .replaceAll(TEXT, '\\')
    .replaceAll(OPEN, '[')
    .replaceAll(CLOSE, ']');
}

module.exports = { markFootnotes, writeMarks };
