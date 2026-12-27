const { flattenItems } = require('../lib/convert/course-scanner');
const { canvasInUse } = require('../lib/project/canvas-in-use');

/** What a message calls the items of a type, where its own name will not do. */
const NAMES = {
  sub_header: 'text headers',
  quiz: 'quizzes',
  external_url: 'external links',
  external_tool: 'external tools',
};

/**
 * A warning for each title that two or more items of one type have in a module
 * of a course that uses Canvas.
 *
 * The sync state says which Canvas item each file is. Without it a push and a
 * pull go by type and title (`planAdoptions` in `lib/sync/plan.js`), and by
 * those two these are one, a page in one subfolder and a page in another
 * included. Titles that differ only in case or in Unicode form are not: the
 * exact one pairs first.
 *
 * @param {Array<object>} modules - From scanCourse().
 * @param {string} projectRoot
 * @returns {string[]}
 */
function sameTitleWarnings(modules, projectRoot) {
  if (!canvasInUse({ projectRoot })) return [];
  return modules.flatMap((mod) => {
    const alike = new Map();
    for (const item of flattenItems(mod.items)) {
      const header = item.type === 'subheader';
      const type = header ? 'sub_header' : item.canvasType;
      const title = item.title == null ? '' : String(item.title).trim();
      if (item.unreadable || !type || title === '') continue;
      const key = `${type}\0${title}`;
      const found = alike.get(key) ?? { type, title, names: [] };
      found.names.push(
        header ? `${mod.folderName}/${item.folderName}/` : item.relativePath,
      );
      alike.set(key, found);
    }
    return [...alike.values()]
      .filter(({ names }) => names.length > 1)
      .map(
        ({ type, title, names }) =>
          `${names.join(' and ')}: ${names.length} ` +
          `${NAMES[type] ?? `${type}s`} titled "${title}" in one module. Only ` +
          '.canvas-sync.json tells a sync which is which on Canvas. Without ' +
          'it, after `reset-sync-state` or in a first sync with a course that ' +
          'has them, a `push` or a `pull` claims none of them and makes a ' +
          'second copy of each. Unless they are meant to share the title, ' +
          'give them different ones.',
      );
  });
}

module.exports = { sameTitleWarnings };
