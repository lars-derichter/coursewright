const fs = require('fs');
const log = require('../logger');
const { confirm } = require('./backup-warning');
const { SYNC_FILE } = require('../../lib/sync/state');
const { visible } = require('../../lib/visible-text');

/**
 * Forget which Canvas objects this course's files are.
 *
 * The sync state is the single record of identity, so deleting it is the whole
 * reset — after which the next push creates everything fresh in Canvas,
 * alongside whatever is already there. Nothing in `course/` is touched: no
 * markdown file and no `_category_.json` carries a Canvas id, so there is
 * nothing in the tree for this to clear.
 *
 * The question goes through `confirm`, the same one the two pull and push
 * confirmations use. This built its own readline interface and
 * called `rl.question` raw, which is the defect `122bd72` and `cb24bbc` closed
 * everywhere else: the callback never fires once stdin reaches EOF, so a
 * scripted run printed the question, never settled, and exited 0 having deleted
 * nothing and said nothing. `confirm` rather than `prompt` is the right half of
 * that pair here — `prompt` throws, because a run that cannot say which module
 * to create has no safe answer to fall back on, and a destructive confirmation
 * does: not deleting.
 */
async function resetSyncState() {
  for (const line of unlockedLines()) log.info(line);
  const ok = await confirm(
    '[reset] This will delete .canvas-sync.json, so the course forgets every ' +
      'Canvas id it holds. Continue? (y/N)',
  );

  if (!ok) {
    log.info('[reset] Cancelled.');
    return;
  }

  if (fs.existsSync(SYNC_FILE)) {
    fs.unlinkSync(SYNC_FILE);
    log.info('[reset] Deleted .canvas-sync.json');
  } else {
    log.info('[reset] No .canvas-sync.json found.');
  }
}

/**
 * What to say before the question about the files a run could not lock again
 * after an upload (`pending_locks`). The sync state is the only thing that
 * knows the next run is to lock them, and these are files somebody locked in
 * Canvas or that an unpublished file item closes: once the state is gone they
 * stay open, and no run says so. Nothing for a state without one, or one that
 * cannot be read: the reset is what such a state is for.
 */
function unlockedLines() {
  let pending;
  let unanswered;
  try {
    const state = JSON.parse(fs.readFileSync(SYNC_FILE, 'utf8'));
    pending = state.pending_locks;
    unanswered = state.unanswered_uploads;
  } catch {
    return [];
  }
  const entriesOf = (value) =>
    Object.entries(value && typeof value === 'object' ? value : {});
  // A new file whose upload got no answer has no id: the path here names it.
  const files = [
    ...entriesOf(pending).map(([id, name]) => `${name} (Canvas file ${id})`),
    ...entriesOf(unanswered).map(([ref]) => `${ref} (if its upload arrived)`),
  ];
  if (files.length === 0) return [];
  const one = files.length === 1;
  return [
    `[reset] An earlier run could not lock ${one ? 'a file' : 'files'} on ` +
      'Canvas again after an upload:',
    ...files.map((file) => `  - ${visible(file)}`),
    `  Students can open ${one ? 'it' : 'them'} now. The sync state is what ` +
      `makes the next push or sync lock ${one ? 'it' : 'them'}, and this ` +
      `deletes it. Run a sync first, or lock ${one ? 'the file' : 'them'} in ` +
      'the Files area of the course.',
  ];
}

module.exports = resetSyncState;
