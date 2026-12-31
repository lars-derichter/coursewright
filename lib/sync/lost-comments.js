const fs = require('fs');
const path = require('path');

const { commentsIn } = require('../export/mask');
const { parseFrontmatter } = require('../convert/frontmatter');

/** The items whose text is on Canvas. The body of any other stays here. */
const HAS_TEXT = new Set(['page', 'assignment', 'discussion']);

/**
 * How many comments of `<!-- … -->` a text holds, as the website reads them: one
 * in code is an example and does not count (`commentsIn`).
 *
 * A list item, a quote or a footnote with nothing but comments in it comes back
 * as one part, which says neither that there are more in it nor how many. All
 * that is in such a part between two comments is blanks and markers, so there
 * are as many as there are ends, and one more where the last has none.
 */
function countComments(text) {
  return commentsIn(text).reduce((sum, { from, to, isBlock }) => {
    if (!isBlock) return sum + 1;
    const ends = text.slice(from, to).split('-->');
    return sum + ends.length - 1 + (ends.at(-1).includes('<!--') ? 1 : 0);
  }, 0);
}

/**
 * The comments that go from the files here when the text on Canvas is written
 * over them: Canvas stores none, so none comes back. Asked before the write, and
 * the same for a run and its preview. A file that changes in between is not
 * written over (`stillAsRead` in `lib/sync/apply.js`), and one that cannot be
 * read is named by what cannot read it.
 *
 * @param {object[]} actions - Those of a plan that write here.
 * @param {string} courseDir
 * @returns {Map<string, number>} How many, by the path of the item. An item
 *   without a comment is not in it.
 */
function commentsToLose(actions, courseDir) {
  const found = new Map();
  for (const { type, canvasType, itemPath, keepsText } of actions) {
    if (type !== 'update-local-item' || !HAS_TEXT.has(canvasType)) continue;
    // Canvas holds the text that is here, so none is written over it.
    if (keepsText) continue;
    let text;
    try {
      text = fs.readFileSync(path.join(courseDir, itemPath), 'utf8');
      text = parseFrontmatter(text, itemPath).content;
    } catch {
      continue;
    }
    const count = countComments(text);
    if (count > 0) found.set(itemPath, count);
  }
  return found;
}

module.exports = { commentsToLose, countComments };
