# Hosting Your Course on the Web

Your course is a website from the first local preview: Docusaurus serves it
while you write, started with **Coursewright: Preview** in the Course Manager
panel's title bar (`npm start` is the terminal equivalent). Publishing that same
site on **GitHub Pages** is one repository setting and gives your students a
stable, free URL for the materials, whether or not the course uses Canvas at
all.

Coursewright's own site, [coursewright.md](https://coursewright.md/), is the
course in the project repository's `starter/` folder, published exactly this
way, custom domain included.

The website only contains your `course/` folder. The `evaluations/` and
`sources/` folders are never built into the site, so your exam materials stay
out of the public version even though they live in the same repository.

This page assumes your course lives on GitHub.
[Putting the Course on GitHub](git-and-github.md#putting-the-course-on-github)
gets it there. One requirement carries a price tag: publishing from a
**private** repository needs a paid GitHub plan, free for educators, as the next
section explains.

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

From then on, every push to `main` rebuilds and republishes the site. The
workflow that does it, `.github/workflows/deploy.yml`, comes with the starter
and needs no editing. GitHub Pages tells it which address your repository
publishes to, so it builds the site for
`https://YOUR-USERNAME.github.io/your-project-name/` without that address being
written into any file of yours.

That file is a few lines that call the deploy workflow in Coursewright's own
repository, at `lars-derichter/coursewright/.github/workflows/deploy.yml@v2`.
The steps themselves live there, so they improve with every 2.x release without
a change in your repository, and `@v2` keeps a 3.0 release from reaching your
site until you move to it. The caller grants the token the three permissions
publishing needs, `contents: read`, `pages: write` and `id-token: write`, and
passes no secret. `npx coursewright upgrade` keeps the caller current, unless
you edit it.

Know what that call is: steps written in another repository, running in yours.
`v2` is a tag the Coursewright repository moves to its newest 2.x release, or to
the newest prerelease until 2.0.0 is out, so each run uses whatever that tag
points at on the day, without a change you made or reviewed. Those steps can
read everything in your repository, `evaluations/` and `sources/` included, and
publish your Pages site; they cannot write to the repository, and they get no
secret, because the caller passes none. The same goes for the course checks,
with read access alone. If you would rather review each version before it runs,
replace `@v2` in both files in `.github/workflows/` with the full commit SHA of
a release. `npx coursewright upgrade` then reports the two files as edited and
leaves them alone, and moving to a later release is an edit you make yourself.

Watch the first run under the **Actions** tab. When it finishes, your site is
live.

Each run checks before it builds: it runs `npm run check`, the same checks as
the pre-push hook, and publishes nothing when they fail. The workflow therefore
needs the `check` and `build` scripts in `package.json`, and names the one that
is missing.

## What the Site Publishes

The site is built from `course/` and nothing else. A link, an image or a
reference definition in a page whose target lies outside `course/`, such as
`[solutions](../../evaluations/solutions.pdf)` or a file behind a symlinked
folder, stops the build with the file, the line and the target, because the
build would otherwise copy that file into the public site.
`npx coursewright validate` reports the same as an error. Keep everything a page
links to under `course/_files/` or a module's `_files/`; `evaluations/` and
`sources/` stay private as long as nothing in `course/` reaches into them. An
`import` in an MDX page is not checked; see
[Markdown or MDX](customisation.md#markdown-or-mdx).

An unpublished item stays off the site: the build leaves the page out, together
with its entry in the sidebar and the sitemap. A file in `_files/` that only
that page links to stays out with it. The preview (`npm start`) still shows the
page, under a banner saying it is a draft, so you can read it while you write
it. A published page that links to it keeps the link's words and loses the link,
so the build does not stop on a page that is not there; that goes for a link
from the root of the site (`/01-intro/05-later.md`) and one through `@site/` as
well. A link to an unpublished file that is an item of its own, one dropped into
a module, goes the same way, and the file stays out of the build with it: on
Canvas that link leads to a file students cannot open. An image that is such a
file leaves its alt text. Exports leave the item out by the same rule. A module
or a subsection with nothing left to show has no entry in the sidebar. Nothing
in the built site names what it leaves out, except what your published pages say
about it themselves: the words of a link to it stay.

A page that says `draft: true` is left out by Docusaurus, whose key that is, and
a link to it stops the build, as `npx coursewright validate` says first. An
inline link to it through `@site/` and an image of it do not stop the build, so
there the link goes and its words stay, and the image leaves its alt text: the
markdown of a draft is in no built site.

That holds for the configuration the package ships and for a
`docusaurus.config.js` of your own that starts from `createConfig`. Docusaurus
writes a site's configuration into the JavaScript every visitor loads, and
Coursewright's preset keeps the options of the plugins and the list of
unpublished pages out of it. What you add under `themeConfig` or `customFields`
is public, so put nothing private there, and a navbar item that leads to an
unpublished page names that page to every visitor. A configuration that does not
start from `createConfig` gets none of this: every plugin option, the folders
they name and the list of unpublished pages are then in the site.

Whatever the configuration, `npx coursewright build` searches what it built, and
`npm run build` and the deploy with it. It stops when a file in there names an
unpublished page, file or module, holds the contents of one, or names a folder
of the machine that built it, and when the site has a page at the address of an
unpublished one, so the deploy publishes nothing. A navbar item that leads to an
unpublished page is a warning. What the search does not notice, text you pasted
into a published page above all, is under
[Limitations](limitations.md#the-website-and-the-exports-have-less-small-print).
[Troubleshooting](troubleshooting.md#gives-away-what-should-not-be-on-it) says
what to do when it stops, and how to let a build past finds you have looked at:
`--allow-leaks` in the `build` script of `package.json`. The deploy and the
course checks run that script, so the flag in it holds for them as well.

What counts as unpublished depends on whether the course uses Canvas:

- **Without Canvas** it is what your files mark as unpublished, and nothing
  else: an item that says `published: false` in its frontmatter, everything in a
  module whose `_category_.json` says it, and a file its folder lists under
  `unpublished_files`. A page or a module without the key is on the site.
- **With Canvas** the site follows the
  [publish state](frontmatter.md#published-or-not) students know from there. An
  item without `published: true` is left out, and so is everything in a module
  that is not published, whatever its items say. A subsection that is
  unpublished keeps its items on the site, and its entry in the sidebar with
  them, because Canvas keeps showing them too.

The build reads the state from the files, so an item you publish in Canvas comes
back on the site once a `sync` or `pull` has changed its file and you have
pushed that. Whether the course uses Canvas it reads from `.canvas-sync.json`,
which is in the repository. While that file is gone, as between
`npx coursewright reset-sync-state` and the push that writes a new one, the site
is that of a course without Canvas: what is marked as unpublished stays out, and
a page or a module without the key is shown.

A course that synced before Coursewright kept a publish state has files without
the key. Its site stays as it was, `published: false` alone counting, until a
`sync` or a `pull` has taken the state from Canvas; from then on the pages and
modules that are hidden there leave the site. After a run with `-m` that goes
for the modules it named, and the rest of the course keeps the old rule until
its turn.

That is all it hides. A file in `_files/` that a published page also links to is
published through that page. Everything under `static/` is published whatever
links to it. And the markdown itself is in your repository: if the repository is
public on GitHub, an unpublished assignment or a solutions page can be read
there by anyone. Keep material that must stay private in `evaluations/` or
`sources/` of a private repository, not behind a publish state.

Until you switch Pages on, the workflow still starts on every push, sees that
publishing is off, and skips the build. A course that never publishes collects
skipped runs rather than failed ones.

## The Other Workflow

The starter comes with one more workflow. **Course checks** runs on every push,
whether or not Pages is on. It validates your course material and builds the
site, which is how a page that cannot compile reaches you on the push that wrote
it rather than as a failed deploy months later. When it goes red, something in
`course/` needs fixing, and the log names the file. Like the deploy workflow, it
calls the one in Coursewright's repository, at `course-checks.yml@v2`.

A workflow of your own beside the two is yours alone: `npx coursewright upgrade`
never touches it.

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
the build on broken internal links (`onBrokenLinks: 'throw'` in the site
configuration Coursewright ships), so a wrong link path stops the deploy. Run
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
