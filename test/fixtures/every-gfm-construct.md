---
title: Every GFM construct
---

One page with every GitHub Flavored Markdown construct a course uses.
`test/gfm-fixture.test.js` renders it through the website's markdown pipeline,
the Canvas converter and the export's pandoc call, and checks each construct in
each of the three.

## Table

| Left | Centre | Right |
| :--- | :----: | ----: |
| l1   |   c1   |    r1 |

## Task list

- [x] Done task
- [ ] Open task

## Strikethrough

This is ~~struck out~~ text.

## Autolink

Visit https://example.com/autolinked for more.

## Autolink in angle brackets

Write to <https://example.org/angle> as well.

## Mail link

Mail [the lecturer](mailto:lecturer@example.com) with a question.

## Footnote

A claim with a footnote.[^note]

[^note]: The footnote text.

## Fenced code with a language

```js
const answer = 42;
```

## Nested lists

- Outer item
  - Inner item
    - Innermost item

## Alerts

> [!NOTE]
>
> Uppercase note body.

> [!tip]
>
> Lowercase tip body.

## Raw HTML that GFM allows

Water is H<sub>2</sub>O.

## Line break

First line<br>second line.

## HTML comment

Before the comment.<!-- a comment no reader sees --> After the comment.

## Raw HTML that GFM filters

<script>window.fixtureScriptRan = true;</script>

## Details

<details>
<summary>Show the answer</summary>

The hidden answer.

</details>

## Braces as text

An object literal `{ a: 1 }` in code, and {braces as text} in prose, with x{2}.
