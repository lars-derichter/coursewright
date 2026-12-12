const fs = require('fs');
const { syncFilePath } = require('../../lib/project/sync-file');

/**
 * Whether a course uses Canvas, detected rather than configured.
 *
 * A course uses Canvas when its project holds `.canvas-sync.json`, or when one
 * of the three Canvas variables is set to something other than blank after
 * `.env` is loaded. A fresh starter has neither, so its `--help` and the VS Code
 * view show no sync commands; a colleague's clone has the committed sync file,
 * so its commands show, and a sync there refuses over the missing `.env` as it
 * always did. There is deliberately no `canvas:` setting in course.config.yml:
 * it would be one more thing to forget, and the extension applies this same
 * rule without starting the CLI (`canvasInUse` in `vscode/helpers.js`, which a
 * test holds to this one).
 */

/** The variables `npx coursewright init` writes into `.env`. */
const CANVAS_ENV_KEYS = [
  'CANVAS_API_URL',
  'CANVAS_API_TOKEN',
  'CANVAS_COURSE_ID',
];

/**
 * @param {object} options
 * @param {string} options.projectRoot - The course project.
 * @param {object} [options.env] - The environment with `.env` already loaded
 *   into it, as `cli/index.js` leaves `process.env`.
 * @returns {boolean}
 */
function canvasInUse({ projectRoot, env = process.env }) {
  if (fs.existsSync(syncFilePath(projectRoot))) return true;
  return CANVAS_ENV_KEYS.some((key) => String(env[key] ?? '').trim() !== '');
}

module.exports = { CANVAS_ENV_KEYS, canvasInUse };
