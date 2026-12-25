/**
 * The one description of what `course.config.yml` may hold is
 * `schemas/course.config.schema.json`, a JSON Schema: an editor reads it while
 * the author types, and this module reads it for the CLI. `readSettings` gives
 * back what of a config fits the schema, and a sentence for whatever does not.
 * `course-config.js` fills in the defaults and looks at no shape itself, so a
 * value the CLI ignores is always one it reports, and the other way round.
 *
 * It reads the keywords in `KEYWORDS` and no other;
 * `test/config/config-schema.test.js` fails on a schema that uses one more, and
 * holds the answers here to those of a standard JSON Schema validator.
 */

const schema = require('../../schemas/course.config.schema.json');

/** The JSON Schema keywords read here, and the ones only an editor shows. */
const KEYWORDS = Object.freeze({
  read: [
    'type',
    'properties',
    'additionalProperties',
    'items',
    'minItems',
    'pattern',
    'not',
    'anyOf',
    'enum',
  ],
  shown: [
    '$schema',
    'title',
    'description',
    'default',
    'examples',
    'errorMessage',
  ],
});

/** How far apart two words are: a letter more, less, other or swapped is 1. */
function distance(a, b) {
  const rows = [Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i += 1) {
    rows.push([i]);
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      rows[i][j] = Math.min(
        rows[i - 1][j] + 1,
        rows[i][j - 1] + 1,
        rows[i - 1][j - 1] + same,
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
  }
  return rows[a.length][b.length];
}

/** The word of `known` that `typed` was probably meant to be, or undefined. */
function closest(typed, known) {
  const word = String(typed).trim().toLowerCase();
  const near = known
    .map((name) => ({ name, far: distance(word, name.toLowerCase()) }))
    .filter(({ far }) => far <= Math.max(1, Math.floor(word.length / 3)))
    .sort((a, b) => a.far - b.far)[0];
  if (near) return near.name;
  return word.length < 3
    ? undefined
    : known.find((name) => name.toLowerCase().startsWith(word));
}

const join = (path, key) => (path ? `${path}.${key}` : key);

/** Every key of the schema with its path, the ones nearest the top first. */
function allKeys() {
  const keys = [];
  let level = [{ node: schema, path: '' }];
  while (level.length > 0) {
    level = level.flatMap(({ node, path }) =>
      Object.entries(node.properties || {}).map(([key, child]) => ({
        key,
        node: child,
        path: join(path, key),
      })),
    );
    keys.push(...level);
  }
  return keys;
}

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/** What a value of these types is, in the author's words. */
function expected(types, value) {
  if (types.includes('object')) return 'expected a mapping of keys';
  if (types.includes('array')) return 'expected a list';
  if (types.includes('boolean')) {
    return typeof value === 'string'
      ? 'expected true or false, without quotes'
      : 'expected true or false';
  }
  // A word YAML reads as something else: `true`, or a date.
  return typeof value !== 'object' || value instanceof Date
    ? 'expected text. Put the value in quotes'
    : 'expected text';
}

/**
 * Read one value against its part of the schema.
 *
 * @returns {{ value: *, problems: Array<{ path: string, message: string }> }}
 *   `value` is undefined for one that is not set (null) or cannot be used; a
 *   mapping or a list keeps the entries that can.
 */
function read(node, value, path, where) {
  const refuse = (why) => ({
    value: undefined,
    problems: [
      { path, message: `${where}: ${why}${why.endsWith('?') ? '' : '.'}` },
    ],
  });

  if (node.anyOf) {
    const fits = node.anyOf.some(
      (branch) => read(branch, value, path, where).problems.length === 0,
    );
    if (fits) return { value: value ?? undefined, problems: [] };
    return read(node.anyOf[0], value, path, where);
  }

  if (node.enum) {
    if (node.enum.includes(value)) return { value, problems: [] };
    const known = node.enum.join(', ');
    if (value === null || typeof value === 'object') {
      return refuse(`expected one of: ${known}`);
    }
    const meant = closest(value, node.enum);
    return refuse(
      `"${value}" is not one of: ${known}` +
        (meant ? `. Did you mean "${meant}"?` : ''),
    );
  }

  const types = [node.type].flat();
  if (!types.includes(typeOf(value)) || value instanceof Date) {
    return refuse(expected(types, value));
  }
  if (value === null) return { value: undefined, problems: [] };

  if (typeof value === 'string') {
    if (node.pattern && !new RegExp(node.pattern).test(value)) {
      return refuse('it is empty');
    }
    if (node.not && new RegExp(node.not.pattern).test(value)) {
      return refuse(
        `"${value.trim()}" is the command that runs this list, so it would ` +
          'start itself again without end. Remove the line',
      );
    }
    return { value, problems: [] };
  }

  if (Array.isArray(value)) {
    if (value.length < (node.minItems || 0)) return refuse('the list is empty');
    const entries = value.map((entry, i) =>
      read(node.items, entry, path, `${where}, entry ${i + 1}`),
    );
    return {
      value: entries.map((e) => e.value).filter((e) => e !== undefined),
      problems: entries.flatMap((e) => e.problems),
    };
  }

  if (typeof value === 'object') {
    const settings = {};
    const problems = [];
    for (const [key, child] of Object.entries(value)) {
      const at = join(path, key);
      if (!Object.hasOwn(node.properties, key)) {
        problems.push({ path: at, message: unknownKey(node, key, at) });
        continue;
      }
      const result = read(node.properties[key], child, at, `"${at}"`);
      if (result.value !== undefined) settings[key] = result.value;
      problems.push(...result.problems);
    }
    return { value: settings, problems };
  }

  return { value, problems: [] };
}

/** What to say about a key the schema does not have at this level. */
function unknownKey(node, key, path) {
  const known = Object.keys(node.properties);
  const near = closest(key, known);
  const meant = near
    ? join(path.slice(0, -key.length - 1), near)
    : allKeys().find((other) => other.key === key.toLowerCase())?.path;
  return (
    `unknown key "${path}". ` +
    (meant
      ? `Did you mean "${meant}"?`
      : `The keys here are: ${known.join(', ')}.`)
  );
}

/**
 * Read the mapping `course.config.yml` holds.
 *
 * @param {object} data - The parsed file.
 * @returns {{ settings: object,
 *   problems: Array<{ path: string, message: string }> }} `settings` holds what
 *   can be used, unset keys left out, values as written. A problem has the path
 *   of its key and a sentence about it that names that path.
 */
function readSettings(data) {
  const { value, problems } = read(schema, data ?? null, '', 'the file');
  return { settings: value || {}, problems };
}

module.exports = { KEYWORDS, readSettings };
