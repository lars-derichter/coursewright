/**
 * The built-in modules of the CLI, and the one place the core names them.
 *
 * Each exports `register(program, api)`, the shape a custom command file has,
 * and `cli/index.js` calls it with the same `api` after the core commands are
 * registered and before the custom ones are loaded. This file is the
 * composition root: the ESLint rule that keeps the core from requiring the
 * Canvas zone (`docs/architecture.md`, "The Canvas Seam") exempts it and
 * nothing else.
 */
module.exports = [require('./canvas')];
