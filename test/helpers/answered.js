const assert = require('node:assert/strict');
const { spawn } = require('child_process');

const { CLI } = require('./cli-project');

/**
 * What a run of the CLI prints. An answer is typed when a question has come:
 * the reader drops a line that arrives before one.
 *
 * A run that has not ended after half a minute is stopped, and the failure shows
 * how far it came: a question that got no answer would hang the suite.
 * test/answered.test.js holds that, with a limit it does not have to wait for.
 *
 * @param {string} dir - The project.
 * @param {string[]} args
 * @param {object} [options]
 * @param {string} [options.cwd] - The project folder when left out.
 * @param {string[]} [options.answers]
 * @param {string[]} [options.preload] - Files for `node --require`.
 * @param {object} [options.env] - On top of this process's own.
 * @param {number} [options.limit] - How long the run gets, in milliseconds.
 * @returns {Promise<string>} Both streams, as they came in.
 */
async function answered(
  dir,
  args,
  { cwd = dir, answers = [], preload = [], env = {}, limit = 30000 } = {},
) {
  const required = preload.flatMap((file) => ['--require', file]);
  const child = spawn(process.execPath, [...required, CLI, ...args], {
    cwd,
    env: { ...process.env, CW_PROJECT_ROOT: dir, ...env },
  });
  const left = [...answers];
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8').on('data', (chunk) => {
      output += chunk;
      if (!output.endsWith(': ')) return;
      if (left.length > 0) child.stdin.write(`${left.shift()}\n`);
      else child.stdin.end();
    });
  }
  if (answers.length === 0) child.stdin.end();
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${args.join(' ')} never ended:\n${output}`));
    }, limit);
    child.on('error', reject);
    child.on('close', () => {
      clearTimeout(timer);
      resolve();
    });
  });
  assert.deepEqual(left, [], `not every answer was asked for:\n${output}`);
  return output;
}

module.exports = { answered };
