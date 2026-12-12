/**
 * What `require('coursewright')` gives, and the whole of it the package
 * promises across a minor release. Everything else under `lib/` and `cli/` is
 * internal, and the `exports` field in package.json refuses a deep require into
 * either. `coursewright/docusaurus` is the other entry: `createConfig` alone,
 * for a project's own docusaurus.config.js.
 *
 * - `createConfig(projectDir)`: the Docusaurus configuration for the course
 *   project in `projectDir`, the one `npx coursewright preview` and `build` use when
 *   the project has none of its own.
 * - `loadCourseConfig(projectDir)`: the resolved `course.config.yml`, every
 *   default filled in, as a custom command's `api.loadCourseConfig()` returns.
 * - `scanCourse(courseDir)`: the `course/` tree as the sync and the exports
 *   read it, as a custom command's `api.scanCourse()` returns.
 */
const { createConfig } = require('./site/create-config');
const { loadCourseConfig } = require('./config/course-config');
const { scanCourse } = require('./convert/course-scanner');

module.exports = { createConfig, loadCourseConfig, scanCourse };
