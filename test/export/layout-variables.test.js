const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const {
  defaultsLayout,
  layoutVariables,
} = require('../../lib/export/layout-variables');

describe('layoutVariables', () => {
  for (const [typed, length] of [
    ['2cm', '2cm'],
    ['2.5cm', '2.5cm'],
    ['.75in', '.75in'],
    ['20 mm', '20mm'],
    ['36PT', '36pt'],
    ['0cm', '0cm'],
  ]) {
    it(`takes margin=${typed} for all four sides`, () => {
      assert.deepEqual(layoutVariables({ margin: typed }), {
        margin: { rest: length },
      });
    });
  }

  for (const typed of ['2', 'wide', '', '2,5cm', '-1cm', '2cm 3cm', '2cm)']) {
    it(`refuses margin=${typed}, naming the form it takes`, () => {
      assert.throws(() => layoutVariables({ margin: typed }), {
        name: 'RefusalError',
        message: /is not a length.*mm, cm, in, pt or em.*--var margin=2cm/,
      });
    });
  }

  for (const [typed, name] of [
    ['a4', 'a4'],
    ['A5', 'a5'],
    ['a11', 'a11'],
    ['a4paper', 'a4'],
    ['letter', 'us-letter'],
    ['Letter', 'us-letter'],
    ['legal', 'us-legal'],
    ['us-letter', 'us-letter'],
    ['iso-b5', 'iso-b5'],
    ['presentation-16-9', 'presentation-16-9'],
  ]) {
    it(`hands papersize=${typed} on as ${name}`, () => {
      assert.deepEqual(layoutVariables({ papersize: typed }), {
        papersize: name,
      });
    });
  }

  for (const typed of ['a12', 'big', '', '21cm', 'constructor', 'a4"']) {
    it(`refuses papersize=${typed}, naming the forms it takes`, () => {
      assert.throws(() => layoutVariables({ papersize: typed }), {
        name: 'RefusalError',
        message: /is not a paper size.*a0 to a11, letter.*us-letter/,
      });
    });
  }

  it('leaves every other variable as typed', () => {
    const variables = { mainfont: 'Georgia', fontsize: '12pt', 'x-y': '2' };
    assert.deepEqual(layoutVariables(variables), variables);
    assert.deepEqual(layoutVariables(), {});
  });
});

describe('defaultsLayout', () => {
  const FILE = 'sources/export-style/defaults.yml';

  it('converts the two a defaults.yml has as --var has them', () => {
    assert.deepEqual(
      defaultsLayout({ margin: '2cm', papersize: 'letter', x: 1 }, {}, FILE),
      { margin: { rest: '2cm' }, papersize: 'us-letter' },
    );
    assert.deepEqual(defaultsLayout({ fontsize: '12pt' }, {}, FILE), {});
    assert.deepEqual(defaultsLayout({}, {}, FILE), {});
  });

  it('leaves out what --var gives, whatever the file has there', () => {
    assert.deepEqual(
      defaultsLayout(
        { margin: 'wide', papersize: 'letter' },
        { margin: '1cm' },
        FILE,
      ),
      { papersize: 'us-letter' },
    );
  });

  it('leaves a margin per side as the template takes it', () => {
    assert.deepEqual(
      defaultsLayout({ margin: { left: '3cm', rest: '2cm' } }, {}, FILE),
      {},
    );
  });

  it('refuses another form, naming the file', () => {
    for (const [variables, message] of [
      [
        { margin: 2 },
        /^`margin: 2` in sources\/export-style\/defaults\.yml is not a length/,
      ],
      [
        { papersize: 'big' },
        /^`papersize: big` in sources\/.* is not a paper size/,
      ],
    ]) {
      assert.throws(() => defaultsLayout(variables, {}, FILE), {
        name: 'RefusalError',
        message,
      });
    }
  });
});
