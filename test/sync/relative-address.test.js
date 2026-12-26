const { describe, it, mock, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { filesCourse } = require('../helpers/files-course');

/** A push and a pull on C-38 of the engine review. */

afterEach(() => {
  mock.restoreAll();
  process.exitCode = 0;
});

const page = (title, body) =>
  `---\ntitle: ${title}\npublished: true\n---\n\n${body}\n`;

describe('an address with an escape or a query, in a course on Canvas', () => {
  it('takes its file along, and comes back naming the same one', async (t) => {
    const course = filesCourse(t, {
      '01-a/01-one.md': page(
        'One',
        [
          '[a](_files/my%20plan.pdf?download=1#page=3)',
          '![b](_files/my%20pic.png?raw=1)',
          '<a href="_files/my%20plan.pdf">c</a>',
          '[d](02-my%20two.md?x=1#part)',
        ].join('\n\n'),
      ),
      '01-a/02-my two.md': page('My two', 'Text'),
      '01-a/_files/my plan.pdf': 'pdf',
      '01-a/_files/my pic.png': 'png',
    });
    const output = await course.run('push');
    assert.doesNotMatch(output, /not found/);
    assert.deepEqual(course.shown('one'), ['pdf', 'png', 'pdf']);
    const { body } = course.canvas.page('one');
    assert.match(body, /\/preview#page=3">a</);
    assert.match(
      body,
      /href="https:\/\/canvas\.example\.com\/courses\/4242\/pages\/my-two#part">d</,
    );
    assert.doesNotMatch(body, /%20|\?/);

    course.canvas.editPage('one', { body: `${body}<p>More</p>` });
    await course.run('pull');
    const pulled = course.read('01-a/01-one.md');
    assert.match(pulled, /More/);
    assert.match(pulled, /\[a\]\(\.\/_files\/my%20plan\.pdf#page=3\)/);
    assert.match(pulled, /!\[b\]\(\.\/_files\/my%20pic\.png\)/);
    assert.match(pulled, /\[d\]\(\.\/02-my%20two\.md#part\)/);
    const again = await course.run('status');
    assert.doesNotMatch(again, /not found|embedded/i);
  });
});
