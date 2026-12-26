const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const { once } = require('events');

const { CLI } = require('./cli-project');

/**
 * What a run of the CLI prints. An answer is typed when a question has come:
 * the reader drops a line that arrives before one.
 *
 * @param {string} dir - The project.
 * @param {string[]} args
 * @param {object} [options]
 * @param {string} [options.cwd] - The project folder when left out.
 * @param {string[]} [options.answers]
 * @param {string[]} [options.preload] - Files for `node --require`.
 * @param {object} [options.env] - On top of this process's own.
 * @returns {Promise<string>} Both streams, as they came in.
 */
async function answered(
  dir,
  args,
  { cwd = dir, answers = [], preload = [], env = {} } = {},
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
  await once(child, 'close');
  assert.deepEqual(left, [], `not every answer was asked for:\n${output}`);
  return output;
}

module.exports = { answered };
