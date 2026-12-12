# Course Name

> [!TIP]
>
> This is the README template for your course repository, in English.
> `npx coursewright setup` copies it over the starter's `README.md`; or copy it
> there yourself. Change `Course Name` to the name of your course, fill in the
> sections below, and delete this tip. Dutch-language courses want
> [`README-course-nl.md`](README-course-nl.md) instead.

Course materials for **Course Name**, written in markdown and published with
[Coursewright](https://github.com/lars-derichter/coursewright).

## Course Overview

<!-- TODO: Describe your course here. For example: -->

This course covers ...

### Modules

<!-- TODO: List your modules, e.g.: -->

| Module | Topic |
| ------ | ----- |
| 01     | ...   |
| 02     | ...   |

## Licence

<!-- TODO: Confirm or change the licence for your course content. -->

The course content in `course/` is licensed under
[CC BY-NC-SA 4.0](course/LICENSE.md) unless stated otherwise.

Coursewright, the tooling the course is published with, is installed as a
dependency and is MIT licensed.

## Working on This Course

You need [Node.js](https://nodejs.org/) 24 or later. In a fresh clone, install
Coursewright first, then start the live preview at `localhost:3000`:

```bash
npm install
npm start
```

## Useful Links

- [The built-in tutorial module](https://coursewright.md/): the sidebar-first
  walkthrough of the tool, kept readable there after you remove your copy
- [Your first course](https://github.com/lars-derichter/coursewright/blob/main/docs/first-course.md):
  the step-by-step beginner walkthrough
- [VS Code extension](https://github.com/lars-derichter/coursewright/blob/main/docs/vscode.md):
  visual sidebar commands
- [User guide](https://github.com/lars-derichter/coursewright/blob/main/docs/user-guide.md):
  full Coursewright documentation
- [CLI reference](https://github.com/lars-derichter/coursewright/blob/main/docs/cli-reference.md):
  every command and flag
- [Markdown guide](https://github.com/lars-derichter/coursewright/blob/main/docs/markdown.md):
  supported syntax and alerts
- [Frontmatter guide](https://github.com/lars-derichter/coursewright/blob/main/docs/frontmatter.md):
  page and assignment metadata
- [Hosting](https://github.com/lars-derichter/coursewright/blob/main/docs/hosting.md):
  the course website on GitHub Pages
- [Exporting](https://github.com/lars-derichter/coursewright/blob/main/docs/exporting.md):
  PDF and DOCX handouts
- [Canvas setup](https://github.com/lars-derichter/coursewright/blob/main/docs/canvas-setup.md):
  API credentials and course ID
- [Backups](https://github.com/lars-derichter/coursewright/blob/main/docs/backups.md):
  protecting the Canvas course before you sync
- [Limitations](https://github.com/lars-derichter/coursewright/blob/main/docs/limitations.md):
  what the tool does not do
- [Customisation](https://github.com/lars-derichter/coursewright/blob/main/docs/customisation.md):
  README, language, branding, and licence
- [Troubleshooting](https://github.com/lars-derichter/coursewright/blob/main/docs/troubleshooting.md):
  common issues and fixes

After `npm install`, the same documentation, for the version this course
installs, is in `node_modules/coursewright/docs/`.

---

> **About this README:** this file is yours. No
> [update of Coursewright](https://github.com/lars-derichter/coursewright/blob/main/docs/updating-your-project.md)
> touches it. A good README helps colleagues and future-you understand what the
> project contains: consider a course description, learning objectives, a module
> overview, prerequisites, and local setup notes.
