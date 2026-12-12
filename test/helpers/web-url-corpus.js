/**
 * The values the CLI's `isWebUrl` (lib/convert/web-url.js) and the extension's
 * copy (vscode/helpers.js) are both held to: test/convert/web-url.test.js
 * checks the answers, test/vscode/helpers.test.js that the two agree.
 */
const WEB = [
  'https://example.com',
  'http://example.com/path?q=1#frag',
  'HTTPS://EXAMPLE.COM/',
  'Http://example.com/%7Bid%7D?a=b%20c',
  'https://onderwijsaanbod.thomasmore.be/syllabi/n/YX0856N?ids=55311227%2C55312548',
  'https://user:pw@example.com:8443/x',
  'https://[::1]/',
];

const NOT_WEB = [
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  ' javascript:alert(1)',
  'java\tscript:alert(1)',
  'file:///etc/passwd',
  'data:text/html,<script>alert(1)</script>',
  'vscode://file/etc/passwd',
  'vscode-insiders://x',
  'mailto:someone@example.com',
  'ftp://example.com/file',
  'about:blank',
  '//example.com/x',
  '/relative/path',
  'example.com',
  'https:',
  'http://',
  ' https://example.com',
  'https://example.com ',
  'https://example.com/a b',
  'https://exa\nmple.com',
  'https://example.com/\u0000',
  // What the browsers' parser would repair into a web address, and another
  // parser would read as something else.
  'https:/example.com',
  'https:example.com',
  'https:\\\\example.com',
  'http:///example.com',
  'https://a.example\\@b.example/',
  'https://example.com/a\\b',
  'not a url',
  '',
];

const NOT_STRINGS = [undefined, null, 42, {}, ['https://example.com'], true];

module.exports = { WEB, NOT_WEB, NOT_STRINGS };
