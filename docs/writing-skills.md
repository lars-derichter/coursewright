# Writing Your Own Skills

The bundled [skills](ai-assistants.md) don't cover everything, and they don't
have to: a skill is a plain markdown file, and your AI assistant can write one
for you, following the file layout, shared template and naming rules below.

Using the bundled skills needs none of this. Start at
[AI assistants](ai-assistants.md) instead.

## Asking an Assistant to Write One

Say what you want automated and point the assistant at this page. For example:

> Create a new skill in `.agents/skills/announcement-draft/SKILL.md` that drafts
> a short "what changed this week" student announcement from the git log. Follow
> the conventions in `node_modules/coursewright/docs/writing-skills.md`, and
> look at `.agents/skills/lesson-summarize/SKILL.md` for a model.

The [ideas list](roadmap.md) has more candidates.

## Where Skills Live

Skills live in `.agents/skills/<name>/SKILL.md` (`.claude/skills` is a committed
symlink to the same directory). The frontmatter (`name`, `description` and
`compatibility`) is the portable [Agent Skills](https://agentskills.io) format,
so the same files work in every tool that reads skills. `$ARGUMENTS` is
substituted by Claude Code and Codex, and reads as an obvious placeholder
anywhere else.

## The Shared Template

The shipped skills follow a shared template; new ones should too, so they stay
predictable for both the reader and the model:

- **Frontmatter**: `name` (matching the folder) and a `description` that says
  what the skill does, where it writes, and the approval gate if any, ending in
  four to six quoted trigger phrases: two or three in English first, then the
  same request in your course language (the shipped skills add Dutch). English
  leads because the skill itself is written in English; the second language is
  what makes the skill fire on how you actually ask for it. Then a
  `compatibility` line, which says what the skill needs from the place it is
  installed in. The line is recommended for a skill of your own and required for
  the shipped ones: `test/repository/skills-frontmatter.test.js` holds every
  shipped skill to these three fields. It runs in the Coursewright repository
  alone, so nothing checks a skill you write in your course. When a skill is
  borderline, make it layout-only and its CLI part conditional. The line holds
  one of two values, character for character:
  - `Needs only the Coursewright project layout (course/, context/, sources/, evaluations/); uses the Coursewright CLI when it is installed.`
    for a **layout-only** skill: its job can be done with the project folders
    and the two guides in `context/`, and a CLI call in it is a check or a
    convenience.
  - `Requires the Coursewright CLI (npx coursewright), installed in a Coursewright project.`
    for a **CLI-bound** skill: what it produces comes out of the engine (an
    export, `npx coursewright setup`, a shipped style or template).
- **Section order**: H1 (the name with the hyphens as spaces, in title case), a
  2–4-line intro, `## Input` (only when the skill takes arguments), `## Steps`,
  `## Rules`, and a bare `$ARGUMENTS` line at the end.
- **Approval gates** only when a skill writes something worth reviewing first.
  Split `## Steps` into `### Phase A: <Verb> (Writes Nothing)` and
  `### Phase B: <Verb> (Only After Approval)`, and end Phase A with the
  canonical pair: "Adjust on request and stay in Phase A. Stop. Wait for
  explicit approval before starting Phase B."
- **Check for the CLI before using it.** A skill can end up in a repository that
  follows the folder layout and never installed the engine, so a skill that runs
  or recommends an `npx coursewright` command first finds out whether the CLI is
  there, with the canonical sentence: "Run
  `npx --no-install coursewright --version`: it prints a version number when the
  Coursewright CLI is installed in this project, and fails when it is not." The
  `--no-install` is not optional. In a project without the engine, a bare
  `npx coursewright` makes npx offer to download whatever release the registry
  has, which answers for that release and not for the project.
  `test/repository/skills-frontmatter.test.js` fails a layout-only skill that
  names an `npx coursewright` command anywhere and lacks the sentence, so
  describe what a command does in words where the skill neither runs nor
  recommends it.
  - A CLI-bound skill opens its first step with that sentence and follows it
    with: "Without the CLI, stop and tell the author in one sentence that this
    skill needs it: `npm install` in a course project,
    `npm install coursewright` in a repository that has only the folder layout."
  - A layout-only skill carries the sentence in a `**CLI.**` bullet under
    `## Rules`, directly after `**Language.**`. When the skill runs a command
    itself, the bullet goes on: "Without the CLI, skip each `npx coursewright`
    command and say in the report what went unchecked or undone because of it
    ("not validated: the Coursewright CLI is not installed here"): a skipped
    check is never reported as passed." Each step that runs a command then says
    what the skill does in its place: the same check by hand where that is
    reliable, and otherwise what stays undone, with the command that finishes it
    once the CLI is installed. When the skill only recommends a command, the
    bullet names the step that depends on the answer instead.
  - An npm script is no safer an assumption than the CLI. `npm run format`
    exists only where the project's `package.json` defines it, so a skill runs
    it "when the project's `package.json` defines that script". Write the
    preview, the site build and the link check as `npx coursewright preview`,
    `npx coursewright build` and `npx coursewright check-links`, which every
    installed engine has, and never as `npm start`, `npm run build` or a script
    of this repository's own such as `npm run lint:links`.
    `test/repository/skill-commands.test.js` fails a shipped skill that names an
    `npm run` script the starter does not define or an `npx coursewright`
    command the CLI does not register.
- **State each rule once.** A rule already carried by a step does not reappear
  under `## Rules`; drop the Rules section if nothing is left.
- **Defer, don't copy.** Content owned by `context/writing-style.md`,
  [frontmatter.md](frontmatter.md), or `context/course-context.md` is
  referenced, never inlined; copies drift. Dense reference payloads (format
  specs, protocol details) go in a `references/` file inside the skill folder,
  read on demand. Work the model should not do by hand (checking a generated
  file, diffing two versions of it) goes in a `scripts/` file the skill runs
  with `node`, on Node built-ins only: the skill folder has no `node_modules` to
  resolve a package from. A script of a skill Coursewright ships has its test in
  `test/skills/` of the Coursewright repository, where `npm test` covers it.
  `study-pack-build` is the model: `scripts/pack-tool.js` and
  `test/skills/pack-tool.test.js`.
- **Never reach a file through the skill's own location.** A skill can sit in
  the project, in a plugin or in a home folder, so a relative link that climbs
  out of the skill folder (`../../../context/writing-style.md`) resolves in only
  one of those. `test/repository/skills-paths.test.js` holds the shipped skills
  to the rules below. It runs in the Coursewright repository alone, so a skill
  of your own that breaks one is caught by nothing, and works only where its
  links resolve.
  - A project file (the two guides in `context/`, anything under `course/`,
    `sources/` or `evaluations/`) is written as a path from the project root, in
    code formatting and without a link: `context/writing-style.md`.
  - A file the engine ships is found through the CLI, which answers the same in
    a course made from the 1.x template and in a project that installs the
    engine. Write a doc as `<docs>/frontmatter.md` and say once where `<docs>`
    is, in an `**Engine files.**` bullet under `## Rules`, after `**Language.**`
    and `**CLI.**`, with the canonical sentence: "`<docs>` is the folder the
    engine ships its docs in: `npx --no-install coursewright paths --json`
    prints it under `docs`." A layout-only skill adds the fallback for a
    repository without the CLI: "When that command fails, the CLI is not
    installed: read `<docs>/<file>` at
    `https://raw.githubusercontent.com/lars-derichter/coursewright/main/docs/<file>`."
    `<templates>`, `<exportStyles>` and `<themes>` are written the same way,
    under the keys `templates`, `exportStyles` and `themes`. A layout-only skill
    that copies a template falls back to
    `https://raw.githubusercontent.com/lars-derichter/coursewright/main/templates/<file>`.
  - A file of the skill's own, in `references/` or `scripts/`, keeps its
    relative link: it travels with the skill. Run a script as
    `node <skill folder>/scripts/<name>.js` and say beside the first use that
    "`<skill folder>` is the folder this `SKILL.md` is in". The script finds the
    project from its arguments or the working directory, by the
    `course.config.yml` marker, and never from its own location.
  - Another skill is named as `/name`.
- **Course-agnostic.** No hardcoded course vocabulary, module names, or paths
  that exist in only one course; course facts come from `course-context.md` at
  runtime.
- **Language-agnostic.** The skill's own instructions are English; the language
  it writes _in_ comes from `writing-style.md` at runtime, never from the skill.
  Say so in one `**Language.**` bullet at the top of `## Rules`, as the shipped
  skills do, and let examples lead with English while carrying the same example
  in your course language where that helps the model match it.
- **Temp files** go to the session scratchpad, never `/tmp`. Build zips and
  binaries there and copy them into the repo (cloud-synced folders can reject
  direct writes).

## Naming

Skill names are `<object>-<verb>`, object first, so skills about the same thing
share a prefix and sort together: `/lesson` finds the whole authoring pipeline,
`/issue` the whole queue. The object comes first because it is the part you
know; the verb is the part you would have to guess, and prefix matching keys on
the first segment.

The verb comes last, from a small vocabulary: `design` for gated interactive
authoring, `build` for generation from an approved source, `init` for building a
configuration from ground truth (the repo, an interview, a reference document),
`update` for changing a configuration already in place, whether from a direct
instruction (`/export-style-update`) or from decisions you settled during the
session (`/writing-style-update`), `report` and `fix` for the intake and
work-through ends of the issue queue, `summarize` for a condensed derivation of
an approved source, and `retro` for the after-teaching debrief. An `init` skill
is not one-shot: re-running it after the course changes is expected. Prefer an
existing verb for a new skill; coin one only when none fits.

Two kinds of name sit outside the pattern. Read-only report skills take a result
noun instead of a verb (`consistency-check`, `coverage-map`, `image-todos`). And
three names stay bare verbs because they are single words in universal use, and
because what they act on is whatever you hand them rather than a course object
worth putting first: `/commit`, `/proofread` and `/translate`.

`setup` sits outside the verb vocabulary too, and only `/course-setup` carries
it: an `init` skill builds one configuration file, setup configures the project
as a whole, and the name matches the `npx coursewright setup` command it drives.
One project, one skill; a single case, not a pattern.

To contribute a skill back to Coursewright itself, see
[Contributing](contributing.md).
