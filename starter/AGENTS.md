# AGENTS.md

Guidance for AI coding agents working in this course repository.

<!-- coursewright:begin: npx coursewright upgrade keeps this section current -->

This is a Coursewright course project: the course is written as markdown in
`course/`, served as a website, exported to PDF and Word, and synced with Canvas
LMS. The tooling is not in this repository. It is the npm package
`coursewright`, installed into `node_modules/` by `npm install` and run as
`npx coursewright`.

## Before Anything Else

Run `npm install` once in a fresh clone. Until then there is no `coursewright`
command, and a bare `npx coursewright` offers to download a release from the npm
registry instead of the one this course installs: answer no. To check whether
the CLI is there without that risk, run
`npx --no-install coursewright --version`.

`npm install` ends with a count of vulnerabilities and suggests
`npm audit fix --force`. Never run it and never suggest it: the advisories are
in the tooling that builds the website, and forcing a fix replaces or downgrades
the packages the course runs on.
[`troubleshooting.md`](node_modules/coursewright/docs/troubleshooting.md#npm-install-reports-vulnerabilities)
has the details.

## Where the Tool Is Documented

- `npx coursewright --help` lists every command;
  `npx coursewright <command> --help` lists its flags.
- The full documentation ships with the package, in
  [`node_modules/coursewright/docs/`](node_modules/coursewright/docs/README.md).
  Read [`limitations.md`](node_modules/coursewright/docs/limitations.md) before
  saying what the tool can or cannot do, and point at
  [`backups.md`](node_modules/coursewright/docs/backups.md) before suggesting a
  destructive command (`reset-canvas`, `reset-sync-state`, a prune flag).
- `npx coursewright paths` prints where the package keeps its export styles,
  themes, templates, docs and skills. Ask it rather than guessing a path.
- The skills in `.agents/skills/` are packaged workflows such as
  `/lesson-design` and `/proofread`. `npx coursewright skills status` says
  whether they are current with the installed engine.

## Before Handing Work Back

- `npm run format` on the markdown you wrote. Prettier owns wrapping; never wrap
  prose by hand.
- `npx coursewright check` after touching `course/`: frontmatter, links, the
  glossary, and whatever `checks.extra` in `course.config.yml` adds.
- `npm run build` when a change could break the website. A broken internal link
  fails it.
- `.env` holds the Canvas credentials and is never committed.
  `.canvas-sync.json` is committed: a sync that changes it leaves a change to
  commit with the content that caused it. Never run `sync`, `push` or `pull`
  unless the author asked for it.

## Updating Coursewright

Coursewright is a dependency in `package.json`. After it moves to a new version
(`npm install coursewright@latest`, or a Dependabot pull request), run
`npx coursewright upgrade`: it brings the files the engine keeps in this
repository up to date (the workflow callers in `.github/workflows/`, a block in
`.gitignore`, the engine's scripts in `package.json`, this section of
`AGENTS.md`, and the skills) and keeps whatever the author changed in them.
`npx coursewright check` warns when they lag the installed version.
`/project-update` does the whole update: it reads the changelog between the two
versions, merges the release's changes into the parts the upgrade kept, runs the
checks and commits at points the author approved. Offer it when the author asks
to update Coursewright.

<!-- coursewright:end: write guidance of your own outside this section -->

## Which Guide Governs What You Write

- **`course/` and `evaluations/`: read
  [`context/writing-style.md`](context/writing-style.md) first, every session.**
  It defines the language, tone, structure, headings, callouts and punctuation
  for student-facing content. Apply it from the first draft. If the author asks
  you to change how you write, offer to run `/writing-style-update` so the
  preference lands there as a durable rule.
- **Lesson design and module generation: read
  [`context/course-context.md`](context/course-context.md) first.** It describes
  the course itself: learning goals, assessment, pedagogy, module conventions
  and scope. A section still marked `TODO` means: get the fact from the
  repository or the author, and offer to save it back with
  `/course-context-update`.
- `sources/` (lesson plans, notes, drafts) takes the colleague-facing register
  of the same guide.
