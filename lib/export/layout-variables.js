const { RefusalError } = require('../errors');

/**
 * The two `--var` layout variables whose documented value is not what the
 * Typst template takes.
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

/** A margin on all four sides, as the template's dictionary. */
function marginDictionary(value) {
  const length = LENGTH.exec(value.trim().toLowerCase());
  if (!length) {
    throw new RefusalError(
      `--var margin=${value} is not a length. Give one number with a unit, ` +
        'mm, cm, in, pt or em, which goes on all four sides: ' +
        '`--var margin=2cm` or `--var margin=0.75in`. Margins that differ ' +
        'per side go in the `margin:` of a template.typ of your own.',
    );
  }
  return { rest: `${length[1]}${length[2]}` };
}

/** Typst's name for a paper size. */
function paperName(value) {
  // `a4paper`, as LaTeX writes it.
  const name = value
    .trim()
    .toLowerCase()
    .replace(/[ -]?paper$/, '');
  const typst = Object.hasOwn(PAPER_ALIASES, name) ? PAPER_ALIASES[name] : name;
  if (!PAPER_NAME.test(typst)) {
    throw new RefusalError(
      `--var papersize=${value} is not a paper size. Give a0 to a11, letter, ` +
        'legal, tabloid, ledger, executive or statement, or a name as Typst ' +
        'writes it, such as us-letter, iso-b5 or presentation-16-9: ' +
        '`--var papersize=a5`.',
    );
  }
  return typst;
}

/**
 * `--var` values as the Typst template takes them. The rest pass unchanged.
 *
 * @param {Record<string, string>} [variables] - As typed.
 * @returns {Record<string, string | Record<string, string>>}
 * @throws {RefusalError} For a margin or a paper size in no accepted form.
 */
function layoutVariables(variables = {}) {
  const out = { ...variables };
  if (out.margin !== undefined) out.margin = marginDictionary(out.margin);
  if (out.papersize !== undefined) out.papersize = paperName(out.papersize);
  return out;
}

module.exports = { layoutVariables };
