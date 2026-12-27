const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const isMapping = (value) =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const FORMAT_AND_FILE =
  'the format of an export and the file it goes to are what `-f` and `-o` say';
const READER =
  'a page is GitHub Flavored Markdown in an export, as it is on the website ' +
  'and on Canvas';
const ARGUMENTS =
  'the exporter hands pandoc the page, the filters and the file to write as ' +
  'arguments';
const BODY =
  'the text of the document goes to a template by that name, so give yours ' +
  'another';

/**
 * What a `defaults.yml` may not say, because the exporter has the only answer
 * that works: the key, or two of them for one inside another, and what holds
 * instead. The list in docs/customisation.md is this one.
 *
 * Pandoc takes some of these all the same, and the export then breaks or is
 * not what it says it is: with `template:` a Word document stops,
 * `ignore-args:` leaves an empty one, and a file of `input-files:` comes before
 * the page, whose first lines are the exporter's metadata and are then printed
 * as text. Others lose to the exporter's arguments without a word.
 *
 * A third entry says which values of the key: every one, without it.
 */
const IGNORED = [
  [['from'], READER],
  [['reader'], READER],
  [['to'], FORMAT_AND_FILE],
  [['writer'], FORMAT_AND_FILE],
  [['output-file'], FORMAT_AND_FILE],
  [
    ['template'],
    'the template of a PDF is `template.typ` in `sources/export-style/`, or ' +
      'what `--template` names, and a Word document has none',
  ],
  [
    ['reference-doc'],
    'the styles of a Word document are those of `reference.docx` in ' +
      '`sources/export-style/`, or of what `--reference-doc` names',
  ],
  [['pdf-engine'], 'Typst makes the PDF'],
  [['ignore-args'], ARGUMENTS],
  [['dump-args'], ARGUMENTS],
  [['input-files'], ARGUMENTS],
  [['input-file'], ARGUMENTS],
  [
    ['strip-comments'],
    'no comment of a page is in an export, and the exporter marks a `\\~` ' +
      'with one of its own',
  ],
  [
    ['metadata', 'page-images'],
    "the list of a page's images goes to the exporter's filter by that name, " +
      'so give yours another',
  ],
  // Metadata reaches a template as a variable does.
  [['metadata', 'body'], BODY],
  [['variables', 'body'], BODY],
  // A folder of the author's own is theirs to name.
  [
    ['data-dir'],
    'pandoc never comes back from a `data-dir:` with `${USERDATA}` in it, ' +
      'which stands for the very folder the line sets',
    (value) => typeof value === 'string' && value.includes('${USERDATA}'),
  ],
];

/**
 * The variables of IGNORED: names no `--var` may have either, since a variable
 * from the command line reaches the template as one of the file does.
 */
const RESERVED_VARIABLES = IGNORED.filter(
  ([keys]) => keys[0] === 'variables',
).map(([keys]) => keys[1]);

/** A line of the file as a message quotes it, `to: html`. */
function lineOf(keys, value) {
  const text = isMapping(value) || Array.isArray(value);
  return `${keys.join(': ')}: ${text ? JSON.stringify(value) : value}`;
}

/** `${.}` in a path is the folder of the file, and the copy is elsewhere. */
function withFolder(value, folder) {
  if (typeof value === 'string') return value.replaceAll('${.}', () => folder);
  if (Array.isArray(value)) return value.map((one) => withFolder(one, folder));
  if (!isMapping(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, one]) => [key, withFolder(one, folder)]),
  );
}

/**
 * What a `defaults.yml` says that the exporter has an answer of its own to.
 *
 * Everything else in the file is between the author and pandoc, and so is a
 * file that cannot be read: pandoc says what is wrong with it, and stops.
 *
 * @param {string} file - Absolute path.
 * @returns {{ ignored: {line: string, reason: string}[], rest: string|null,
 *   variables: Record<string, unknown> }}
 *   `ignored` are the lines of IGNORED the file has, as a message quotes them.
 *   `rest` is the file without them, for pandoc to read in its place; null when
 *   it has none and can go to pandoc as it is.
 */
function readDefaults(file) {
  let data;
  try {
    // The schema pandoc reads YAML by: `yes` is a word there.
    data = yaml.load(fs.readFileSync(file, 'utf8'), {
      schema: yaml.CORE_SCHEMA,
    });
  } catch {
    data = null;
  }
  if (!isMapping(data)) return { ignored: [], rest: null, variables: {} };

  const ignored = [];
  for (const [keys, reason, isIgnored] of IGNORED) {
    const last = keys.at(-1);
    const holder = keys.length === 1 ? data : data[keys[0]];
    if (!isMapping(holder) || holder[last] === undefined) continue;
    if (isIgnored && !isIgnored(holder[last])) continue;
    // What the exporter says itself.
    if (reason === READER && holder[last] === 'gfm') continue;
    ignored.push({ line: lineOf(keys, holder[last]), reason });
    delete holder[last];
  }
  const { metadata, variables, ...paths } = data;
  const rest = {
    ...withFolder(paths, path.dirname(file).split(path.sep).join('/')),
    metadata,
    variables,
  };
  return {
    ignored,
    // JSON, which is YAML too.
    rest: ignored.length > 0 ? JSON.stringify(rest) : null,
    variables: isMapping(variables) ? variables : {},
  };
}

module.exports = { IGNORED, RESERVED_VARIABLES, readDefaults };
