const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');

const { isOnSite, markdownPages } = require('../lib/convert/course-scanner');
const { parseFrontmatter } = require('../lib/convert/frontmatter');
const { withoutMark } = require('../lib/text-form');
const { reasonOf } = require('../lib/yaml-mistake');

/**
 * What `validate` says of a value in the frontmatter that the website reads in
 * another way than the commands do.
 *
 * Docusaurus reads frontmatter as YAML 1.2, with a js-yaml 4 of its own, and
 * `parseFrontmatter` as YAML 1.1, with the js-yaml 3 of gray-matter. To 1.1
 * `1:30` is ninety and `010` is eight, so a page with such a title has another
 * one on the website than on Canvas. The engine keeps its reader: the js-yaml 5
 * this package depends on reads dates and `<<` in a third way, and what every
 * refusal says comes from the reader it has.
 *
 * So both read each page here, and the website's reader is Docusaurus's own
 * function, not a rule about spellings that would have to follow it.
 */

/** The number of values named for one page, and of texts tried to find them. */
const MOST_NAMED = 10;
const MOST_TRIED = 100;

/** What can be a value or a key by itself, signs and colons included. */
const WORD = /[^\s,[\]{}"'#]+/g;

const isPlain = (value) =>
  value !== null &&
  typeof value === 'object' &&
  Object.getPrototypeOf(value) === Object.prototype;

/** How many values under the two differ, a key one of them lacks included. */
function differences(ours, site) {
  if (Array.isArray(ours) && Array.isArray(site)) {
    const length = Math.max(ours.length, site.length);
    let count = 0;
    for (let i = 0; i < length; i += 1) count += differences(ours[i], site[i]);
    return count;
  }
  if (isPlain(ours) && isPlain(site)) {
    let count = 0;
    for (const key of new Set([...Object.keys(ours), ...Object.keys(site)])) {
      count += differences(ours[key], site[key]);
    }
    return count;
  }
  // -0 and 0 are one number to an author.
  return ours === site || isDeepStrictEqual(ours, site) ? 0 : 1;
}

/** A value as the message names it. */
function named(value) {
  if (typeof value === 'number') return `the number ${value}`;
  if (typeof value === 'string') return `the text ${JSON.stringify(value)}`;
  if (value === undefined) return 'nothing';
  const text = JSON.stringify(value);
  return `\`${text.length > 60 ? `${text.slice(0, 60)}…` : text}\``;
}

/** Docusaurus's own reader of frontmatter, by the name it has in 3.x. */
const loadSiteReader = () =>
  require('@docusaurus/utils').DEFAULT_PARSE_FRONT_MATTER;

/** Why a load or a call failed, whatever was thrown. */
const why = (err) => (err instanceof Error ? reasonOf(err) : String(err));

/** The website's reader is not to be had, and `detail` says why. */
class NoSiteReader extends Error {
  constructor(detail) {
    super(detail);
    this.detail = detail;
  }
}

/**
 * What a reader of the website has answered, text by text. For as long as the
 * process, like the memory of the gray-matter behind it: a second check in one
 * process got no keys and no refusal for a block the first one saw refused.
 */
const ANSWERS = new WeakMap();

/**
 * Both answers about a file: `ours` and `site`, the keys each reader finds, and
 * `refused`, the error of the website's when it has none. Each text goes to it
 * once: gray-matter keeps what it was given, and answers a second question
 * about a text it refused with no keys at all.
 *
 * The website's reader is another package's, under a name a later Docusaurus
 * may drop. Without it there is nothing to compare, which is not a mistake in
 * any page: the readers throw `NoSiteReader` and the check says so once.
 *
 * @param {Function} [load] - For tests: gives the website's reader.
 */
function createReaders(load = loadSiteReader) {
  // Loaded for the first page with frontmatter, and not with the CLI.
  let parse = null;
  if (!ANSWERS.has(load)) ANSWERS.set(load, new Map());
  const answers = ANSWERS.get(load);
  return async (text) => {
    if (answers.has(text)) return answers.get(text);
    const answer = { ours: null, site: null, refused: null };
    try {
      answer.ours = parseFrontmatter(text).data;
    } catch {
      // For a page this is an error of its own, given where it is read.
      answers.set(text, answer);
      return answer;
    }
    if (parse === null) {
      try {
        parse = load();
      } catch (err) {
        throw new NoSiteReader(
          `@docusaurus/utils could not be loaded: ${why(err)}`,
        );
      }
      if (typeof parse !== 'function') {
        throw new NoSiteReader(
          '@docusaurus/utils has no DEFAULT_PARSE_FRONT_MATTER',
        );
      }
    }
    let read;
    try {
      read = await parse({ fileContent: text });
    } catch (err) {
      // Only what YAML refuses is a mistake in the page.
      if (err?.name !== 'YAMLException') {
        throw new NoSiteReader(`its reader failed: ${why(err)}`);
      }
      answer.refused = err;
      answers.set(text, answer);
      return answer;
    }
    if (!isPlain(read?.frontMatter)) {
      throw new NoSiteReader('its reader gave no frontmatter');
    }
    answer.site = read.frontMatter;
    answers.set(text, answer);
    return answer;
  };
}

/**
 * The lines of a file's frontmatter, without its fences: each with its number
 * in the file. At most two blank ones in a row, because the website's reader
 * takes the square of their number to look for comments. Both readers get the
 * same lines, so nothing is hidden by it.
 *
 * @returns {Array<{text: string, number: number}>}
 */
function blockOf(raw) {
  const lines = withoutMark(raw).split(/\r?\n/);
  if (!/^---[^\S\r\n]*$/.test(lines[0])) return [];
  const end = lines.findIndex((line, i) => i > 0 && line.startsWith('---'));
  const block = [];
  let blank = 0;
  for (let i = 1; i < (end === -1 ? lines.length : end); i += 1) {
    blank = lines[i].trim() === '' ? blank + 1 : 0;
    if (blank <= 2) block.push({ text: lines[i], number: i + 1 });
  }
  return block;
}

const fileOf = (texts) => `---\n${texts.join('\n')}\n---\n`;

/** A line with the words at these places in quotes. */
const withQuotes = (text, words) =>
  [...words]
    .reverse()
    .reduce(
      (line, { index, word }) =>
        `${line.slice(0, index)}"${word}"${line.slice(index + word.length)}`,
      text,
    );

/**
 * The words of a block that the two readers take for different values, each with
 * both answers. Such a word is the one that, in quotes, takes a difference
 * away: one in a comment, in a longer text or in quotes already does not.
 */
async function differingWords(block, read, open) {
  const texts = block.map(({ text }) => text);
  const found = [];
  let tried = 0;
  for (const [at, { text, number }] of block.entries()) {
    for (const match of text.matchAll(WORD)) {
      // The colon behind a key is not part of it.
      const word = match[0].replace(/:$/, '');
      if (!/\d/.test(word)) continue;
      const { ours, site } = await read(fileOf([`value: ${word}`]));
      if (!ours || !site || differences(ours, site) === 0) continue;
      if (found.length === MOST_NAMED || tried === MOST_TRIED) return found;
      tried += 1;
      const entry = { at, number, index: match.index, word };
      const quoted = texts.with(at, withQuotes(text, [entry]));
      const after = await read(fileOf(quoted));
      if (!after.ours || !after.site) continue;
      if (differences(after.ours, after.site) >= open) continue;
      found.push({ ...entry, ours: ours.value, site: site.value });
    }
  }
  return found;
}

/**
 * A page the website cannot read is an error, because its build stops there; a
 * value the two read differently is a warning. Only a page the website has is
 * read: one nested deeper than a module goes is on no website and in no sync.
 *
 * Without the website's reader the check warns once and names nothing: it
 * never fails a run over another package, and never passes for a check that
 * was made.
 *
 * @param {string} courseDir
 * @param {object} [from] - For tests.
 * @param {Function} [from.load] - Gives the website's reader.
 * @returns {Promise<{errors: string[], warnings: string[]}>}
 */
async function siteValueProblems(courseDir, { load } = {}) {
  try {
    return await readerProblems(courseDir, createReaders(load));
  } catch (err) {
    if (!(err instanceof NoSiteReader)) throw err;
    return {
      errors: [],
      warnings: [
        'The frontmatter was not held against the reader of the website ' +
          `(${err.detail}). This run does not name a value that the ` +
          'website reads in another way than the commands, nor a block ' +
          'that only the website refuses.',
      ],
    };
  }
}

async function readerProblems(courseDir, read) {
  const errors = [];
  const warnings = [];

  for (const file of markdownPages(courseDir).filter(isOnSite)) {
    let block;
    try {
      block = blockOf(fs.readFileSync(path.join(courseDir, file), 'utf8'));
    } catch {
      // An error of its own, as above.
      continue;
    }
    if (block.length === 0) continue;
    const texts = block.map(({ text }) => text);
    const { ours, site, refused } = await read(fileOf(texts));
    if (!ours) continue;
    if (refused) {
      // The reader counts from the opening fence.
      const line = block[(refused.mark?.line ?? 1) - 1]?.number ?? 1;
      errors.push(
        `${file}:${line}: the website cannot read the frontmatter, and its build stops on this page (${reasonOf(refused)}). Put spaces in front of a line and no tab, leave no place empty between two commas, and put a value with a sign in front in quotes.`,
      );
      continue;
    }
    const open = differences(ours, site);
    if (open === 0) continue;

    const words = await differingWords(block, read, open);
    for (const { number, word, ours: here, site: there } of words) {
      const asNumber =
        typeof there === 'number' ? ` For a number, write ${there}.` : '';
      warnings.push(
        `${file}:${number}: the website reads \`${word}\` as ${named(there)}; a sync, an export and every other command read it as ${named(here)}. Put it in quotes, \`"${word}"\`, and all of them read that text.${asNumber}`,
      );
    }
    const quoted = texts.map((text, at) =>
      withQuotes(
        text,
        words.filter((word) => word.at === at),
      ),
    );
    const rest = await read(fileOf(quoted));
    for (const key of Object.keys(rest.ours ?? {})) {
      if (differences(rest.ours[key], rest.site?.[key]) === 0) continue;
      warnings.push(
        `${file}: the website reads \`${key}\` in the frontmatter as ${named(rest.site?.[key])}; a sync, an export and every other command read it as ${named(rest.ours[key])}. Write it as \`${key}: \` with the value behind it, in quotes when it is a text.`,
      );
    }
  }
  return { errors, warnings };
}

module.exports = { siteValueProblems };
module.exports._blockOf = blockOf;
