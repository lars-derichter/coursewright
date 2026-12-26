/**
 * The two forms of an accented letter. Unicode writes `é` as one character or
 * as an `e` with a loose accent behind it. The two look alike, and a keyboard,
 * the Finder and git each write their own form, so a link and the file it names
 * can differ in nothing an author can see. Docusaurus and Linux take them for
 * two names, macOS for one. Everything here that looks up a path of the course
 * by an address asks `nameIn`, so the answer is the same on every system.
 */

/**
 * The spelling under which `names` holds a path, or undefined when it holds it
 * in no form. The spelling it was asked for wins over another.
 *
 * @param {Map<string, *>|Set<string>|Object<string, *>} names
 * @param {string} wanted
 * @returns {string|undefined}
 */
function nameIn(names, wanted) {
  const keyed = typeof names.has === 'function';
  if (keyed ? names.has(wanted) : Object.hasOwn(names, wanted)) return wanted;
  // The forms differ outside ASCII alone, so nearly every miss ends here.
  if (/^[\0-\x7f]*$/.test(wanted)) return undefined;
  const form = wanted.normalize();
  for (const name of keyed ? names.keys() : Object.keys(names)) {
    if (name.normalize() === form) return name;
  }
  return undefined;
}

/** Whether two paths are the same but for the form of an accented letter. */
function sameName(one, other) {
  return one === other || one.normalize() === other.normalize();
}

/**
 * Two such paths with the letters that differ written as escapes, since they
 * look alike on every screen: `caf\u00e9.md` and `cafe\u0301.md`.
 *
 * @param {string} one
 * @param {string} other
 * @returns {[string, string]}
 */
function showForms(one, other) {
  const letters = (text) =>
    [...new Intl.Segmenter().segment(text)].map(({ segment }) => segment);
  const ones = letters(one);
  const others = letters(other);
  const show = (own, rest) =>
    own
      .map((letter, i) => (letter === rest[i] ? letter : escaped(letter)))
      .join('');
  return [show(ones, others), show(others, ones)];
}

/** Every character outside ASCII as `\uXXXX`. */
function escaped(text) {
  return text.replace(
    /[^\0-\x7f]/g,
    (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`,
  );
}

/**
 * The sentence about an address that has the name of a file in the other form.
 * What to do depends on which of the two has the loose accent. A keyboard types
 * the form in one character, so an address is right once it is typed again. A
 * file is not: the Finder gives a name the loose accent whatever is typed.
 *
 * @param {string} written
 * @param {string} onDisk
 * @returns {string}
 */
function formMessage(written, onDisk) {
  const [address, file] = showForms(written, onDisk);
  const advice =
    onDisk === onDisk.normalize()
      ? 'Type the accented letters of the address again.'
      : 'Give the file a name without accents, and write that in the address.';
  return (
    `"${address}" is not the name of the file, which is ${file}. The two look ` +
    'the same, but one has an accented letter as a single character and the ' +
    'other as a letter with an accent behind it, and the website takes them ' +
    `for two names. ${advice}`
  );
}

/**
 * The sentence about an address that is the name of its file letter for
 * letter, both with a loose accent, in a project whose names git commits with
 * the letter as one character: the address finds the file here and not where
 * the website is built.
 *
 * @param {string} written
 * @param {boolean} opens - Whether the disk finds the file by either form, so
 *   that a typed address is enough. A page needs another name.
 * @returns {string}
 */
function committedMessage(written, opens) {
  const advice = opens
    ? 'Type the accented letters of the address again.'
    : 'Give the file a name without accents, and write that in the address.';
  return (
    `"${escaped(written)}" has an accented letter as a letter with an accent ` +
    'behind it, and so has the name of the file. Git commits that name with ' +
    'the letter as a single character, so the address finds no file where the ' +
    `website is built. ${advice}`
  );
}

module.exports = { committedMessage, formMessage, nameIn, sameName };
