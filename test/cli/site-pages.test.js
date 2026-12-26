const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { cliProject, page } = require('../helpers/cli-project');

/**
 * An `.mdx` file is a page of the website and nothing else (C-30 of the engine
 * review): no command takes it for an item, and `validate` reads it as a page.
 */

const MDX = `import Tabs from '@theme/Tabs';\n\n<Tabs>{1 + 1}</Tabs>`;
const FILES = {
  'course/01-a/01-one.md': page('One', 'See [two](02-two.md).'),
  'course/01-a/02-two.md': page('Two'),
  'course/01-a/03-tabs.mdx': page('Tabs', MDX),
  'course/01-a/04-four.md': page('Four'),
};
const lines = (output, pattern) =>
  output.split('\n').filter((line) => pattern.test(line));

describe('an .mdx file, to validate', () => {
  it('is one warning that it is on the website only', (t) => {
    const { run } = cliProject(t, FILES);
    const { status, output } = run('validate');
    assert.equal(status, 0, output);
    const named = lines(output, /03-tabs\.mdx/);
    assert.equal(named.length, 1, output);
    assert.match(named[0], /on the website only\. It never goes to Canvas/);
  });

  it('has its links read as those of a page', (t) => {
    const { run } = cliProject(t, {
      ...FILES,
      'course/01-a/03-tabs.mdx': page(
        'Tabs',
        '[ok](02-two.md) [gone](09-gone.md) ![no](_files/none.png)\n\n' +
          '[l](/none.pdf) <a href="08-away.md">x</a> `[code](07-code.md)`',
      ),
    });
    const { status, output } = run('validate');
    assert.equal(status, 1);
    assert.deepEqual(
      lines(output, /✗/).map((line) => line.replace(/^.*mdx: /, '')),
      [
        'broken link to "/none.pdf": static/ has no none.pdf',
        'broken link to "09-gone.md" (resolved: 01-a/09-gone.md)',
        'broken link to "08-away.md" (resolved: 01-a/08-away.md)',
        'referenced file not found: 01-a/_files/none.png',
      ],
    );
  });

  it('is a page others link to, with a warning for those that go elsewhere', (t) => {
    const { run } = cliProject(t, {
      ...FILES,
      'course/01-a/01-one.md': page('One', '[t](03-tabs.mdx#a) [n](05-n.mdx)'),
    });
    const { output } = run('validate');
    assert.deepEqual(
      lines(output, /✗/).map((line) => line.trim()),
      ['✗ 01-a/01-one.md: broken link to "05-n.mdx" (resolved: 01-a/05-n.mdx)'],
    );
    assert.equal(
      lines(output, /01-one\.md: links to an \.mdx page.*\(03-tabs\.mdx#a\)/)
        .length,
      1,
      output,
    );
  });

  // Built with Docusaurus 3.10: no page for it, and no word of its links.
  it('is not read in a folder nested too deep, where the website has no page', (t) => {
    const { run } = cliProject(t, {
      ...FILES,
      'course/01-a/05-sub/01-deep/01-x.mdx': page('X', '[x](gone.md) Quagga'),
    });
    const { status, output } = run('validate');
    assert.equal(status, 0, output);
    assert.match(
      output,
      /Skipping 01-a\/05-sub\/01-deep\/ and everything in it/,
    );
    assert.deepEqual(lines(output, /01-x\.mdx/), []);
    assert.doesNotMatch(run('search', 'quagga').output, /01-x\.mdx/);
  });

  it('cannot be linked to there', (t) => {
    const { run } = cliProject(t, {
      ...FILES,
      'course/01-a/01-one.md': page('One', '[x](05-sub/01-deep/01-x.mdx)'),
      'course/01-a/05-sub/01-deep/01-x.mdx': page('X'),
    });
    const { status, output } = run('validate');
    assert.equal(status, 1);
    assert.match(output, /01-one\.md: broken link to "05-sub/);
  });

  it('counts as a use of a file it shows', (t) => {
    const { run } = cliProject(t, {
      ...FILES,
      'course/01-a/03-tabs.mdx': page('Tabs', '![d](_files/d.png)'),
      'course/01-a/_files/d.png': 'png',
    });
    assert.doesNotMatch(run('validate').output, /nothing references/);
  });
});

describe('an .mdx file, to the commands on items', () => {
  it('keeps its name when the items around it are renumbered', (t) => {
    const { run, names } = cliProject(t, FILES);
    const { status, output } = run(
      ...['new-item', '-m', '1', '-t', 'page', '-n', 'New', '-p', '1'],
    );
    assert.equal(status, 0, output);
    assert.deepEqual(names('course/01-a'), [
      '01-new.md',
      '02-one.md',
      '03-tabs.mdx',
      '03-two.md',
      '05-four.md',
    ]);
  });

  it('follows a rename in its links, and is otherwise as it was', (t) => {
    const body = `[two](02-two.md)\n\n<Tabs   a={1}>\n  x</Tabs>\n`;
    const { run, read } = cliProject(t, {
      ...FILES,
      'course/01-a/03-tabs.mdx': page('Tabs', body),
    });
    run('rename-item', '--path', 'course/01-a/02-two.md', '-n', 'Second');
    assert.equal(
      read('course/01-a/03-tabs.mdx'),
      page('Tabs', body.replace('02-two', '02-second')),
    );
  });

  for (const args of [
    ['rename-item', '-n', 'New', '--path'],
    ['move-item', '--position', '1', '--path'],
    ['movetomodule-item', '--to-module', '1', '--path'],
    ['delete-item', '--yes', '--path'],
    ['split-item', '--line', '7', '--file'],
  ]) {
    it(`is refused by ${args[0]}`, (t) => {
      cliProject(t, FILES).refuses(
        [...args, 'course/01-a/03-tabs.mdx'],
        /\] Error: course\/01-a\/03-tabs\.mdx is a page of the website only/,
      );
    });
  }

  it('is refused by publish and unpublish, which say what to write', (t) => {
    const project = cliProject(t, FILES);
    for (const command of ['publish', 'unpublish']) {
      project.refuses(
        [command, 'course/01-a/03-tabs.mdx'],
        /page of the website only.*Write `published: false` in its frontmatter/,
      );
    }
    assert.equal(project.run('unpublish', '--all').status, 0);
    const files = project.snapshot();
    assert.match(files['course/01-a/01-one.md'], /published: false/);
    assert.equal(
      files['course/01-a/03-tabs.mdx'],
      FILES['course/01-a/03-tabs.mdx'],
    );
    assert.doesNotMatch(files['course/01-a/_category_.json'], /tabs/);
  });
});

describe('an .mdx file, to an export', () => {
  it('is no attachment, and a link to it keeps its words alone', (t) => {
    const { run, read } = cliProject(t, {
      ...FILES,
      'course/01-a/01-one.md': page('One', 'See [the tabs](03-tabs.mdx).'),
    });
    const { status, output } = run('export', '-f', 'md', '-o', 'out.md');
    assert.equal(status, 0, output);
    const text = read('out.md');
    assert.match(text, /See the tabs\./);
    assert.doesNotMatch(text, /mdx|Attachment/);
  });

  it('is refused by name', (t) => {
    cliProject(t, FILES).refuses(
      ['export', '-f', 'md', 'course/01-a/03-tabs.mdx'],
      /03-tabs\.mdx is a page of the website only: an export leaves/,
    );
  });
});

describe('an .mdx file, to check-links and search', () => {
  it('is read like any page', (t) => {
    const { run } = cliProject(t, {
      ...FILES,
      'course/01-a/03-tabs.mdx': page('Tabs', 'Zebra\n\n[x](gone.pdf)'),
    });
    const links = run('check-links');
    assert.equal(links.status, 1);
    assert.match(links.output, /03-tabs\.mdx:8 {2}gone\.pdf/);
    assert.match(run('search', 'zebra').output, /01-a\/03-tabs\.mdx/);
  });
});
