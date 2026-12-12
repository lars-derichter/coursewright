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

A course file can run code in two places, and neither needs anything to be
pushed or to reach Canvas.

- **MDX.** The website reads a `.md` page as GitHub Flavored Markdown, where
  braces and `import` are text, and compiles only an `.mdx` file as MDX
  (`markdown.format: 'detect'` in `lib/site/create-config.js`). In an MDX page
  an `import` or `export` line and a `{…}` expression are JavaScript: they run
  in Node when `npm run build` renders the page, and in the browser of everyone
  who opens it, in the preview and on the published site alike. A course that
  sets `markdown.mdx: true` in `course.config.yml` has every `.md` page compiled
  that way, the ones a pull from Canvas writes included; a pull escapes the
  braces it writes there, but not what anyone else adds.
- **HTML in a page.** Markdown keeps the HTML written in it, and the website
  serves a `.md` page's HTML as it stands. A `<script>` element in a page runs
  in the browser of everyone who opens it, in the preview and on the published
  site, and an `<iframe>` loads whatever address it names. Neither runs in Node
  during the build. Canvas removes a script when it saves a page; the website
  has no such filter.

Frontmatter is not such a place. gray-matter, which the CLI reads it with, and
the fork of it Docusaurus uses can run a block whose first line names a language
(`---js`) through a JavaScript engine. Coursewright refuses such a block before
either parser sees it, in the CLI (`parseFrontmatter` in
`lib/convert/frontmatter.js`, the one module that requires gray-matter) and in
the website build (`markdown.parseFrontMatter`): the command or the build stops
and names the file. The CLI's gray-matter also has every engine but YAML
removed, and is never handed a page's body to parse, so a block that slipped
past the refusal could not run either. Frontmatter is YAML only.

An `external_url` is a web address only. `validate` refuses any value that does
not start with `http://` or `https://`, or that holds a space or a backslash,
push sends none to Canvas, the website and the exports show one as text rather
than a link, and the VS Code extension's **Open External Link** does not open it
(`isWebUrl` in `lib/convert/web-url.js`). A `javascript:` address would
otherwise run in the site's origin, and a `file:` or `vscode:` one would open
something on the reader's machine.

`course.config.yml` runs code as well. Every file it lists under `commands:` is
loaded with `require` on each `npx coursewright` run inside the project,
`--help` included, before any command is chosen; see
[Custom Commands](docs/customisation.md#custom-commands).

This is accepted rather than fixed. Everything under `course/` is written by
whoever owns the repository, and anyone who can write a file there can already
edit an npm script, add a git hook, or simply run the CLI. MDX is what lets an
`.mdx` page use a component at all, and HTML in a page is part of markdown.

What follows from it is a habit rather than a setting. Treat a course tree the
way you treat a repository you are about to install dependencies in:

- Read course material you did not write before building it or starting the
  preview: a pull request against a public course repository, a folder a
  colleague sent you, a course that came from somewhere else. Look at every
  `.mdx` file, at `markdown:` and `commands:` in `course.config.yml`, at any
  `<script>` or `<iframe>` in a page, and, when `markdown.mdx` is on, at any
  `import`, `export` or `{…}` in a `.md` page.
