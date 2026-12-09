---
name: writing-style-update
description: Review style corrections and preferences the author expressed in this conversation, and fold them into context/writing-style.md as durable rules. Proposes the edits and applies them only after approval. Use for "update style", "make this a style rule", "remember this writing preference", "stijlregel toevoegen", "onthoud deze schrijfvoorkeur".
compatibility: Needs only the Coursewright project layout (course/, context/, sources/, evaluations/); uses the Coursewright CLI when it is installed.
---

# Writing Style Update

Turn one-off style corrections from the current conversation into permanent
entries in [`context/writing-style.md`](../../../context/writing-style.md), so
the author does not have to repeat the same feedback next time the assistant
drafts material.

## Input

`$ARGUMENTS` may hold the preference to record ("never use _leuk_"); treat it as
a style signal alongside the conversation. Empty means scan the conversation
alone.

## Steps

1. **Scan the conversation** for style signals: direct corrections ("don't use
   em-dashes", "too formal", "sentences too long"), rewrites the author made to
   drafts (diff before/after, extract the pattern), positive confirmations of
   non-obvious choices, and word-choice preferences ("use _folder_ instead of
   _directory_", "never _leuk_").

2. **Cluster the findings by the actual current headings of
   `writing-style.md`**: read them at runtime, never assume a section list. Mind
   the registers: a preference expressed about student material belongs in the
   student-facing section, one about lesson plans in the colleague-facing
   section, and only genuinely general rules under the shared rules.

3. **Propose the edits**: a concise list of additions, rewordings, or removals
   with the reason for each, sourced from the conversation. Stop and wait for
   explicit approval, then apply with surgical, minimal edits so the author can
   review a small diff.

4. **Check `AGENTS.md` at the project root** and update it only where a new rule
   directly contradicts it. Then report what changed; the next draft follows the
   updated rules.

## Rules

- **Language.** Write new rules in the language `writing-style.md` itself uses.
  Reply in chat in the language the author writes in.
- If the conversation has no style signals, say so and stop. Do not invent
  rules.
- Prefer concrete examples over abstract rules: "avoid _utilise_, prefer _use_"
  (or "avoid _hanteren_, prefer _gebruiken_") beats "keep diction plain".
- No commits, no pushes, no staging.
- Run `npm run format` on the guide after editing when the project's
  `package.json` defines that script; Prettier owns markdown wrapping.

$ARGUMENTS
