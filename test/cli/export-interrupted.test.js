const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const { CLI, cliProject, page } = require('../helpers/cli-project');

/**
 * An export that is stopped before it has started pandoc.
 *
 * By then it has written the text of the pages to a working file among the
 * temporary files of the system, and made the folder pandoc runs in. A signal
 * that found it there ended it, and both stayed. The export is held at that
 * moment, with its folder just made, until the signal is sent; what it does
 * once pandoc runs is test/export/pandoc.test.js.
 */
describe(
  'an export that is stopped before it starts pandoc',
  {
    skip:
      process.platform === 'win32' &&
      'the stand-in for pandoc is a shell script, and there are no signals',
  },
  () => {
    for (const signal of ['SIGINT', 'SIGTERM']) {
      it(`leaves no working file behind on ${signal}`, async (t) => {
        const project = cliProject(t, {
          'course/01-a/01-page.md': page('Page', 'The text of the page.'),
          // Beside the project: what the run holds its temporary files in, the
          // stand-in for pandoc and the code that holds the export.
          'scratch/temp/.keep': '',
          'scratch/bin/.keep': '',
        });
        const scratch = path.join(project.dir, 'scratch');
        const temp = path.join(scratch, 'temp');
        fs.rmSync(path.join(temp, '.keep'));
        const waits = path.join(scratch, 'waits');
        const sent = path.join(scratch, 'sent');
        fs.writeFileSync(
          path.join(scratch, 'bin', 'pandoc'),
          [
            '#!/bin/sh',
            'case "$1" in --version) echo "pandoc 3.8"; exit 0 ;; esac',
            // Until the signal ends it, as pandoc ends on one.
            'exec sleep 60',
            '',
          ].join('\n'),
          { mode: 0o755 },
        );
        fs.writeFileSync(
          path.join(scratch, 'hold.js'),
          `const fs = require('fs');
           const { mkdtempSync } = fs;
           fs.mkdtempSync = (...args) => {
             const made = mkdtempSync(...args);
             if (!/coursewright-export-/.test(made)) return made;
             fs.writeFileSync(process.env.CW_TEST_WAITS, '');
             const clock = new Int32Array(new SharedArrayBuffer(4));
             while (!fs.existsSync(process.env.CW_TEST_SENT)) {
               Atomics.wait(clock, 0, 0, 20);
             }
             return made;
           };\n`,
        );

        const { CI: _ci, ...own } = process.env;
        const child = spawn(
          process.execPath,
          [
            '--require',
            path.join(scratch, 'hold.js'),
            CLI,
            'export',
            '-f',
            'docx',
          ],
          {
            cwd: project.dir,
            env: {
              ...own,
              CW_PROJECT_ROOT: project.dir,
              PATH: `${path.join(scratch, 'bin')}${path.delimiter}${own.PATH}`,
              TMPDIR: temp,
              CW_TEST_WAITS: waits,
              CW_TEST_SENT: sent,
            },
            stdio: ['ignore', 'pipe', 'pipe'],
          },
        );
        let output = '';
        child.stdout.on('data', (chunk) => (output += chunk));
        child.stderr.on('data', (chunk) => (output += chunk));
        const ended = new Promise((resolve) =>
          child.on('close', (code, by) => resolve({ code, by })),
        );
        /** The export's own files among the temporary ones. */
        const working = () =>
          fs
            .readdirSync(temp)
            .filter((name) => /^course(wright)?-export-/.test(name))
            .map((name) => name.replace(/-[^-]*$/, ''))
            .sort();
        try {
          const held = await new Promise((resolve) => {
            const poll = setInterval(() => {
              if (!fs.existsSync(waits) && child.exitCode === null) return;
              clearInterval(poll);
              resolve(fs.existsSync(waits));
            }, 20);
          });
          assert.ok(held, `the export never made its folder:\n${output}`);
          // The moment the test is about: both are there, and pandoc is not.
          assert.deepEqual(working(), [
            `course-export-${child.pid}`,
            'coursewright-export',
          ]);
          child.kill(signal);
          fs.writeFileSync(sent, '');
          const { code, by } = await ended;
          assert.deepEqual({ code, by }, { code: 1, by: null }, output);
          assert.match(
            output,
            new RegExp(`pandoc was stopped by ${signal}\\.`),
          );
          assert.deepEqual(working(), []);
          // Nor a half-written document beside where the export goes.
          assert.deepEqual(
            fs.existsSync(path.join(project.dir, 'exports'))
              ? project.names('exports')
              : [],
            [],
          );
        } finally {
          if (child.exitCode === null && child.signalCode === null) {
            child.kill('SIGKILL');
          }
        }
      });
    }
  },
);
