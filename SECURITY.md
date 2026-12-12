# Security Policy

This policy covers the **Coursewright tooling** (the CLI, the libraries under
`lib/`, the Docusaurus site, and the VS Code extension) as published at
[lars-derichter/coursewright](https://github.com/lars-derichter/coursewright).

It does not cover the course material in a repository that installs the tooling,
and it does not cover your Canvas instance. Problems with Canvas itself belong
with Instructure or with your institution's IT department.

## Supported Versions

Only the latest release is supported. A fix ships as a new version of the npm
package `coursewright`, which a course installs with
`npm install coursewright@latest` followed by `npx coursewright upgrade` (see
[Updating your project](docs/updating-your-project.md)). There are no long-lived
release branches and no backports.

## Reporting a Vulnerability

Please report privately, not in a public issue:

1. Go to the
   [Security tab](https://github.com/lars-derichter/coursewright/security) of
   the project.
2. Click **Report a vulnerability**, or use
   [this direct link](https://github.com/lars-derichter/coursewright/security/advisories/new).

A useful report includes the version or commit you are on, what an attacker
could do, and the smallest set of steps that shows the problem. Include the
platform if it matters. Leave out any real credentials. See below.

If GitHub's private reporting is unavailable to you, open a public issue saying
only that you have a security report and asking for a private channel. Do not
describe the vulnerability there.

## What Happens Next

This is a single-maintainer project, so treat the following as intent rather
than a guarantee: an acknowledgement within a week, a fix on `main` once the
problem is confirmed, and a published advisory when the issue affects people who
already copied the template. You will be credited in the advisory unless you
would rather not be. There is no bug bounty.

## Handling Your Canvas API Token

The most sensitive thing this project touches is your own Canvas API token. It
acts with your full Canvas permissions: for a lecturer that means every course
you can edit, and for an admin it means considerably more.

- The token lives in `.env`, which is gitignored and is the only file in this
  project holding a credential. It does not belong in a commit. See
  [Canvas setup](docs/canvas-setup.md).
- `.canvas-sync.json` is committed on purpose and carries no credential: Canvas
  ids, your instance URL, the course id. None of that is secret, but it does
  name your institution and which course you are working on, which is worth
  knowing before you make a course repository public.
- Never paste a token into an issue, a pull request, a screenshot, or a log
  excerpt. `--verbose` output can contain request details, so read it before you
  share it.
- If a token was exposed, revoke it immediately in Canvas under **Account →
  Settings → Approved Integrations**, then generate a new one. Revoking is
  enough; you do not need to wait for anyone here.
- Give the token an expiry date when you create one, and prefer an account with
  no more access than the courses you actually sync.

## Markdown in `course/` Is Executable

A course file can run code in three places, and none of them needs anything to
be pushed or to reach Canvas.

- **The CLI's frontmatter parser.** gray-matter ships with its JavaScript engine
  enabled. A file whose frontmatter block opens with `---js` rather than `---`
  has that block **executed** when the file is parsed, with whatever permissions
  the person who typed the command has. Most commands read course files through
  `parseFrontmatter` in `lib/convert/frontmatter.js`; `merge-items`,
  `rename-item` and `split-item` call gray-matter directly, with the same
  engine. `npx coursewright search` is enough to run such a block. So is
  `validate`.
- **The website build's frontmatter parser.** Docusaurus reads frontmatter with
  its own copy, `@11ty/gray-matter`, a fork that keeps the same JavaScript
  engine. `npm start` and `npm run build` therefore run a `---js` block too,
  independently of the CLI.
- **MDX.** The website reads a `.md` page as GitHub Flavored Markdown, where
  braces and `import` are text, and compiles only an `.mdx` file as MDX
  (`markdown.format: 'detect'` in `lib/site/create-config.js`). In an MDX page
  an `import` or `export` line and a `{…}` expression are JavaScript: they run
  in Node when `npm run build` renders the page, and in the browser of everyone
  who opens it, in the preview and on the published site alike. A course that
  sets `markdown.mdx: true` in `course.config.yml` has every `.md` page compiled
  that way, the ones a pull from Canvas writes included.

`course.config.yml` runs code as well. Every file it lists under `commands:` is
loaded with `require` on each `npx coursewright` run inside the project,
`--help` included, before any command is chosen; see
[Custom Commands](docs/customisation.md#custom-commands).

Two details about the frontmatter route, both verified rather than reasoned
about:

- The executed block does not have to yield usable frontmatter. A block whose
  side effect is the whole point parses to an empty object and runs anyway, so
  such a file does not need to look plausible to work.
- It is the parse that runs it, not any later step. Reading the file is the
  whole of the exposure.

This is accepted rather than fixed. Everything under `course/` is written by
whoever owns the repository, and anyone who can write a file there can already
edit an npm script, add a git hook, or simply run the CLI. Turning the engines
off would raise no wall that is not already down, and MDX is what lets an `.mdx`
page use a component at all. Nothing in this project needs a `---js` block, so
turning that engine off would break nobody's course either way.

What follows from it is a habit rather than a setting. Treat a course tree the
way you treat a repository you are about to install dependencies in:

- Read course material you did not write before running any `npx coursewright`
  command over it, or starting the preview: a pull request against a public
  course repository, a folder a colleague sent you, a course that came from
  somewhere else. Look at the frontmatter, and at any `import`, `export` or
  `{…}` in the body.
- Nothing here needs a `---js` block, so finding one is reason enough to delete
  it.
