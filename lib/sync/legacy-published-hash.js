const {
  canvasPayload,
  hashPayload,
  markdownPayload,
} = require('./fingerprint');
const { hashText } = require('../project/hash');

/**
 * Upgrade code: delete this file and its registration line in
 * `lib/sync/gather.js` from version 2.2.0 on. Nothing else may require it
 * (`test/sync/legacy-published-hash.test.js` holds that).
 *
 * Up to 2.0.0-beta.1 the publish state was content. The `canvas_hash` and the
 * `canvas_markdown_hash` of an assignment and a discussion covered `published`,
 * and the `local_hash` of a markdown file covered its `published:` line. Now
 * neither does. This gives the hashes such a release would have recorded for
 * what is there today, so that a row that holds one reads as unchanged and gains
 * the new hash. The same `local_hash` covered an empty frontmatter block and an
 * empty first line, which count for nothing now, and is the one a later release
 * recorded for a file with either and no key.
 *
 * Without this module the first run after an update reads every assignment and
 * every discussion as changed on Canvas, and every file with the key as changed
 * here. Nothing is lost by it: a pull writes the same assignments again and a
 * push sends the same files again, once.
 */

const TYPES = new Set(['assignment', 'discussion']);

/**
 * @param {{item: object, content: object}} sources
 * @param {string} canvasType
 * @returns {{canvas: string[], markdown: string[]}} Every hash the content
 *   could have been recorded under: which publish state it had then is not
 *   known, so there is one for each.
 */
function canvas(sources, canvasType) {
  if (!TYPES.has(canvasType) || !sources.content) {
    return { canvas: [], markdown: [] };
  }
  const under = (payload) =>
    [true, false, null].map((published) =>
      hashPayload({ ...payload, published }),
    );
  return {
    canvas: under(canvasPayload(sources, canvasType)),
    markdown: under(markdownPayload(sources, canvasType).payload),
  };
}

module.exports = { canvas, textHash: hashText };
