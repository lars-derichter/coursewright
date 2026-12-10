/**
 * The `.gitignore` of a course made from the 1.x template, as a thin
 * project's: the starter's file, marked block and all, followed by the lines
 * the author had added to 1.x's. A line 1.x had and the author kept is
 * dropped with the rest of 1.x's file: what the tooling repository ignored
 * (`.vscode-test/`, `*.vsix`) is no business of a course's, and what a course
 * needs is in the starter's block. The exception is a rule of 1.x's that the
 * starter lacks and that ignores something in the course right now
 * (`.claude/settings.json`, `dist/`): dropping it would hand those files to
 * the next `git add`, so it is kept with the author's lines. A pure function,
 * and a second run over its own output gives the same text.
 */

/** The comment the author's own lines come after. */
const OWN_LINES_HEADER =
  '### Kept from your 1.x .gitignore by npx coursewright migrate ###';

const lines = (text) =>
  String(text)
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+$/, ''));

const isRule = (line) => line !== '' && !line.startsWith('#');

/**
 * @param {object} input
 * @param {string} input.course  - The course's `.gitignore`.
 * @param {string} input.legacy  - 1.10.0's.
 * @param {string} input.starter - The shipped starter's.
 * @param {string[]} [input.inUse] - The rules of the course's file that
 *   ignore something in its tree now, as git reports them.
 * @returns {{ text: string, own: string[], kept: string[],
 *   reinstated: string[] }} `own` are the author's lines carried over; `kept`
 *   the rules of 1.x's that are in use and that the starter lacks, carried
 *   over after them; `reinstated` the rules the author had taken out of 1.x's
 *   file that the starter's ignores again.
 */
function migrateGitignore({ course, legacy, starter, inUse = [] }) {
  const legacyLines = new Set(lines(legacy));
  const starterLines = new Set(lines(starter));
  const courseLines = lines(course);
  const used = new Set(inUse);
  const own = [];
  const kept = [];
  for (const line of courseLines) {
    if (line === '' || line === OWN_LINES_HEADER) continue;
    if (starterLines.has(line)) continue;
    if (legacyLines.has(line)) {
      if (isRule(line) && used.has(line) && !kept.includes(line)) {
        kept.push(line);
      }
      continue;
    }
    if (!own.includes(line)) own.push(line);
  }
  const present = new Set(courseLines);
  const reinstated = [...legacyLines].filter(
    (line) => isRule(line) && !present.has(line) && starterLines.has(line),
  );
  const base = String(starter).replace(/\r\n/g, '\n').replace(/\n*$/, '\n');
  const below = [...own, ...kept];
  const text = below.length
    ? `${base}\n${OWN_LINES_HEADER}\n${below.join('\n')}\n`
    : base;
  return { text, own, kept, reinstated };
}

module.exports = { OWN_LINES_HEADER, migrateGitignore };
