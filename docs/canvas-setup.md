# Canvas Setup

Connecting Coursewright to Canvas takes three credentials: the API URL, an
access token, and the course ID. They are only needed for the Canvas sync; a
course that publishes to the website or as PDF and Word handouts never needs
this page.

## Canvas API URL

The API URL is your institution's Canvas web address. You can find it by logging
into Canvas and looking at the URL in your browser's address bar. It will look
something like:

```
https://school.instructure.com
```

`init` also takes the address of a page in your course, such as
`https://school.instructure.com/courses/12345`, and reads the API URL and the
[course ID](#canvas-course-id) out of it. If you fill in `.env` by hand, copy
the base URL **without** any path after the domain (no `/courses/...` or
`/api/v1`). The CLI automatically appends `/api/v1` when making API calls.

The address must start with `https://`. `init` puts that in front of one you
type without it, and shows you the address it made of it. Coursewright refuses a
plain `http://` address, because the token would cross the network unencrypted;
the one exception is `http://localhost` or `http://127.0.0.1`, for a test server
on your own machine. It also sends the token to that one address only: a
pagination link or an upload confirmation that points at any other host is
refused rather than followed.

> [!TIP]
>
> If your institution uses a custom domain (e.g.
> `https://canvas.university.edu`), use that instead.

## Canvas API Token

An API access token lets Coursewright interact with Canvas on your behalf. To
create one:

1. Log in to Canvas and click on **Account** (your profile icon in the left
   sidebar).
2. Select **Settings**.
3. Scroll down to the **Approved Integrations** section.
4. Click **+ New Access Token**.
5. Fill in a **Purpose** (e.g. "Coursewright") so you can recognise it later.
6. Optionally set an **Expiry date**. If left blank the token will not expire.
7. Click **Generate Token**.
8. **Copy the token immediately.** It will only be shown once. If you lose it,
   you will need to generate a new one.

> [!WARNING]
>
> Treat your API token like a password. Do not commit it to version control. The
> `.env` file where this token is stored is already listed in `.gitignore`, so
> git leaves it on your computer. `init` asks git whether that still holds
> before it asks you anything, and stops when a commit would take the file
> along. New to those terms? [Git and GitHub basics](git-and-github.md) explains
> them.

For more information, see the Canvas documentation:
[How do I manage API access tokens in my user account?](https://community.instructure.com/t5/Canvas-Basics-Guide/How-do-I-manage-API-access-tokens-in-my-user-account/ta-p/615312)

`npx coursewright init` hides the token while you type or paste it, and when
`.env` already holds one it says only that Enter keeps it. It writes `.env`
readable by your own account alone, and changes only the three lines it is
about: another variable or a comment in the file stays as you wrote it.

### If an Earlier `init` Showed Your Token

Before that change, `init` printed the token already in `.env` as the default of
its question and showed a new token as you typed it. If you ever ran it with a
token in place, that token may still be in a terminal's scrollback (VS Code
keeps the integrated terminal's history across restarts), in a recorded session
or in a screen share. Treat it as exposed: delete it under **Approved
Integrations** in your Canvas **Settings**, generate a new one as above and run
`npx coursewright init` again to store it.

## Canvas Course ID

The course ID is the numeric identifier Canvas uses for your course. To find it:

1. Log in to Canvas and navigate to the course you want to sync with.
2. Look at the URL in your browser's address bar. It will look like:
   ```
   https://school.instructure.com/courses/12345
   ```
3. The number after `/courses/` is your course ID (in this example: `12345`).

You can also find the course ID on the course **Settings** page or via the
**Dashboard** by hovering over a course card and checking the link URL.

For more information, see the Canvas documentation:
[How do I find my course ID?](https://community.canvaslms.com/t5/Canvas-Basics-Guide/How-do-I-find-my-Canvas-course-ID/ta-p/55)

## Next Steps

Once you have all three values, open the command palette and run **Coursewright:
Init (Canvas Setup)**. It runs in the shared `Coursewright` terminal and asks
for them there. Give it the address of your course and the first answer covers
two of the three.

Before it writes anything, `init` asks Canvas for that course and shows you its
name:

```text
[init] Course 12345 on https://school.instructure.com: "Web Development 1" (WD1, 2026-2027)
Is this the right course? (y/n):
```

Answer `y` when it is the course you mean. When the course is published or
already has students, a line above the question says so, because a sync changes
what they see. If Canvas does not answer, refuses the token or cannot find the
course, `init` says which of the three it is and leaves your files as they were;
[Canvas connection errors](troubleshooting.md#canvas-connection-errors) has the
remedies.

> [!TIP]
>
> **Terminal:** `npx coursewright init` runs the same interactive setup
> (`npx coursewright setup` offers this as its last question, so you may have
> done it already).

You can also skip both and fill in the values by hand:

```bash
cp .env.example .env
```

```
CANVAS_API_URL=https://school.instructure.com
CANVAS_API_TOKEN=your-token-here
CANVAS_COURSE_ID=12345
```

On macOS or Linux, `chmod 600 .env` then makes the file readable by your account
alone, which is what `init` does for you. Nothing checks these values with
Canvas or shows you the course's name, so run `npx coursewright status` before
anything that writes.

Then pick up where you left off: the
[Canvas route in your first course](first-course.md#canvas) walks the first
push, and [Canvas sync](user-guide.md#canvas-sync) in the user guide is the full
command reference. Before that first push to a course that already holds
content, take a [backup](backups.md).

## A Missing or Wrong `.env`

The two routes notice a missing or wrong `.env` at different moments. The
extension only checks when you use **Open in Canvas**: finding no Canvas
configuration, it tells you to run **Coursewright: Init (Canvas Setup)** first.
The CLI checks on every command instead, and fails with
`CANVAS_COURSE_ID is not set`. Either way, see
[Canvas connection errors](troubleshooting.md#canvas-connection-errors).
