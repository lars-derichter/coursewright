const { visible } = require('../visible-text');

/**
 * What an action that failed was doing, in the words of the author, for the line
 * that gives the reason behind a colon. Every type that `HANDLERS` in `apply.js`
 * carries out has words here, and a test holds the two lists to each other: the
 * name of an action says nothing to somebody who writes a course.
 */

/** What an item is called, by its `canvas_type`. */
const KINDS = {
  page: 'page',
  assignment: 'assignment',
  discussion: 'discussion',
  quiz: 'quiz',
  file: 'file item',
  sub_header: 'text header',
  external_url: 'external link',
  external_tool: 'external tool',
};

/** The requests that make a page, an assignment or a discussion. */
const MAKES_AN_OBJECT = /\/(?:pages|assignments|discussion_topics)$/;

const kindOf = ({ canvasType }) => KINDS[canvasType] ?? 'item';
/** A file by its path here, or "Canvas file 12", which is a name already. */
const fileAt = (at) => (/^Canvas file \d+$/.test(at) ? at : `the file ${at}`);
const publishing = ({ published }) => (published ? 'publish' : 'unpublish');
/** A change to `.canvas-sync.json` alone. */
const recording = (action, at) =>
  `bring .canvas-sync.json up to date${at ? ` for ${at}` : ''}`;

/** Each behind "could not", with the path the action is about as `at`. */
const DOING = {
  'rekey-base': recording,
  'link-base-module': recording,
  'drop-base-row': recording,
  'drop-base-module': recording,
  'refresh-base-hash': recording,
  'record-base-order': recording,
  'record-publish-state': recording,
  'forget-left-file': recording,
  'forget-left-item': recording,
  'forget-next-file': recording,
  'forget-unlock': recording,
  'forget-unanswered-create': recording,
  'note-asked-rename': recording,
  'forget-asked-rename': recording,

  'create-canvas-module': (action, at) => `make the module ${at} on Canvas`,
  'update-canvas-module': (action, at) =>
    `give the module ${at} its name and place on Canvas`,
  'delete-canvas-module': (action, at) => `delete the module ${at} from Canvas`,
  'reorder-canvas-module': (action, at) =>
    `put the module ${at} in order on Canvas`,
  'publish-canvas-module': (action, at) =>
    `${publishing(action)} the module ${at} on Canvas`,

  // Two requests: the first one makes the page, and the second one puts it in
  // the module.
  'create-canvas-item': (action, at, err) =>
    err?.method === 'POST' && MAKES_AN_OBJECT.test(String(err.path))
      ? `make the ${kindOf(action)} ${at}`
      : `put the ${kindOf(action)} ${at} in its module on Canvas`,
  'update-canvas-item': (action, at) =>
    `update the ${kindOf(action)} ${at} on Canvas`,
  'move-canvas-item': (action, at) =>
    `move the ${kindOf(action)} ${at} on Canvas`,
  'delete-canvas-item': (action, at) =>
    `delete the ${kindOf(action)} ${at} from Canvas`,
  'unlink-canvas-item': (action, at) =>
    `take the ${kindOf(action)} ${at} out of its module on Canvas`,
  'remove-canvas-item': (action, at) =>
    `take the old module item of ${at} out of its module on Canvas`,
  'publish-canvas-item': (action, at) =>
    `${publishing(action)} the ${kindOf(action)} ${at} on Canvas`,
  'delete-canvas-file': (action, at) => `delete ${fileAt(at)} from Canvas`,
  'lock-canvas-file': (action, at) => `lock ${fileAt(at)} on Canvas`,
  'unlock-canvas-file': (action, at) => `unlock ${fileAt(at)} on Canvas`,

  'create-local-module': (action, at) => `make the folder ${at} here`,
  'update-local-module': (action, at) =>
    `write the name of the module into ${at}/_category_.json`,
  'delete-local-module': (action, at) => `delete the folder ${at} here`,
  'reorder-local-module': (action, at) =>
    `give the files in ${at} the numbers of their places on Canvas`,
  'publish-local-module': ({ published }, at) =>
    `write \`published: ${published}\` into ${at}/_category_.json`,
  'create-local-item': (action, at) => `write ${at} here`,
  'update-local-item': (action, at) => `write ${at} here`,
  'delete-local-item': (action, at) => `delete ${at} here`,
  'publish-local-item': ({ published }, at) =>
    `write \`published: ${published}\` for ${at} here`,
};

/** The errors of an upload, each with the path of the file that was to go up. */
const uploads = new WeakMap();

/**
 * Carry out the upload of a binary, and have an error of it say that it was one.
 * A connection that fails is the same error for every request of an action.
 */
async function uploading(ref, send) {
  try {
    return await send();
  } catch (err) {
    if (err instanceof Error) uploads.set(err, ref);
    throw err;
  }
}

/**
 * What could not be done, for the line `<this>: <the reason>`.
 *
 * @param {object} action
 * @param {Error} [err] - What stopped it, for an action of several requests.
 * @param {object} [options]
 * @param {boolean} [options.isDone] - Whether the action itself was done, and
 *   only the save of the sync state after it failed.
 * @returns {string}
 */
function couldNot(action, err, { isDone = false } = {}) {
  const path = action.itemPath ?? action.folder ?? action.from ?? action.to;
  const at = path == null ? '' : visible(path);
  if (isDone) return `could not ${recording(action, at)}`;
  const ref = [err, err?.cause]
    .filter((each) => each instanceof Error)
    .map((each) => uploads.get(each))
    .find((each) => each !== undefined);
  if (ref !== undefined) {
    return (
      `could not upload ${visible(ref)} to Canvas` +
      (ref === path ? '' : ` for ${at}`)
    );
  }
  const doing = DOING[action.type];
  return `could not ${doing ? doing(action, at, err) : `finish ${at}`}`;
}

module.exports = { DOING, couldNot, uploading };
