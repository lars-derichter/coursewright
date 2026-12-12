const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { isWebUrl } = require('../../lib/convert/web-url');
const { WEB, NOT_WEB, NOT_STRINGS } = require('../helpers/web-url-corpus');

describe('isWebUrl', () => {
  it('accepts an http or https address with a host', () => {
    for (const value of WEB) assert.equal(isWebUrl(value), true, value);
  });

  it('refuses javascript:, file:, data:, vscode: and every other scheme', () => {
    for (const value of NOT_WEB) {
      assert.equal(isWebUrl(value), false, JSON.stringify(value));
    }
  });

  it('refuses a value that is not a string', () => {
    for (const value of NOT_STRINGS) {
      assert.equal(isWebUrl(value), false, JSON.stringify(value));
    }
  });
});
