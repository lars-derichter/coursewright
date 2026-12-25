/**
 * Where a mistake in hand-written YAML is, and what to do about it. The parser
 * names the line it could not go on at, which for an unclosed quote or bracket
 * is the next line or the last one, and says so in its own terms. Shared by the frontmatter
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
 * The advice for a line whose value opens a list (`[`) or a mapping (`{`) that
 * nothing closes before the block ends, or null. The parser takes every line
 * below for a part of it, and gives up at one that has nothing wrong.
 *
 * @param {string[]} lines
 * @param {number} at - The line, counted from 0.
 * @returns {string|null}
 */
function unclosedAt(lines, at) {
  const match = /^[ \t]*([\w-]+):[ \t]+(?=[[{])/.exec(lines[at] || '');
  if (!match) return null;
  let depth = 0;
  let quote = '';
  for (let i = at; i < lines.length; i += 1) {
    if (/^(?:---|\.\.\.)\s*$/.test(lines[i])) break;
    const start = i === at ? match[0].length : 0;
    // A quote and a `#` mean something at the start of a value or a word only.
    let before = ' ';
    for (let c = start; c < lines[i].length; c += 1) {
      const char = lines[i][c];
      if (quote) {
        if (char === '\\' && quote === '"') c += 1;
        else if (char === quote) quote = '';
      } else if (/["']/.test(char) && /[\s,:[{]/.test(before)) quote = char;
      else if (char === '#' && /\s/.test(before)) break;
      else if (/[[{]/.test(char)) depth += 1;
      else if (/[\]}]/.test(char)) depth -= 1;
      if (depth === 0) return null;
      before = char;
    }
  }
  const open = lines[at][match[0].length];
  return (
    `The \`${open}\` in the value of \`${match[1]}\` does not close: add the ` +
    `\`${open === '[' ? ']' : '}'}\`, or put the whole value in quotes when it ` +
    'is a text.'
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
    const advice = unclosedAt(lines, i) || adviceFor(lines[i]);
    if (advice) return { line: i + 1, advice };
  }
  return { line: last + 1, advice: null };
}

/** What the parser said, without the excerpt it prints below it. */
function reasonOf(err) {
  return err.reason || String(err.message).split('\n')[0];
}

module.exports = { locateMistake, reasonOf };
