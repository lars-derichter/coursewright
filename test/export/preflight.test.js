const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { preflight } = require('../../lib/export/preflight');

/** The two programs as far as their version goes; null for one not there. */
const tools =
  ({ pandoc = '3.14', typst = '0.15.1' } = {}) =>
  async (cmd) => {
    const version = { pandoc, typst }[cmd];
    if (version === null) throw new Error(`spawn ${cmd} ENOENT`);
    return `${cmd} ${version}\nmore lines`;
  };

describe('preflight', () => {
  it('takes pandoc from 3.8 on', async () => {
    for (const [pandoc, short] of [
      ['3.8', '3.8'],
      ['3.8.2.1', '3.8'],
      ['3.14', '3.14'],
      ['4.0', '4.0'],
    ]) {
      assert.deepEqual(await preflight({ exec: tools({ pandoc }) }), {
        pandoc: short,
        typst: '0.15.1',
      });
    }
  });

  it('refuses an older one, with the version found and the way to a newer', async () => {
    for (const format of ['pdf', 'docx']) {
      for (const pandoc of ['2.19.2', '3.1.3', '3.7.0.2']) {
        await assert.rejects(
          preflight({ format, exec: tools({ pandoc }) }),
          ({ message }) => {
            assert.ok(
              message.startsWith(
                `pandoc ${pandoc} is too old: an export needs pandoc 3.8 or later.`,
              ),
              message,
            );
            assert.match(message, /https:\/\/pandoc\.org\/installing\.html/);
            assert.match(
              message,
              /https:\/\/github\.com\/jgm\/pandoc\/releases/,
            );
            assert.match(message, /Ubuntu 24\.04/);
            return true;
          },
        );
      }
    }
  });

  it('says how to install what is missing', async () => {
    await assert.rejects(
      preflight({ exec: tools({ pandoc: null }) }),
      /^Error: pandoc was not found on your PATH\.\n\nInstall pandoc/,
    );
    await assert.rejects(
      preflight({ exec: tools({ typst: null }) }),
      /^Error: typst was not found on your PATH/,
    );
    assert.deepEqual(
      await preflight({ format: 'docx', exec: tools({ typst: null }) }),
      { pandoc: '3.14', typst: null },
    );
  });
});
