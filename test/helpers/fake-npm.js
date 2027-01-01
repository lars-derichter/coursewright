const fs = require('fs');
const path = require('path');

const { tempDir } = require('./temp-dir');

const WINDOWS = process.platform === 'win32';

/** What the fake does when it is started, as a script of its own. */
const SCRIPT = `
const fs = require('fs');
const path = require('path');
fs.writeFileSync(
  path.join(__dirname, 'called.json'),
  JSON.stringify({
    args: process.argv.slice(2),
    cwd: process.cwd(),
    env: process.env,
  }),
);
const plan = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'plan.json'), 'utf8'),
);
if (plan.waits) setInterval(() => {}, 1000);
else if (plan.status) {
  process.stderr.write('npm error code ENOTFOUND\\n');
  process.exitCode = plan.status;
} else {
  const engine = path.join(process.cwd(), 'node_modules', 'coursewright');
  fs.mkdirSync(engine, { recursive: true });
  fs.writeFileSync(
    path.join(engine, 'package.json'),
    JSON.stringify({ bin: { coursewright: './cli.js' } }),
  );
  fs.writeFileSync(
    path.join(engine, 'cli.js'),
    "console.log('ENGINE ' + process.argv.slice(2) + ' in ' + process.cwd());" +
      'process.exitCode = ' + (plan.setup || 0) + ';',
  );
}
`;

/**
 * An `npm` for a test that must not reach the network, in a folder to put on
 * the PATH. It notes how it was started, and then installs a stand-in for the
 * engine, which says what it was run with.
 *
 * @param {object} [plan]
 * @param {number} [plan.status] - Fail with this exit code instead.
 * @param {boolean} [plan.waits] - Never end.
 * @param {number} [plan.setup] - The exit code of the stand-in's commands.
 * @returns {{ dir: string, called: () => object|null }}
 */
function fakeNpm(plan = {}) {
  const dir = tempDir('cw-fake-npm-');
  fs.writeFileSync(path.join(dir, 'npm-fake.js'), SCRIPT);
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(plan));
  if (WINDOWS) {
    fs.writeFileSync(
      path.join(dir, 'npm.cmd'),
      `@"${process.execPath}" "%~dp0npm-fake.js" %*\r\n`,
    );
  } else {
    fs.writeFileSync(
      path.join(dir, 'npm'),
      `#!/bin/sh\nexec "${process.execPath}" "${dir}/npm-fake.js" "$@"\n`,
      { mode: 0o755 },
    );
  }
  const note = path.join(dir, 'called.json');
  return {
    dir,
    called: () =>
      fs.existsSync(note) ? JSON.parse(fs.readFileSync(note, 'utf8')) : null,
  };
}

/** `env` with another PATH, whatever case this system spells its name in. */
function withPath(env, folders) {
  return {
    ...Object.fromEntries(
      Object.entries(env).filter(([name]) => !/^path$/i.test(name)),
    ),
    PATH: folders.join(path.delimiter),
  };
}

module.exports = { fakeNpm, withPath };
