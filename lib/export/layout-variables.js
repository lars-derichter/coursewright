const { RefusalError } = require('../errors');

/**
 * The two layout variables whose documented value is not what the Typst
 * template takes, from `--var` or from the `variables:` of a course's own
 * defaults.yml.
 *
 * `template.typ` writes `margin` out as a Typst dictionary, key by key, as
 * pandoc's own template does, so a plain `2cm` gave it no keys and stopped the
 * PDF on a syntax error. And Typst knows US paper by names of its own
 * (`us-letter`), in lower case only. Both are settled here rather than in the
 * template, because a course may hold a copy of the template in
 * `sources/export-style/`, which no update reaches.
 */

const LENGTH = /^(\d+(?:\.\d+)?|\.\d+)\s*(mm|cm|in|pt|em)$/;

/** Paper names people type, and Typst's name for each. */
const PAPER_ALIASES = {
  letter: 'us-letter',
  legal: 'us-legal',
  tabloid: 'us-tabloid',
  ledger: 'us-ledger',
  executive: 'us-executive',
  statement: 'us-statement',
};

/**
 * Names Typst may know: `a0` to `a11`, and its families, `iso-b5` or
 * `presentation-16-9`. Typst grows the families from release to release, so a
 * name in one of them is left for the installed Typst to accept, or to refuse
 * with the list of what it has.
 */
const PAPER_NAME =
  /^(?:a(?:\d|1[01])|(?:iso|din|sis|ansi|arch|jis|sac|asia|jp|cn|eu|fr|uk|us|newspaper|presentation)-\S+)$/;

/**
 * A margin on all four sides, as the template's dictionary.
 *
 * @param {string} value
 * @param {string} given - The value as the author gave it, for the refusal.
 */
function marginDictionary(value, given) {
  const length = LENGTH.exec(value.trim().toLowerCase());
  if (!length) {
    throw new RefusalError(
      `${given} is not a length. Give one number with a unit, ` +
        'mm, cm, in, pt or em, which goes on all four sides: ' +
        '`--var margin=2cm` or `--var margin=0.75in`. Margins that differ ' +
        'per side go in the `margin:` of a template.typ of your own.',
    );
  }
  return { rest: `${length[1]}${length[2]}` };
}

/** Typst's name for a paper size; `given` as for `marginDictionary`. */
function paperName(value, given) {
  // `a4paper`, as LaTeX writes it.
  const name = value
    .trim()
    .toLowerCase()
    .replace(/[ -]?paper$/, '');
  const typst = Object.hasOwn(PAPER_ALIASES, name) ? PAPER_ALIASES[name] : name;
  if (!PAPER_NAME.test(typst)) {
    throw new RefusalError(
      `${given} is not a paper size. Give a0 to a11, letter, ` +
        'legal, tabloid, ledger, executive or statement, or a name as Typst ' +
        'writes it, such as us-letter, iso-b5 or presentation-16-9: ' +
        '`--var papersize=a5`.',
    );
  }
  return typst;
}

const CONVERTED = { margin: marginDictionary, papersize: paperName };

/**
 * `--var` values as the Typst template takes them. The rest pass unchanged.
 *
 * @param {Record<string, string>} [variables] - As typed.
 * @returns {Record<string, string | Record<string, string>>}
 * @throws {RefusalError} For a margin or a paper size in no accepted form.
 */
function layoutVariables(variables = {}) {
  const out = { ...variables };
  for (const [name, convert] of Object.entries(CONVERTED)) {
    if (out[name] === undefined) continue;
    out[name] = convert(out[name], `--var ${name}=${out[name]}`);
  }
  return out;
}

/**
 * What to put over the `variables:` of a defaults.yml, so that its margin and
 * its paper size are read as `--var` reads them.
 *
 * @param {Record<string, unknown>} variables - As the file has them.
 * @param {Record<string, unknown>} typed - The `--var` values, which win.
 * @param {string} file - The file as a refusal names it.
 * @returns {Record<string, string | Record<string, string>>} The converted ones
 *   alone. A margin with a length per side is what the template takes already.
 * @throws {RefusalError}
 */
function defaultsLayout(variables, typed, file) {
  const out = {};
  for (const [name, convert] of Object.entries(CONVERTED)) {
    const value = variables[name];
    if (value == null || typeof value === 'object') continue;
    if (typed[name] !== undefined) continue;
    out[name] = convert(String(value), `\`${name}: ${value}\` in ${file}`);
  }
  return out;
}

module.exports = { defaultsLayout, layoutVariables };
