# Coursewright Course

A course written in markdown with
[Coursewright](https://github.com/lars-derichter/coursewright): one set of
pages, published as a website, as PDF and Word handouts, and straight into
Canvas LMS.

## Getting Started

You need [Node.js](https://nodejs.org/) 24 or later and git. If there is no
`node_modules/` in the course folder, as in one you cloned from GitHub, install
Coursewright first:

```bash
npm install
```

That puts the `coursewright` command in `node_modules/`, as
`npx coursewright new` does when it makes a course. Every command below needs
it: before that, `npx coursewright` finds nothing to run and offers to download
a release from the npm registry instead of the one this course installs, so
answer no and install first.

`npm install` ends by counting vulnerabilities. That is expected: they are in
the tools that build the website on your own computer, not in the pages your
students read. Never run the `npm audit fix --force` it may suggest, which can
break the course's tooling. The lines that start with `npm warn` need nothing
from you either.

Then make the course your own, if you have not done so while it was made. The
setup wizard asks for the course name, the language and the look, and replaces
this README with one for your course:

```bash
npx coursewright setup
```

Start the live preview of the website, at `localhost:3000`:

```bash
npm start
```

## What Is Where

- `course/`: the course itself, one numbered folder per module. The tutorial
  module `01-getting-started/` walks through the whole workflow; remove it once
  you no longer need it.
- `context/`: the writing style guide and the course context, which you and your
  AI assistant write from.
- `evaluations/` and `sources/`: tests, lesson plans and notes. Neither is
  published.
- `course.config.yml`: the course name, language, colours and export style.

The course is under git on your computer. Put it on GitHub when you want a
backup there, or the website:
[Git and GitHub](https://github.com/lars-derichter/coursewright/blob/main/docs/git-and-github.md)
has the steps.

The
[Coursewright documentation](https://github.com/lars-derichter/coursewright/tree/main/docs)
covers the rest: your first course, the VS Code extension, Canvas sync and
exporting. The tutorial module is also online at
[coursewright.md](https://coursewright.md/). After `npm install` the same
documentation is in `node_modules/coursewright/docs/`.

## Updating Coursewright

Coursewright is a dependency like any other: `npm install coursewright@latest`
moves the course to the newest release, and so does merging the pull request
Dependabot opens for it. Then bring the files Coursewright keeps in this
repository up to date: the two workflows in `.github/workflows/`, a block in
`.gitignore`, a section of `AGENTS.md` and the skills in `.agents/skills/`. What
you changed in them is kept.

```bash
npx coursewright upgrade
```

`npx coursewright upgrade --dry-run` shows what it would change first, and
`npx coursewright check` warns when those files lag the installed version. With
an AI assistant, `/project-update` does the whole update: it reads what the new
release changes for your course, merges it into the files you edited, runs the
checks and commits.
