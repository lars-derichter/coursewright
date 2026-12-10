# Hosting Your Course on the Web

Your course is a website from the first local preview: Docusaurus serves it
while you write, started with **Course: Preview** in the Course Manager panel's
title bar (`npm start` is the terminal equivalent). Publishing that same site on
**GitHub Pages** is one repository setting and gives your students a stable,
free URL for the materials, whether or not the course uses Canvas at all.

Coursewright's own site, [coursewright.md](https://coursewright.md/), is the
course in the project repository's `starter/` folder, published exactly this
way, custom domain included.

The website only contains your `course/` folder. The `evaluations/` and
`sources/` folders are never built into the site, so your exam materials stay
out of the public version even though they live in the same repository.

This page assumes your course lives on GitHub, which
[your first course](first-course.md) sets up and
[git and GitHub basics](git-and-github.md) explains. One requirement carries a
price tag: publishing from a **private** repository needs a paid GitHub plan,
free for educators, as the next section explains.

## Public Site, Private Repository

The published website is **public**: anyone with the link can read it. Your
repository stays **private**, so your source files, exam materials, and Canvas
credentials are not exposed.

> [!IMPORTANT]
>
> GitHub Pages on a **private** repository requires a paid plan (GitHub Pro or
> higher). Educators and students get GitHub Pro for free through
> [GitHub Education](https://education.github.com). Apply there first if you
> haven't already.

## Setting It Up

Publishing is a repository setting, not a command. On GitHub, go to **Settings >
Pages** and set **Source** to **GitHub Actions**. That is the whole setup.

From then on, every push to your default branch rebuilds and republishes the
site. The workflow that does it, `.github/workflows/deploy.yml`, ships with the
project and needs no editing. GitHub Pages tells it which address your
repository publishes to, so it builds the site for
`https://YOUR-USERNAME.github.io/your-project-name/` without anything being
written into `docusaurus.config.js`. That is also why an upstream update can
never send your site to the wrong address.

In a project that installs Coursewright as a dependency, that file is a few
lines that call the deploy workflow in Coursewright's own repository, at
`lars-derichter/coursewright/.github/workflows/deploy.yml@v2`. The steps
themselves live there, so they improve with every 2.x release without a change
in your repository, and `@v2` keeps a 3.0 release from reaching your site until
you move to it. The caller grants the token the three permissions publishing
needs, `contents: read`, `pages: write` and `id-token: write`, and passes no
secret. A course made from the 1.x template carries the whole workflow instead.

Know what that call is: steps written in another repository, running in yours.
`v2` is a tag the Coursewright repository moves at every 2.x release, so each
run uses whatever that tag points at on the day, without a change you made or
reviewed. Those steps can read everything in your repository, `evaluations/` and
`sources/` included, and publish your Pages site; they cannot write to the
repository, and they get no secret, because the caller passes none. The same
goes for the course checks, with read access alone. If you would rather review
each version before it runs, replace `@v2` in both files in `.github/workflows/`
with the full commit SHA of a release. `npx course upgrade` then reports the two
files as edited and leaves them alone, and moving to a later release is an edit
you make yourself.

Watch the first run under the **Actions** tab. When it finishes, your site is
live.

Until you switch Pages on, the workflow still starts on every push, sees that
publishing is off, and skips the build. A course that never publishes collects
skipped runs rather than failed ones.

## The Other Workflows

A project that installs Coursewright as a dependency ships with one more
workflow; a course made from the 1.x template has four, and only one of them is
yours.

**Course checks** runs on every push, whether or not Pages is on. It validates
your course material and builds the site, which is how a page that cannot
compile reaches you on the push that wrote it rather than as a failed deploy
months later. When it goes red, something in `course/` needs fixing, and the log
names the file. Like the deploy workflow, it calls the one in Coursewright's
repository, at `course-checks.yml@v2`.

The other three are in a course made from the 1.x template only. **Checks** is
the test suite of the tooling itself, and it is switched off in your project. It
only runs in the Coursewright repository, because it reads files you are meant
to replace. You will see it listed as skipped; that is correct and needs nothing
from you.

**Release** and **Release Extension** publish the tooling and its VS Code
extension when the Coursewright repository tags a new version. Both are switched
off in your project the same way, so a tag you push for your own course
publishes nothing.

## Using Your Own Domain

If you own a domain and want to use it instead of the `github.io` address, enter
it under **Settings > Pages** and point your domain's DNS at GitHub Pages.
Nothing in your repository changes: the deploy workflow reads the domain back
from GitHub, so the next push builds the site for it, and no `CNAME` file is
involved. See
[GitHub's custom domain guide](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site).

## Troubleshooting

The common website failures also sit with everything else that can go wrong, in
[troubleshooting](troubleshooting.md#the-website).

If the deploy fails, open the failed run under the **Actions** tab to read the
log. The most common cause is a **broken link**: the site is configured to fail
the build on broken internal links (`onBrokenLinks: 'throw'` in
`lib/site/create-config.js`), so a wrong link path stops the deploy. Run
`npm run build` locally to catch the same error before pushing; it has no
extension equivalent, so type it in the terminal.

If a run fails at once, before any job starts, with a message that a workflow
from `lars-derichter/coursewright` is not allowed to be used, your repository or
the organisation it belongs to restricts which actions and reusable workflows
may run. Under **Settings > Actions > General**, either allow all of them, or
allow the actions created by GitHub and add the two workflows your callers name
to the list, as they are written there:
`lars-derichter/coursewright/.github/workflows/deploy.yml@v2` and the same for
`course-checks.yml`. In an organisation that setting may be an administrator's
to change.

If a run succeeds but nothing is published, and every job after the first is
greyed out as skipped, Pages is not enabled yet or its source is still set to a
branch. Set **Source** to **GitHub Actions** and push again.

If every job is green, the deploy step ends in `Reported success!`, and the
address still shows GitHub's own "Site not found" page, the publish hung after
the build rather than in it. Check how far the deployment got: open the
**github-pages** entry under **Deployments** on your repository's front page.
One sitting in the same in-progress state for more than a few minutes is stuck
on GitHub's side. Re-running the workflow usually clears it. If it does not, set
**Settings > Pages > Source** to **None**, save, set it back to **GitHub
Actions**, and push again.
