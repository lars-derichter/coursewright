/**
 * The letters Unicode does not take apart into a base letter and an accent,
 * with the spelling a name gets for each. All in lowercase, which is how they
 * arrive here.
 */
const SPELLINGS = {
  ß: 'ss',
  æ: 'ae',
  œ: 'oe',
  ø: 'o',
  ł: 'l',
  đ: 'd',
  ð: 'd',
  þ: 'th',
  ħ: 'h',
  ŧ: 't',
  ŋ: 'ng',
  ĸ: 'k',
  ı: 'i',
};

/**
 * `text` in lowercase, with each accented letter as its base letter: `Één` is
 * `een` however the accent is encoded.
 *
 * Only letters and digits are taken apart. An ellipsis would come out as three
 * dots, which means something in a file name.
 */
function plainLetters(text) {
  return String(text)
    .toLowerCase()
    .replace(/[\p{L}\p{N}]/gu, (char) => char.normalize('NFKD'))
    .replace(/\p{M}/gu, '')
    .replace(/[^\0-\x7f]/g, (char) => SPELLINGS[char] ?? char);
}

/**
 * The name a title makes, for a file, a folder or an export: lowercase
 * letters, digits and hyphens. "Évaluation finale" is `evaluation-finale`.
 * Empty when the title has no letter a name can hold, as one in another
 * script; the caller refuses or falls back. This is the one place the rule is
 * written down.
 *
 * `keep` names characters to leave alone besides, for a file name whose dots
 * are its extension.
 */
function slugify(title, { keep = '' } = {}) {
  const other = new RegExp(`[^a-z0-9${keep}]+`, 'g');
  return plainLetters(title)
    .replace(other, '-')
    .replace(/^-+|-+$/g, '');
}

module.exports = { plainLetters, slugify };
