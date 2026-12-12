/**
 * Whether a value is a web address: an absolute http or https URL with a host.
 *
 * `external_url` is the one field whose value ends up as a link someone
 * follows: the site renders it, the export prints it, Canvas gets it as a
 * module item and the VS Code extension opens it with the system handler. A
 * `javascript:` address runs as script in the site's origin, a `file:` or
 * `vscode:` one opens something on the reader's machine, and `new URL()`
 * accepts all of them, so parsing alone is not the test.
 *
 * Whitespace and control characters are refused anywhere in the value. The URL
 * parser browsers use strips a tab or a newline and trims the ends before it
 * reads the scheme, but other parsers (VS Code's `Uri.parse`) do not, and a
 * value two parsers read differently is one this check cannot vouch for. The
 * same goes for what that parser repairs: it reads `https:/host`, `https:host`
 * and `http:///host` as `https://host`, and a backslash as a slash, which
 * moves the host in `https://a.example\@b.example/`. So the value has to
 * start with `http://` or `https://` and a host as written, and hold no
 * backslash.
 *
 * vscode/helpers.js holds a copy, because the extension loads nothing outside
 * its own folder; test/vscode/helpers.test.js holds the copy to this one.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isWebUrl(value) {
  if (typeof value !== 'string' || value === '') return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0020\u007f\\]/.test(value)) return false;
  if (!/^https?:\/\/[^/]/i.test(value)) return false;
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.hostname !== ''
  );
}

module.exports = { isWebUrl };
