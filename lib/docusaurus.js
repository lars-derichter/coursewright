/**
 * What `require('coursewright/docusaurus')` gives: `createConfig` alone, for a
 * project's own docusaurus.config.js.
 *
 * A file of its own rather than `lib/site/create-config.js` named in
 * `exports`: that module also exports the helpers its tests reach for, and
 * whatever an entry point exports is public API from the first release on.
 */
const { createConfig } = require('./site/create-config');

module.exports = { createConfig };
