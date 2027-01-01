---
title: ⚙️ Your Course Project
canvas_type: page
published: true
---

One command makes a new course. It starts from the **Coursewright starter**, the
working example you are reading now, and everything in it is yours from the
first minute. You can make as many courses as you like, each in its own folder.

If you are reading this in your own copy of the course, you have done this step.
Go on to [The Course Manager](03-course-manager.md).

## Make Your Course

1. In VS Code, choose **File > Open Folder...** and open the folder where you
   keep your work.
2. Open the terminal with **Ctrl+\`**.
3. Type this, with a name that says which course it is: `web-development`,
   `databases`. You will thank yourself once you have four of them.

   ```bash
   npx coursewright@beta new my-course
   ```

4. The first time, `npx` names what it is about to download and asks
   `Ok to proceed? (y)`. Press Enter.

> [!WARNING]
>
> On Windows, the terminal may answer that running scripts is disabled. Type
> `npx.cmd` instead of `npx`, and the command works.
> [Troubleshooting](https://github.com/lars-derichter/coursewright/blob/main/docs/troubleshooting.md)
> shows how to solve it for good.

`@beta` is the version to type during the 2.0 beta. Once 2.0.0 is out, it is
`@latest`.

The command writes your course into a new folder and starts its git history.
Then it downloads Coursewright itself, and what it runs on, into a folder called
`node_modules`. That takes a minute or two and prints a lot of text along the
way.

At the end it asks whether you want to set up the course now. Say yes, and it
asks for the name, the language and the look. Press Enter on any question to
keep what it proposes: you can run the setup again whenever you like, with
**Coursewright: Setup (First-Run Wizard)** in the command palette (terminal:
`npx coursewright setup`).

> [!TIP]
>
> The setup also offers to remove this tutorial. Keep it until you have worked
> through it.

## Open It

Choose **File > Open Folder...** again and open the new folder, `my-course`.
Open that folder itself, not the folder above it. Every step from here on
assumes it is the folder you have open in VS Code.

## Or Start on GitHub

Would you rather have your course online from the first minute? Then start from
the template on GitHub instead. That route needs a GitHub account, and a few
more steps. The
[git and GitHub guide](https://github.com/lars-derichter/coursewright/blob/main/docs/git-and-github.md)
has them.

You don’t lose anything by choosing the command: you can put the course on
GitHub at any time, and [Git Workflow](../07-git-workflow.md) shows how.

## Try It

1. Make your course and open its folder in VS Code.
2. Open the terminal with **Ctrl+\`**.
3. Run `npx coursewright --help`.

> [!CHECK]
>
> The Explorer shows folders called `context`, `course` and `evaluations`, and
> `npx coursewright --help` prints the list of commands.

> [!NOTE]
>
> [Your first course, step by step](https://github.com/lars-derichter/coursewright/blob/main/docs/first-course.md#4-make-your-course)
> walks the same steps and says more about what the setup asks.
