/**
 * The publish state of an item and of a module as the course's own files say
 * it: the `published` key of a markdown item's frontmatter, and
 * `customProps.published` in a folder's `_category_.json`
 * (`lib/project/category-file.js`).
 */

/**
 * What a `published` value says: true, false, or null for a key that is not
 * there. Anything but the two booleans is no answer, so it reads as absent.
 *
 * @param {object} [data] - Parsed frontmatter, or the `customProps`.
 * @returns {boolean|null}
 */
function publishedValue(data) {
  const value = data ? data.published : undefined;
  return typeof value === 'boolean' ? value : null;
}

module.exports = { publishedValue };
