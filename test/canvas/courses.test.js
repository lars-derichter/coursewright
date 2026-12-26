const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { isNameOf } = require('../../lib/canvas/courses');

/**
 * The name of a course, typed back: the gate before `reset-canvas` empties it.
 * Nothing passes but the name, as it is or as a message shows it, in other
 * capitals and spacing.
 */
describe('the name of a course, typed back', () => {
  const COURSES = {
    plain: { name: 'Web Development 1' },
    broken: { name: 'Loops\nzz' },
    reversed: { name: 'Sand\u202ebox' },
    unseen: { name: 'Sand\u200bbox' },
    nickname: { name: 'WebDev', original_name: 'Web\tDevelopment 1' },
    escape: { name: '\u001b[2K' },
    unnamed: { name: null },
  };

  for (const [course, typed] of [
    ['plain', 'Web Development 1'],
    ['plain', ' web  development 1 '],
    // A line break is spacing, as it was before the escape was shown.
    ['broken', 'Loops zz'],
    ['broken', 'Loops\\u000azz'],
    ['broken', 'LOOPS\\U000AZZ'],
    ['reversed', 'Sand\\u202ebox'],
    ['reversed', 'Sand\u202ebox'],
    ['unseen', 'Sand\u200bbox'],
    ['nickname', 'WebDev'],
    ['nickname', 'Web Development 1'],
    ['nickname', 'Web\\u0009Development 1'],
    ['escape', '\\u001b[2K'],
  ]) {
    it(`takes ${JSON.stringify(typed)} for ${course}`, () => {
      assert.equal(isNameOf(COURSES[course], typed), true);
    });
  }

  for (const [course, typed] of [
    ['plain', ''],
    ['plain', ' '],
    ['plain', 'Web Development'],
    ['plain', 'Web Development 12'],
    // The escape of a line break the name does not have.
    ['plain', 'Web\\u000aDevelopment 1'],
    ['broken', ''],
    ['broken', 'Loops'],
    ['broken', 'Loopszz'],
    ['broken', 'Loops\\u000a'],
    // The name of another course, as it would be shown.
    ['broken', 'Other\\u000azz'],
    ['broken', 'Loops\\u000dzz'],
    // One character that nobody sees, more or fewer.
    ['reversed', 'Sandbox'],
    ['unseen', 'Sandbox'],
    ['plain', 'Web\u200b Development 1'],
    ['unnamed', ''],
    ['unnamed', 'null'],
    ['unnamed', 'undefined'],
  ]) {
    it(`refuses ${JSON.stringify(typed)} for ${course}`, () => {
      assert.equal(isNameOf(COURSES[course], typed), false);
    });
  }
});
