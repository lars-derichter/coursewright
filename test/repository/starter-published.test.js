const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const { scanCourse } = require('../../lib/convert/course-scanner');
const {
  publishables,
  publishedKey,
} = require('../../lib/project/publishables');

/**
 * A course starts from `starter/course/`, and a module or an item without a
 * `published` key is unpublished: the tutorial would arrive in Canvas hidden.
 */

const COURSE = path.resolve(__dirname, '../../starter/course');

describe('the starter course', () => {
  it('is published, every module, subsection and item of it', () => {
    const everything = publishables(scanCourse(COURSE));
    assert.ok(everything.length > 20);
    assert.deepEqual(
      everything.filter((entry) => publishedKey(COURSE, entry) !== true),
      [],
    );
  });
});
