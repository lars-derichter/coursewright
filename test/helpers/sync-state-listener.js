const { before, after } = require('node:test');
const { addCourseChangeListener } = require('../../cli/course-changes');
const { syncStateListener } = require('../../cli/canvas/sync-renames');

/**
 * Carry the renames of a command driven as a function into the sync state,
 * for the length of one test file.
 *
 * Through the CLI the Canvas module attaches this listener when it registers.
 * A test that calls `_mergeFiles` or `applyRenames` directly never runs that
 * registration, so the commands would relink and record nothing, and a test
 * pinning what a rename does to `.canvas-sync.json` would pin nothing. Call it
 * at the top level of the file.
 */
function attachSyncStateListener() {
  let detach;
  before(() => {
    detach = addCourseChangeListener(syncStateListener);
  });
  after(() => detach());
}

module.exports = { attachSyncStateListener };
