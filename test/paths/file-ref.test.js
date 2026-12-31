const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const {
  fileRefOnDisk,
  fileRefUnderCourse,
} = require('../../lib/paths/file-ref');

const REFS = [
  '_files/a.png',
  '_files\\a.png',
  './_files\\a.png',
  '..\\01-week\\_files\\a.png',
  '../01-week/_files/a.png',
];

describe('what a file_ref names', () => {
  for (const [system, wrapper, expected] of [
    ['posix', '/c/course/01-week/02-a.md', '/c/course/01-week/_files/a.png'],
    [
      'win32',
      'C:\\c\\course\\01-week\\02-a.md',
      'C:\\c\\course\\01-week\\_files\\a.png',
    ],
  ]) {
    for (const ref of REFS) {
      it(`is one file on ${system}, typed as ${ref}`, () => {
        assert.equal(fileRefOnDisk(wrapper, ref, path[system]), expected);
        assert.equal(
          fileRefUnderCourse('01-week/02-a.md', ref),
          '01-week/_files/a.png',
        );
      });
    }
  }
});
