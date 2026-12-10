const js = require('@eslint/js');
const globals = require('globals');

// Formatting is Prettier's job (see .prettierrc.json); ESLint only reports
// defects. ESLint 9 skips node_modules by default but does not read
// .gitignore, so generated directories are listed explicitly.
module.exports = [
  {
    ignores: [
      'build/',
      '.docusaurus/',
      'exports/',
      '.vscode-test/',
      // The course project this repository builds its demo site from.
      'starter/build/',
      'starter/.docusaurus/',
      'starter/exports/',
      'starter/node_modules/',
    ],
  },
  js.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'commonjs',
      globals: globals.node,
    },
    rules: {
      'no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
  // The Canvas seam: the core may not require the Canvas zone (lib/canvas/,
  // lib/sync/, cli/canvas/); Canvas may require the core. One file names the
  // zone on the core's behalf, the composition root cli/builtin-modules.js.
  // Tests and vscode/ are outside the rule on purpose; docs/architecture.md
  // says why.
  //
  // The path has to be relative and run through a folder called `sync` or
  // `canvas`: a package is never the zone, whatever it is called
  // (`csv-parse/sync`, `canvas`). It is read from `require`, `require.resolve`
  // and `import()`, as a string or as a template without a placeholder in
  // front of the folder; a path put together at run time is the blind spot.
  {
    files: ['cli/**/*.js', 'lib/**/*.js', 'src/**/*.js', 'scripts/**/*.js'],
    ignores: [
      'lib/canvas/**',
      'lib/sync/**',
      'cli/canvas/**',
      'cli/builtin-modules.js',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        ...[
          "CallExpression[callee.name='require'][arguments.0.value",
          "CallExpression[callee.name='require'][arguments.0.quasis.0.value.raw",
          "CallExpression[callee.object.name='require'][arguments.0.value",
          "CallExpression[callee.object.name='require'][arguments.0.quasis.0.value.raw",
          'ImportExpression[source.value',
          'ImportExpression[source.quasis.0.value.raw',
        ].map((path) => ({
          selector: `${path}=/^\\.{1,2}\\/(.*\\/)?(sync|canvas)(\\/|$)/]`,
          message:
            'The core does not require the Canvas zone (lib/canvas/, lib/sync/, cli/canvas/). Reach it through a registry instead; see docs/architecture.md#the-canvas-seam.',
        })),
      ],
    },
  },
];
