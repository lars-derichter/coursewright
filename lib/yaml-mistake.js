/**
 * Where a mistake in hand-written YAML is, and what to do about it. The parser
 * names the line it could not go on at, which for an unclosed quote is the next
 * line or the last one, and says so in its own terms. Shared by the frontmatter
 * of a page (`lib/convert/frontmatter.js`) and `course.config.yml`
 * (`lib/config/course-config.js`), and pure.
 */

/**
 * The advice for one line, or null for a line that looks right: the value of a
 * key that needs quotes, or quotes that do not close.
 *
 * @param {string} line
 * @returns {string|null}
 */
function adviceFor(line) {
  const match = /^[ \t]*([\w-]+):[ \t]+(\S.*?)\s*$/.exec(line || '');
  if (!match) return null;
  const [, key, value] = match;
  if (/^["']/.test(value)) {
    const closed = /^(?:"(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:\s+#.*)?$/;
    if (closed.test(value)) return null;
    return (
      `The quotes around the value of \`${key}\` do not close, or one stands ` +
      'inside the text: put the whole value in the other kind of quotes.'
    );
  }
  if (!/^[@`%&*!]|:(?:\s|$)/.test(value)) return null;
  return (
    `Put the value of \`${key}\` in quotes: ` +
    `\`${key}: ${JSON.stringify(value)}\`.`
  );
}

/**
 * The mistake at or above the line the parser stopped at.
 *
 * @param {string[]} lines
 * @param {number} noticed - Where the parser stopped, counted from 0.
 * @param {number} [first] - The first line that is YAML, counted from 0.
 * @returns {{ line: number, advice: string|null }} The line counted from 1, and
 *   no advice when no line looks wrong: the line is then the parser's.
 */
function locateMistake(lines, noticed, first = 0) {
  const last = Math.min(noticed, lines.length - 1);
  const merge = lines.findIndex(
    (line, i) => i >= first && i <= last && /^(?:<{7}|={7}|>{7})/.test(line),
  );
  if (merge !== -1) {
    return {
      line: merge + 1,
      advice: 'It holds the marks of a merge that was not finished.',
    };
  }
  for (let i = last; i >= first; i -= 1) {
    const advice = adviceFor(lines[i]);
    if (advice) return { line: i + 1, advice };
  }
  return { line: last + 1, advice: null };
}

/** What the parser said, without the excerpt it prints below it. */
function reasonOf(err) {
  return err.reason || String(err.message).split('\n')[0];
}

module.exports = { locateMistake, reasonOf };
