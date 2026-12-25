const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { chooseOrKeep } = require('../../cli/setup');
const { UnanswerableError } = require('../../cli/module-utils');

/**
 * The theme and the export style questions of `setup`, in a course whose own
 * is a path (`theme: sources/school/theme.css`) and none of the built-in names
 * the question lists. Enter gave that path back as the answer, which was no
 * choice, so the question came again, for ever (X-22 of the review).
 */

const BUILT_IN = [{ id: 'default' }, { id: 'ocean' }];
const OWN = 'sources/school/theme.css';

/** A terminal that types these lines, one per question, and then hangs up. */
function typing(...lines) {
  const rl = new EventEmitter();
  rl.asked = 0;
  rl.question = (_question, answer) => {
    rl.asked += 1;
    const line = lines.shift();
    setImmediate(() => (line === undefined ? rl.emit('close') : answer(line)));
  };
  return rl;
}

const ask = (rl, current, choices = BUILT_IN) =>
  chooseOrKeep(rl, 'Colour theme:', choices, current);

describe('setup: a choice the course already made with a path', () => {
  it('is kept on Enter', async () => {
    const rl = typing('');
    assert.equal(await ask(rl, OWN), OWN);
    assert.equal(rl.asked, 1);
  });

  it('is a choice with a number, after the built-in ones', async () => {
    assert.equal(await ask(typing('3'), OWN), OWN);
    assert.equal(await ask(typing('1'), OWN), 'default');
    assert.equal(await ask(typing('ocean'), OWN), 'ocean');
    assert.equal(await ask(typing(OWN), OWN), OWN);
  });

  it('is not listed twice when it is a built-in one', async () => {
    const rl = typing('3', '2');
    assert.equal(await ask(rl, 'ocean'), 'ocean');
    assert.equal(rl.asked, 2, 'there is no third choice');
  });

  it('still asks again for an answer that is no choice', async () => {
    const rl = typing('nothing', '4', '0', '2');
    assert.equal(await ask(rl, OWN), 'ocean');
    assert.equal(rl.asked, 4);
  });

  it('ends on a terminal that hangs up, and does not ask for ever', async () => {
    await assert.rejects(ask(typing('nothing'), OWN), UnanswerableError);
  });

  it('is kept without a question when there is nothing to choose from', async () => {
    const rl = typing();
    assert.equal(await ask(rl, OWN, []), OWN);
    assert.equal(rl.asked, 0);
  });
});
