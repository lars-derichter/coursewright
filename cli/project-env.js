const path = require('path');

/**
 * The project's `.env`, loaded into this process, with a record of what it
 * added.
 *
 * `.env` holds the Canvas credentials, and every command that talks to Canvas
 * reads them from `process.env`. Docusaurus is not one of those. `npm start`
 * and `npm run build` ran it directly before they became `npx coursewright preview`
 * and `npx coursewright build`, so it never saw `.env`, and `cli/site.js` keeps it
 * that way by handing it `environmentWithoutProjectEnv()`. Two things would
 * change otherwise. An MDX page (an `.mdx` file, or any page of a course that
 * sets `markdown.mdx: true`) with `{process.env.CANVAS_API_TOKEN}` in it
 * would print the token into the built site. And `CANVAS_API_URL` and
 * `CANVAS_COURSE_ID` from `.env` would overrule the address
 * `.canvas-sync.json` gives the quiz cards
 * (`src/plugins/remark-reference-item.js`), which reads the environment first.
 */

/** The variable names `.env` set: the ones the shell had not set already. */
const addedByProjectEnv = new Set();

/**
 * Load `<projectRoot>/.env` into `process.env`. A variable the shell already
 * set keeps the shell's value, as dotenv has it, and is not recorded.
 *
 * @param {string} projectRoot
 */
function loadProjectEnv(projectRoot) {
  const before = new Set(Object.keys(process.env));
  const { parsed } = require('dotenv').config({
    path: path.join(projectRoot, '.env'),
    quiet: true,
  });
  for (const name of Object.keys(parsed || {})) {
    if (!before.has(name)) addedByProjectEnv.add(name);
  }
}

/**
 * This process's environment as the shell gave it, without what `.env` added.
 * It is also what a child `coursewright` process has to start from (`cli/check.js`):
 * one that inherits the loaded values finds them already set, records nothing,
 * and can no longer keep them from Docusaurus.
 *
 * @returns {NodeJS.ProcessEnv}
 */
function environmentWithoutProjectEnv() {
  const env = { ...process.env };
  for (const name of addedByProjectEnv) delete env[name];
  return env;
}

module.exports = { environmentWithoutProjectEnv, loadProjectEnv };
