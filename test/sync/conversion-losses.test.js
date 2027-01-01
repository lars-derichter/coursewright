const { describe, it, mock, afterEach, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');

const { filesCourse } = require('../helpers/files-course');

/**
 * A page on Canvas holds something markdown cannot (S-02 of the engine
 * review). Writing the file leaves it out, and the next push takes it off
 * Canvas, so the file here is written over only when the author says so.
 */

beforeEach(() => {
  process.exitCode = 0;
});
afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const PAGE = '01-intro/01-page.md';
const CITED = '<p>Press <cite>Ctrl</cite> and <cite>C</cite>.</p>';

/** A course in step, with an edit of its page made on Canvas since. */
async function edited(t, body = CITED) {
  const course = filesCourse(t, {
    [PAGE]: '---\ntitle: Page\n---\n\nPress Ctrl and C.\n',
  });
  await course.run('push');
  course.canvas.editPage('page', { body });
  return course;
}

describe('a page that would lose something in the conversion', () => {
  for (const command of ['pull', 'sync']) {
    it(`is skipped by a ${command} that cannot ask, which says so and fails`, async (t) => {
      const course = await edited(t);
      const before = course.read(PAGE);
      const output = await course.run(command);
      assert.equal(course.read(PAGE), before);
      assert.match(
        output,
        /Skipped\n {2}- 01-intro\/01-page\.md \(would-lose-html\): .*<cite> \(2\)/,
      );
      assert.equal(process.exitCode, 1);

      await course.run(command);
      assert.equal(course.read(PAGE), before, 'and again at the next run');
    });
  }

  it('is seen as a change although the markdown is the same', async (t) => {
    // The page read `Press Ctrl and C.` before too.
    const course = await edited(t);
    assert.match(await course.run('status'), /Locally: 1 item updated/);
  });

  it('is still a change nobody made when the editor of Canvas saved it', async (t) => {
    const course = await edited(
      t,
      '<p style="margin: 0;">Press Ctrl and C.</p>',
    );
    assert.doesNotMatch(await course.run('status'), /Locally/);
  });

  it('is written when the author says so, and not asked about again', async (t) => {
    const course = await edited(t, `${CITED}<p>More.</p>`);
    const asked = answers(t, ['y']);
    const output = await course.run('pull', { interactive: true, yes: false });
    assert.equal(asked.length, 1);
    assert.match(output, /01-page\.md[\s\S]*<cite> \(2\)/);
    assert.match(course.read(PAGE), /Press Ctrl and C\.\n\nMore\./);
    assert.equal(process.exitCode, 0);

    await course.run('pull', { interactive: true, yes: false });
    assert.equal(asked.length, 1);
    assert.equal(process.exitCode, 0);
  });

  it('is left alone when the author says no', async (t) => {
    const course = await edited(t);
    const before = course.read(PAGE);
    const state = course.state();
    answers(t, ['']);
    await course.run('sync', { interactive: true, yes: false });
    assert.equal(course.read(PAGE), before);
    assert.equal(process.exitCode, 1);
    // Nor is the page on Canvas touched, or the answer recorded as a sync: the
    // next run has the same question to ask.
    assert.deepEqual(course.canvas.writes(), []);
    assert.equal(course.canvas.page('page').body, CITED);
    assert.deepEqual(course.state(), state);
  });

  it('is asked about after the conflict it won', async (t) => {
    const course = await edited(t);
    course.write(PAGE, '---\ntitle: Page\n---\n\nMine.\n');
    const asked = answers(t, ['canvas', 'y']);
    await course.run('sync', {
      interactive: true,
      yes: false,
      conflict: 'ask',
    });
    assert.equal(asked.length, 2);
    assert.match(course.read(PAGE), /Press Ctrl and C\./);
  });

  describe('with the same in the file here', () => {
    const PICTURE =
      '<picture><source srcset="https://a.b/l.png 2x"><img src="https://a.b/s.png" alt="s"></picture>';
    const HAS =
      /01-page\.md \(would-lose-html\): the page on Canvas holds <picture>, which no pull or sync writes into a file\. The file here has <picture> as well and would lose it, so nothing is written over it\. Make the change that somebody made on Canvas in the file by hand and push it, or run this again in a terminal and answer yes to write the file without\.$/m;

    /** Pushed from this text, and a word of it changed on Canvas since. */
    async function withHere(t, text) {
      const course = filesCourse(t, {
        [PAGE]: `---\ntitle: Page\n---\n\nWord.\n\n${text}\n`,
      });
      await course.run('push');
      const { body } = course.canvas.page('page');
      course.canvas.editPage('page', { body: body.replace('Word', 'Words') });
      return course;
    }

    for (const [command, options] of [
      ['pull', {}],
      ['pull', { dryRun: true }],
      ['sync', {}],
    ]) {
      it(`says so in a ${command}${options.dryRun ? ' --dry-run' : ''}`, async (t) => {
        const course = await withHere(t, PICTURE);
        const before = course.read(PAGE);
        assert.match(await course.run(command, options), HAS);
        assert.equal(course.read(PAGE), before);
      });
    }

    for (const command of ['pull', 'sync']) {
      it(`takes another title with a ${command} and asks nothing, since the text here stays`, async (t) => {
        const course = await withHere(t, PICTURE);
        const { body } = course.canvas.page('page');
        // The word is as it was: a colleague corrected the title alone.
        course.canvas.editPage('page', {
          title: 'Another title',
          body: body.replace('Words', 'Word'),
        });
        const text = course.read(PAGE).replace(/^---[^]*?---\n/, '');
        for (const preview of [
          await course.run('status'),
          await course.run(command, { dryRun: true }),
        ]) {
          assert.doesNotMatch(preview, /would-lose-html|Left out|<picture>/);
        }
        const output = await course.run(command);
        assert.doesNotMatch(output, /Skipped|would-lose-html|Left out/);
        assert.equal(process.exitCode, 0, output);
        assert.match(course.read(PAGE), /^title: Another title$/m);
        assert.equal(course.read(PAGE).replace(/^---[^]*?---\n/, ''), text);
        assert.doesNotMatch(await course.run('status'), /Locally: /);
      });
    }

    it('says so before the question, with what to do to keep it', async (t) => {
      const course = await withHere(t, PICTURE);
      answers(t, ['n']);
      const output = await course.run('pull', {
        interactive: true,
        yes: false,
      });
      assert.match(
        output,
        /\[pull\] 01-intro\/01-page\.md: the page on Canvas holds <picture>, which no pull or sync writes into a file\.\n\[pull\] {3}The file here has <picture> as well and would lose it\. To keep it, answer no, make the change/,
      );
      assert.match(course.read(PAGE), /<picture>/);

      // What it says to do leaves nothing to ask.
      course.write(PAGE, course.read(PAGE).replace('Word', 'Words'));
      await course.run('push');
      assert.equal(process.exitCode, 1, 'of the pull');
      process.exitCode = 0;
      assert.doesNotMatch(await course.run('pull'), /Skipped/);
      assert.equal(process.exitCode, 0);
      assert.match(course.read(PAGE), /Words[^]*<picture>/);
    });

    it('asks nothing about a table of one cell, which a pull keeps', async (t) => {
      const course = await withHere(
        t,
        '<table><tbody><tr><td>one</td></tr></tbody></table>',
      );
      const output = await course.run('pull');
      assert.doesNotMatch(output, /Skipped|would-lose-html|<table>/);
      assert.equal(process.exitCode, 0);
      assert.match(course.read(PAGE), /Words[^]*<td>one<\/td>/);
    });

    const NESTED =
      '<table><tbody><tr><td><table><tbody><tr><td>a</td><td>b</td></tr>' +
      '</tbody></table></td><td>two</td></tr></tbody></table>';

    it('says so of a table around another table', async (t) => {
      const course = await withHere(t, NESTED);
      assert.match(
        await course.run('pull'),
        /holds <table>, which no pull or sync writes into a file\. The file here has <table> as well/,
      );
    });

    it('does not say so where the table here is one that a pull keeps', async (t) => {
      const course = await withHere(
        t,
        '<table><tbody><tr><td><ul><li>one</li></ul></td><td>two</td></tr></tbody></table>',
      );
      const { body } = course.canvas.page('page');
      course.canvas.editPage('page', { body: `${body}${NESTED}` });
      const output = await course.run('pull');
      assert.match(output, /holds <table>, which/);
      assert.doesNotMatch(output, /as well/);
    });

    it('does not say so of a tag in code or in a comment', async (t) => {
      const course = await withHere(t, '`<cite>` <!-- <cite>x</cite> -->');
      const { body } = course.canvas.page('page');
      course.canvas.editPage('page', { body: `${body}<p><cite>x</cite></p>` });
      const output = await course.run('pull');
      assert.match(
        output,
        /holds <cite>, which no pull or sync writes into a file, so nothing is written over the file\. Run it again/,
      );
      assert.doesNotMatch(output, /as well/);
    });
  });

  it('is no question to a push, which writes no file', async (t) => {
    const course = await edited(t);
    const asked = answers(t, []);
    await course.run('push', { interactive: true, yes: false });
    assert.equal(asked.length, 0);
    assert.equal(process.exitCode, 0);
  });

  it('is written when it is new here, and named in the report', async (t) => {
    const course = await edited(t);
    course.remove('01-intro');
    const state = course.state();
    state.modules = {};
    course.setState(state);
    const output = await course.run('pull');
    assert.match(course.read(PAGE), /Press Ctrl/);
    assert.match(
      output,
      /Left out[^\n]*\n {2}- 01-intro\/01-page\.md: <cite> \(2\)/,
    );
    assert.equal(process.exitCode, 0);
  });
});

/**
 * Answer the questions of a run in turn, one stream per round of questions,
 * since readline drains the one it is given. Returns the answers used up.
 */
function answers(t, replies) {
  const given = [];
  const original = Object.getOwnPropertyDescriptor(process, 'stdin');
  Object.defineProperty(process, 'stdin', {
    configurable: true,
    // Counted once it is read from: Node itself looks at the property too.
    get: () =>
      Readable.from(
        (function* () {
          given.push(replies.shift() ?? '');
          yield `${given.at(-1)}\n`;
        })(),
      ),
  });
  t.after(() => Object.defineProperty(process, 'stdin', original));
  return given;
}
