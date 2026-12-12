// The config `npx coursewright preview` and `npx coursewright build` hand Docusaurus for a
// project without a docusaurus.config.js of its own. They start Docusaurus in
// the project folder (cli/site.js), so the working directory is the project.
module.exports = require('./create-config').createConfig(process.cwd());
