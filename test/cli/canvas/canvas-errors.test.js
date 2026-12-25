const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// What a lecturer reads when Canvas or the network says no, in the terminal
// they typed the command in: one or two sentences, from every command that
// talks to Canvas. `init` has the same sentences and its own tests, and
// `reset-sync-state` makes no request.

const CLI = path.join(__dirname, '..', '..', '..', 'cli', 'index.js');
const CANVAS = path.join(__dirname, '..', '..', 'helpers', 'canvas-preload.js');
const TOKEN = 'PLACEHOLDER-TOKEN';
const HOST = 'school.instructure.com';

const COMMANDS = ['sync', 'push', 'pull', 'status', 'reset-canvas'];

/**
 * The situations, with the body Canvas sends where a body was seen (404) or
 * where its source has it (401, 403 and the throttle), and what the message
 * has to hold: what happened, then what to do.
 */
const SITUATIONS = {
  'a token Canvas refuses': {
    canvas: {
      status: 401,
      // The token echoed back is no Canvas behaviour. It is here to show that
      // nothing a server sends reaches the screen.
      body: { errors: [{ message: `Invalid access token. ${TOKEN}` }] },
    },
    says: [/refused the token/, /New Access Token/, /coursewright init/],
  },
  'a course the token may not enter': {
    canvas: {
      status: 403,
      body: {
        status: 'unauthorized',
        errors: [{ message: 'user not authorized to perform that action' }],
      },
    },
    says: [/course 45083/, /teacher/],
  },
  'the same from an older Canvas, which answers 401': {
    canvas: {
      status: 401,
      body: {
        status: 'unauthorized',
        errors: [{ message: 'user not authorized to perform that action' }],
      },
    },
    says: [/course 45083/, /teacher/],
  },
  'a course that is not there': {
    canvas: {
      status: 404,
      body: {
        errors: [{ message: 'The specified resource does not exist.' }],
      },
    },
    says: [/no course 45083/, /coursewright init/],
  },
  'a rate limit that outlasts the retries': {
    canvas: { status: 403, body: '403 Forbidden (Rate Limit Exceeded)\n' },
    says: [/too many requests/, /wait|minutes/i],
    not: /teacher/,
  },
  'the same as a 429': {
    canvas: { status: 429, body: '429 Too Many Requests\n' },
    says: [/too many requests/, /wait|minutes/i],
  },
  'a host that does not exist': {
    canvas: { failure: 'ENOTFOUND' },
    says: [new RegExp(`no server .*${HOST}`), /online/],
  },
  'a refused connection': {
    canvas: { failure: 'ECONNREFUSED' },
    says: [new RegExp(`${HOST} refused the connection`), /coursewright init/],
  },
  'a timeout': {
    canvas: { failure: 'TIMEOUT' },
    says: [new RegExp(`${HOST} did not answer in time`), /browser/],
  },
  'an answer that is a web page': {
    canvas: { status: 200, body: '<!DOCTYPE html><title>Sign in</title>' },
    says: [/not as Canvas does/, /browser/],
  },
  'a failure of Canvas itself': {
    canvas: { status: 502, body: '<html><body>Bad Gateway</body></html>' },
    says: [/502/, /later/],
  },
};

describe('a Canvas error in the terminal', () => {
  let dir;

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-errors-'));
    const write = (file, content) => {
      fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
      fs.writeFileSync(path.join(dir, file), content);
    };
    write('course.config.yml', 'title: Fixture\nlanguage: en\n');
    write('course/01-intro/_category_.json', '{ "label": "Intro" }\n');
    write('course/01-intro/01-welcome.md', '---\ntitle: Welcome\n---\n\nHi.\n');
    write('course/01-intro/02-more.md', '---\ntitle: More\n---\n\nMore.\n');
    // A clean checkout, so git has nothing to add to what a command says.
    for (const args of [
      ['init', '--quiet'],
      ['config', 'maintenance.auto', 'false'],
      ['add', '.'],
      [
        '-c',
        'user.name=Fixture',
        '-c',
        'user.email=fixture@example.com',
        'commit',
        '--quiet',
        '-m',
        'Fixture',
      ],
    ]) {
      const git = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
      assert.equal(git.status, 0, git.stderr);
    }
  });

  after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function run(command, canvas, { args = [], env = {} } = {}) {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        ['--require', CANVAS, CLI, ...args, command],
        {
          cwd: dir,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            CW_PROJECT_ROOT: dir,
            CANVAS_API_URL: `https://${HOST}`,
            CANVAS_API_TOKEN: TOKEN,
            CANVAS_COURSE_ID: '45083',
            CW_TEST_CANVAS: JSON.stringify(canvas),
            ...env,
          },
        },
      );
      let out = '';
      let err = '';
      child.stdout.on('data', (chunk) => (out += chunk));
      child.stderr.on('data', (chunk) => (err += chunk));
      child.on('error', reject);
      child.on('close', (code) => resolve({ command, code, out, err }));
    });
  }

  /** Every command against one Canvas, one after the other: they share a lock. */
  async function everyCommand(canvas, options) {
    const results = [];
    for (const command of COMMANDS) {
      results.push(await run(command, canvas, options));
    }
    return results;
  }

  for (const [name, { canvas, says, not }] of Object.entries(SITUATIONS)) {
    it(`says what ${name} means, for every command`, async () => {
      for (const { command, code, out, err } of await everyCommand(canvas)) {
        const label = `${command}: ${err}`;
        assert.equal(code, 1, label);
        for (const pattern of says) assert.match(err, pattern, label);
        if (not) assert.doesNotMatch(err, not, label);
        assert.match(err, new RegExp(`^\\[${command}\\] Error: `, 'm'), label);
        // No stack, no request path, nothing of the raw answer.
        assert.doesNotMatch(err, /\n\s+at |Node\.js v|\/api\/v1/, label);
        assert.doesNotMatch(err, /\{"|<title>|<html/, label);
        assert.doesNotMatch(out + err, new RegExp(`${TOKEN}|Bearer`), label);
        assert.equal(
          err.split('\n').filter((line) => line.trim()).length,
          1,
          label,
        );
      }
    });
  }

  it('adds the request and the stack with --verbose, never the token', async () => {
    for (const { command, code, out, err } of await everyCommand(
      SITUATIONS['a token Canvas refuses'].canvas,
      { args: ['--verbose'] },
    )) {
      assert.equal(code, 1);
      assert.match(err, /refused the token/, command);
      assert.match(err, /GET \/api\/v1\/courses\/45083\//, command);
      assert.match(err, /\n\s+at /, command);
      assert.doesNotMatch(out + err, new RegExp(`${TOKEN}|Bearer`), command);
    }
  });

  for (const [key, word] of [
    ['CANVAS_API_URL', /CANVAS_API_URL/],
    ['CANVAS_API_TOKEN', /CANVAS_API_TOKEN/],
  ]) {
    it(`names ${key} when it is the one missing from .env`, async () => {
      for (const { command, code, err } of await everyCommand(
        {},
        { env: { [key]: '' } },
      )) {
        assert.equal(code, 1, command);
        assert.match(err, word, command);
        assert.match(err, /coursewright init/, command);
        assert.doesNotMatch(err, /\n\s+at /, `${command}: ${err}`);
      }
    });
  }

  it('says it once per item and the remedy once, when it happens halfway', async () => {
    const { code, err } = await run('push', {
      writesOnly: true,
      failure: 'ECONNREFUSED',
    });

    assert.equal(code, 1);
    assert.match(err, new RegExp(`${HOST} refused the connection`));
    assert.equal(err.split('`npx coursewright init`').length - 1, 1, err);
    assert.doesNotMatch(err, /\/api\/v1|\n\s+at /);
  });
});
