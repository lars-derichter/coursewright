const yaml = require('js-yaml');

/**
 * What a YAML file an author writes says, or null when it says nothing. A file
 * that is empty or holds comments alone has no YAML document in it, and
 * `yaml.load` throws on that ("expected a document, but the input is empty"):
 * no mistake of the author's, who may have put a `#` before every line.
 *
 * @param {string} text
 * @returns {*}
 * @throws {yaml.YAMLException} For a mistake in it.
 */
function loadYaml(text) {
  return yaml.loadAll(text).length === 0 ? null : yaml.load(text);
}

module.exports = { loadYaml };
