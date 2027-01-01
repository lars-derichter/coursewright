# Git and GitHub

What git and GitHub are, why this project uses them, and the handful of commands
you need. No prior experience required.

This is the background reading. For the steps in order (install, make the
course, preview it, publish a module), follow
[Your first course, step by step](first-course.md), which installs git along the
way and needs no GitHub account. The two steps that do, putting a course on
GitHub and starting one from the template repository, are told here.

## What Are Git and GitHub?

**Git** is a version control tool that keeps track of every change you make to
your files. Think of it as an unlimited undo history for your entire project. If
you make a mistake or want to go back to an earlier version, Git makes that
easy. It works on your own computer, without an account.

**GitHub** is a website that hosts Git projects online, each one as a
**repository**: the files of one project together with their whole history. It
lets you store a backup of your work in the cloud, collaborate with others, and
publish the course as a website. A course does not need it to be written,
previewed or exported.

## Creating a GitHub Account

If you already have a GitHub account, skip ahead to
[Installing Git](#installing-git).

1. Go to [github.com/signup](https://github.com/signup).
2. Follow the steps to create your account with an email address, password, and
   username.
3. Verify your email address when prompted.

That's it. You're ready to use GitHub.

## Installing Git

### Check If Git Is Already Installed

Open a terminal (on macOS: **Terminal**, on Windows: **Command Prompt** or
**PowerShell**) and run:

```bash
git --version
```

If you see a version number (e.g. `git version 2.43.0`), Git is already
installed and you can skip ahead to
[Putting the course on GitHub](#putting-the-course-on-github).

### Windows

Download and run the installer from
[git-scm.com/downloads](https://git-scm.com/downloads). The default settings
work fine. Just click through the installer.

After installing, open a new **Command Prompt** or **PowerShell** window and
verify with `git --version`.

### macOS

The easiest option is to open **Terminal** and run:

```bash
xcode-select --install
```

This installs Apple's Command Line Tools, which include Git. Follow the prompts
to complete the installation.

Alternatively, if you use [Homebrew](https://brew.sh/), run `brew install git`.

### Linux

Use your distribution's package manager. For example:

```bash
# Ubuntu / Debian
sudo apt install git

# Fedora
sudo dnf install git
```

> [!TIP]
>
> After installing Git for the first time, set your name and email. These appear
> in your change history:
>
> ```bash
> git config --global user.name "Your Name"
> git config --global user.email "your.email@example.com"
> ```

## Putting the Course on GitHub

`npx coursewright new` makes a course with a git history on your own computer.
Put it on GitHub on the day you want a backup online, a second computer, a
colleague on the course, or the website. Nothing in the course changes when you
do.

You need a [GitHub account](#creating-a-github-account) and at least one commit,
which [the first course guide](first-course.md#10-save-your-work) makes in its
step 10.

1. In VS Code, with the course folder open, open the command palette
   (**Cmd/Ctrl+Shift+P**) and run **Publish to GitHub**.
2. Sign in to GitHub when VS Code asks.
3. Check the name it proposes, and choose between a private and a public
   repository. Choose **private** if you will keep exams or tests in
   `evaluations/`; [Keeping Your Project Private](#keeping-your-project-private)
   says why.

From then on, **Sync Changes** in the Source Control panel sends every commit
there. Open the repository on GitHub to check that your files have arrived.

> [!TIP]
>
> **Terminal:** make an empty repository at
> [github.com/new](https://github.com/new), without a README, a `.gitignore` or
> a licence, since the course has its own. Then, in the course folder:
>
> ```bash
> git remote add origin https://github.com/YOUR-USERNAME/your-project-name.git
> git push -u origin main
> ```

## Starting from the Template Repository

For an author who wants the course on GitHub from the first minute, there is a
second way to start: `lars-derichter/coursewright-starter`, a **template
repository** on GitHub. It holds the same course `npx coursewright new` makes,
and your copy of it is a repository of your own. Changes you make never affect
the original, and you can make one copy per course. During the 2.0 beta it is
not there yet: the first stable release fills it, and until then the way to
start is [the `new` command](first-course.md#4-make-your-course).

You need the three programs from
[your first course](first-course.md#what-you-will-install) and a
[GitHub account](#creating-a-github-account).

1. Sign in to GitHub, open `github.com/lars-derichter/coursewright-starter`,
   click **Use this template** at the top right and choose **Create a new
   repository**.
2. Give it a name that says which course it is, such as `course-databases`.
   Choose **Private** or **Public**, with
   [the same warning about exams](#keeping-your-project-private), and click
   **Create repository**.
3. **Cloning** downloads the repository so you can work on it. On its GitHub
   page, click the green **Code** button and copy the HTTPS URL. In VS Code,
   open the command palette, run **Git: Clone**, paste the URL and choose the
   folder where you keep your work. Click **Open** when VS Code asks.
4. Open the terminal with **Ctrl+\`** and install Coursewright in the course:

   ```bash
   npm install
   ```

5. Run the setup wizard, **Coursewright: Setup (First-Run Wizard)** in the
   command palette once the extension is installed, or now in the terminal:

   ```bash
   npx coursewright setup
   ```

[Your first course](first-course.md#6-install-the-course-manager) goes on from
there, at step 6.

> [!TIP]
>
> **Terminal:** for step 3, `git clone` with your own URL does the same.
>
> ```bash
> git clone https://github.com/YOUR-USERNAME/your-project-name.git
> ```

## Keeping Your Project Private

If you plan to store evaluation materials (exams, tests) in the `evaluations/`
folder, make sure your project is **private**. Otherwise students can find your
materials on GitHub.

You can change your project's visibility in GitHub under **Settings > General >
Danger Zone > Change repository visibility**.

Educators are eligible for a **free GitHub Pro account**, which includes
unlimited private repositories and other benefits. You can apply at
[GitHub Education](https://education.github.com/discount_requests/application).

You can keep your repository private and still publish a public website with
your course materials (without exposing `evaluations/`). See the
[hosting guide](hosting.md).

## Basic Git Workflow

Open the Source Control panel: the branch icon in the activity bar, or
**Ctrl+Shift+G** (Windows, Linux) / **Cmd+Shift+G** (macOS). It lists every file
you have changed. Stage a file with the **+** beside it, or everything with the
**+** beside **Changes**. Type a message in the box, click **Commit**, then
click **Sync Changes** to push it to GitHub.

### From the Terminal

The same three steps, typed:

1. **Stage your changes.** Tell Git which files to include in the next save
   point:

   ```bash
   git add .
   ```

   The `.` means "all changed files". You can also add specific files:
   `git add course/01-intro/01-welcome.md`

2. **Commit.** Create a save point with a short description of what you changed:

   ```bash
   git commit -m "Add welcome page to intro module"
   ```

3. **Push.** Upload your commit to GitHub so it's backed up online:

   ```bash
   git push
   ```

> [!TIP]
>
> Commit early and often. Small, frequent commits are easier to understand and
> undo than one large commit with many changes.

> [!IMPORTANT]
>
> Git backs up your markdown, and with it the website and the exports, which are
> rebuilt from it. It does not back up your Canvas course: backing up what only
> exists in Canvas is a separate job. See
> [Backing up a Canvas course](backups.md).

### Commit the Sync State

Your project holds one file you did not write: `.canvas-sync.json`, the sync
state. Coursewright writes it when you connect the project to a Canvas course,
and updates it on every push and pull after that. It records which Canvas page,
assignment or discussion each of your markdown files became, and nothing else in
your project does.

Commit it like any other file. `git add .` picks it up along with your markdown,
so the three commands above already do the right thing. What you must not do is
add it to `.gitignore` to get it out of the way.

It matters as soon as there is a second copy of your project: a clone on another
machine, a colleague's checkout, or a fresh one you make after losing the
original. With the file committed, that copy arrives already knowing which
Canvas objects the course owns, and a push from it updates those objects.
Without it, the copy falls back on matching titles, and anything whose title no
longer matches the one in Canvas is created a second time instead of updated.

One more thing about a copy that travels: `.canvas-sync.json` names the Canvas
course it was built against, and so does `.env`. If the two disagree, the sync
commands stop and name both courses rather than pushing one course's ids at the
other. A clone is the easy way to arrive there: point its `.env` at a course of
your own and the file still describes the original. Troubleshooting covers
[which of the two to change](troubleshooting.md#canvas-syncjson-describes-course-n).

## Next Steps

Back to [Your first course, step by step](first-course.md), or on to
[Hosting](hosting.md) to publish the website from the repository you just made.
