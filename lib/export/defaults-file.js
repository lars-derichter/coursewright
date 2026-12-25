const fs = require('fs');
const yaml = require('js-yaml');

const isMapping = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * What a `defaults.yml` says that the exporter has an answer of its own to.
 *
 * Everything else in the file is between the author and pandoc, and so is a
 * file that cannot be read: pandoc says what is wrong with it, and stops.
 *
 * @param {string} file - Absolute path.
 * @returns {{ reader: string|null, overruled: string[],
 *   variables: Record<string, unknown> }}
 *   `reader` is the line that names one, `from: markdown`, as a message quotes
 *   it; null when the file names none, or the dialect the pages are in.
 *   `overruled` are the lines that name a format or a file to write, which the
 *   command decides.
 */
function readDefaults(file) {
  let data;
  try {
    data = yaml.load(fs.readFileSync(file, 'utf8'));
  } catch {
    data = null;
  }
  if (!isMapping(data)) return { reader: null, overruled: [], variables: {} };
  const key = ['from', 'reader'].find((name) => data[name] !== undefined);
  return {
    reader: key && data[key] !== 'gfm' ? `${key}: ${data[key]}` : null,
    overruled: ['to', 'writer', 'output-file']
      .filter((name) => data[name] !== undefined)
      .map((name) => `${name}: ${data[name]}`),
    variables: isMapping(data.variables) ? data.variables : {},
  };
}

module.exports = { readDefaults };
