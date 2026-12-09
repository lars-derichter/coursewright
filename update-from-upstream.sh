#!/usr/bin/env bash
set -euo pipefail

# Update project from the upstream Coursewright template repository.
# Uses a squash merge so only one commit is added to your history.
# Content directories (course/, evaluations/, sources/) and the protected files
# (README.md, AGENTS.md, CLAUDE.md, context/writing-style.md,
# context/course-context.md) are always preserved, and so is .github/FUNDING.yml
# (see below). Conflicts in other files are
# resolved interactively (keep local / upstream / merge in the editor).

# --- Load configuration ---
#
# Settings live in an external file so per-repo customizations survive upstream
# updates (the file lists itself under protected_files). Format is `key = value`
# with space-separated lists; '#' begins a comment.

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_FILE="$SCRIPT_DIR/update-from-upstream.conf"

if [ ! -f "$CONFIG_FILE" ]; then
  cat > "$CONFIG_FILE" <<'EOF'
# Configuration for update-from-upstream.sh
# Lists are space-separated. Lines starting with # are comments.

# Directories whose local content is always kept (never overwritten by upstream).
protected_dirs = course evaluations sources

# Individual files always kept. Includes this config file itself so your
# customizations here survive future upstream updates.
protected_files = README.md AGENTS.md CLAUDE.md context/writing-style.md context/course-context.md update-from-upstream.conf course.config.yml

# Upstream git remote and branch to merge from.
upstream_remote = upstream
upstream_branch = main
EOF
  echo "Created default config at $CONFIG_FILE."
  echo "Review it, commit it, then run this script again."
  exit 0
fi

PROTECTED_DIRS=()
PROTECTED_FILES=()
UPSTREAM_REMOTE=""
UPSTREAM_BRANCH=""

while IFS= read -r line || [ -n "$line" ]; do
  line="${line%%#*}"                                   # strip comments
  [[ "$line" =~ ^[[:space:]]*$ ]] && continue          # skip blanks
  if [[ ! "$line" =~ ^[[:space:]]*([a-z_]+)[[:space:]]*=[[:space:]]*(.*)$ ]]; then
    echo "Warning: ignoring malformed config line: $line" >&2
    continue
  fi
  key="${BASH_REMATCH[1]}"
  value="${BASH_REMATCH[2]}"
  value="${value%"${value##*[![:space:]]}"}"           # trim trailing whitespace
  case "$key" in
    protected_dirs)  read -r -a PROTECTED_DIRS  <<< "$value" ;;
    protected_files) read -r -a PROTECTED_FILES <<< "$value" ;;
    upstream_remote) UPSTREAM_REMOTE="$value" ;;
    upstream_branch) UPSTREAM_BRANCH="$value" ;;
    *) echo "Warning: unknown config key '$key' in $CONFIG_FILE" >&2 ;;
  esac
done < "$CONFIG_FILE"

if [ -z "$UPSTREAM_REMOTE" ] || [ -z "$UPSTREAM_BRANCH" ]; then
  echo "Error: $CONFIG_FILE must set upstream_remote and upstream_branch."
  exit 1
fi

# Always protected, whatever the config says: upstream's FUNDING.yml is the
# tooling author's Sponsor button, which on a course repository would read as
# sponsoring the course. A course keeps a FUNDING.yml of its own, and never
# receives upstream's. Hardcoded rather than in the config, because a course
# keeps the config it already had.
PROTECTED_FILES+=(.github/FUNDING.yml)

# Soft safeguard: warn if the config file isn't protecting itself.
case " ${PROTECTED_FILES[*]} " in
  *" $(basename "$CONFIG_FILE") "*) : ;;
  *) echo "Warning: $(basename "$CONFIG_FILE") is not in protected_files; upstream could overwrite it." >&2 ;;
esac

# --- Preflight checks ---

if [ -n "$(git status --porcelain)" ]; then
  echo "Error: working tree is not clean. Commit or stash your changes first."
  exit 1
fi

if ! git remote get-url "$UPSTREAM_REMOTE" &>/dev/null; then
  echo "Error: remote '$UPSTREAM_REMOTE' not found."
  echo "Run: git remote add $UPSTREAM_REMOTE https://github.com/lars-derichter/coursewright.git"
  exit 1
fi

# --- Fetch upstream ---

echo "Fetching $UPSTREAM_REMOTE..."
git fetch "$UPSTREAM_REMOTE"

UPSTREAM_REF="$UPSTREAM_REMOTE/$UPSTREAM_BRANCH"
UPSTREAM_HASH=$(git rev-parse --short "$UPSTREAM_REF")

# --- Squash merge ---

echo "Merging $UPSTREAM_REF ($UPSTREAM_HASH) with --squash..."
# A merge with conflicts exits non-zero and leaves unmerged index entries, and
# those are handled below. Any other failure (a lock, a path git refuses to
# overwrite, a merge it cannot even start) also exits non-zero but leaves no
# unmerged entries, and carrying on from there would find nothing staged,
# report "nothing to update" and tag a release that was never imported. So the
# exit status is kept, and only a failure that left conflicts goes on.
merge_status=0
git merge "$UPSTREAM_REF" --allow-unrelated-histories --squash || merge_status=$?

if [ "$merge_status" -ne 0 ] && [ -z "$(git diff --name-only --diff-filter=U)" ]; then
  echo "Error: git merge failed (exit $merge_status) without leaving any conflicts to resolve." >&2
  echo "Nothing was committed and last-upstream-merge was not moved. Your working" >&2
  echo "tree was clean before the merge; check 'git status' for anything it left," >&2
  echo "fix the cause git reported above, and run this script again." >&2
  exit 1
fi

# --- Protect local content unconditionally ---
#
# `git merge --squash` only flags conflicts when both sides modify the same
# tracked file. Files that exist upstream but not locally (or vice versa) are
# staged silently with no conflict. So restoring protected paths only inside a
# conflict branch is not enough — we always restore them from HEAD.

echo "Protecting local content: ${PROTECTED_DIRS[*]} ${PROTECTED_FILES[*]}"

for dir in "${PROTECTED_DIRS[@]}"; do
  # Reset index entries under this path back to HEAD. `git checkout HEAD --`
  # alone would leave upstream-only files staged because the squash merge
  # silently added them and they are absent from HEAD's tree.
  git reset HEAD -- "$dir" >/dev/null 2>&1 || true
  if git cat-file -e "HEAD:$dir" 2>/dev/null; then
    git checkout HEAD -- "$dir"
  fi
  # Drop the upstream-only files that are now untracked in the working tree.
  if [ -d "$dir" ]; then
    git clean -fd -- "$dir" >/dev/null
  fi
done

for file in "${PROTECTED_FILES[@]}"; do
  if git cat-file -e "HEAD:$file" 2>/dev/null; then
    git checkout HEAD -- "$file"
  elif [ -f "$file" ]; then
    git rm -f --cached --ignore-unmatch -- "$file" >/dev/null
    rm -f -- "$file"
  fi
done

# --- Prune paths renamed or removed upstream ---
#
# A squash merge never deletes files that exist only locally, so a folder
# that upstream renamed would linger here under its old name next to the new
# one. Upstream lists old paths here when a rename happens. Removal is safe:
# git history keeps the old content, and the renamed successor arrives in
# the same update.
#
# The list is empty as of 1.0.0: every path it used to hold was renamed before
# the first release, so nothing that could still be carrying one exists. Add a
# path here on the update that renames it.

STALE_PATHS=()

# `[@]+"[@]"` is the set -u-safe way to iterate a possibly-empty array on bash
# 3.2, which is what macOS ships and what an empty STALE_PATHS would otherwise
# stop dead.
for path in ${STALE_PATHS[@]+"${STALE_PATHS[@]}"}; do
  if [ -e "$path" ]; then
    echo "Removing stale path (renamed upstream): $path"
    git rm -r -q --cached --ignore-unmatch -- "$path" >/dev/null 2>&1 || true
    rm -rf -- "$path"
  fi
done

# --- Resolve any remaining (non-protected) conflicts interactively ---
#
# Each conflicted file was changed on both sides: edited on both, or edited on
# one and deleted on the other. For each one, prompt: keep local, keep
# upstream, open the file in the editor to merge by hand, or always keep local
# (which also adds the file to protected_files so it stops conflicting on future
# updates). The default is whichever side was committed most recently. With no
# terminal available, the default is applied automatically.
#
# The answers are read from UPSTREAM_TTY, /dev/tty unless set. It is opened
# once, on descriptor 3, so a test can hand the script a file of answers and
# have them read one line per question.

UPSTREAM_TTY="${UPSTREAM_TTY:-/dev/tty}"

# Take one side's version of a conflicted file. A side that has no such file
# deleted it, so taking that side is a deletion: `git checkout` from a tree
# that lacks the path would fail and, under `set -e`, stop the script with half
# the conflicts staged.
apply_choice() {
  local file="$1" side="$2" ref
  case "$side" in
    local)    ref=HEAD ;;
    upstream) ref="$UPSTREAM_REF" ;;
  esac
  if git cat-file -e "$ref:$file" 2>/dev/null; then
    git checkout "$ref" -- "$file"
    git add -- "$file"
    echo "  $side: $file"
  else
    git rm -q -f -- "$file"
    echo "  $side (deleted there): $file"
  fi
}

add_to_protected_files() {
  local file="$1" line tmp added=0 p
  # Defensive: protected files don't reach the resolver, so this should be a
  # no-op, but guard against double-adding anyway. The `[@]+"[@]"` form is the
  # set -u-safe way to iterate a possibly-empty array on bash 3.2 (macOS).
  for p in ${PROTECTED_FILES[@]+"${PROTECTED_FILES[@]}"}; do
    [ "$p" = "$file" ] && return
  done
  PROTECTED_FILES+=("$file")

  tmp=$(mktemp)
  while IFS= read -r line || [ -n "$line" ]; do
    if [ "$added" -eq 0 ] && [[ "$line" =~ ^[[:space:]]*protected_files[[:space:]]*= ]]; then
      printf '%s %s\n' "${line%"${line##*[![:space:]]}"}" "$file"   # trim trailing ws, append
      added=1
    else
      printf '%s\n' "$line"
    fi
  done < "$CONFIG_FILE" > "$tmp"
  [ "$added" -eq 0 ] && printf 'protected_files = %s\n' "$file" >> "$tmp"
  mv "$tmp" "$CONFIG_FILE"
}

resolve_conflict() {
  local file="$1" local_ts upstream_ts local_date upstream_date default answer
  local_ts=$(git log -1 --format=%ct HEAD -- "$file" 2>/dev/null || echo 0)
  upstream_ts=$(git log -1 --format=%ct "$UPSTREAM_REF" -- "$file" 2>/dev/null || echo 0)
  local_date=$(git log -1 --format=%cs HEAD -- "$file" 2>/dev/null || echo "unknown")
  upstream_date=$(git log -1 --format=%cs "$UPSTREAM_REF" -- "$file" 2>/dev/null || echo "unknown")
  if [ "${local_ts:-0}" -gt "${upstream_ts:-0}" ]; then
    default="local"
  else
    default="upstream"   # ties go to upstream: pulling upstream is the point
  fi

  if [ "$have_tty" -eq 0 ]; then
    echo "  $file -> $default (no terminal; using default)"
    apply_choice "$file" "$default"
    return
  fi

  while true; do
    printf '\nConflict: %s\n' "$file"
    printf '  local last commit:    %s\n' "$local_date"
    printf '  upstream last commit: %s\n' "$upstream_date"
    printf '  [l]ocal  [u]pstream  [m]erge in editor  [a]lways keep local   (default: %s = most recent)\n> ' "$default"
    read -r answer <&3 || answer=""
    case "${answer:-}" in
      l|L) apply_choice "$file" local;    return ;;
      u|U) apply_choice "$file" upstream; return ;;
      a|A)
        apply_choice "$file" local
        add_to_protected_files "$file"
        echo "  added to protected_files in config: $file"
        return ;;
      "")  apply_choice "$file" "$default"; return ;;
      m|M)
        # The working-tree file still has conflict markers from the squash merge.
        # Hand it to the editor git would use (code --wait here) and wait.
        eval "$editor_cmd \"\$file\"" <&3 || true
        if [ -f "$file" ] && grep -qE '^(<{7}|={7}|>{7})' "$file"; then
          echo "  Conflict markers remain in $file — choose again."
          continue
        fi
        # Deleting the file in the editor is an answer too.
        if [ -e "$file" ]; then git add -- "$file"; else git rm -q -f --cached -- "$file"; fi
        echo "  merged:       $file"
        return ;;
      *) echo "  Please answer l, u, m, a, or press Enter for the default." ;;
    esac
  done
}

# NUL-delimited: a path with a space, a newline or a non-ASCII character comes
# through as written, where the newline-separated form would C-quote it and
# hand `git checkout` a name that does not exist.
CONFLICTED=()
while IFS= read -r -d '' file; do
  CONFLICTED+=("$file")
done < <(git diff --name-only --diff-filter=U -z)

if [ "${#CONFLICTED[@]}" -gt 0 ]; then
  echo "Resolving conflicts in non-protected files changed on both sides..."
  editor_cmd=$(git var GIT_EDITOR)   # resolves to 'code --wait' here
  # Probed in a subshell first: /dev/tty passes `-r` even in a process with no
  # controlling terminal, and only opening it tells, and a failed `exec`
  # redirection would print its error past any `2>` on the same line.
  have_tty=0
  if (exec 3< "$UPSTREAM_TTY") 2>/dev/null; then
    exec 3< "$UPSTREAM_TTY"
    have_tty=1
  fi
  for file in "${CONFLICTED[@]}"; do
    resolve_conflict "$file"
  done
fi

# --- Verify the result before recording it ---
#
# Every conflict must be resolved before anything is committed or tagged. One
# left unmerged means the index is not the import this run claims, so stop
# rather than commit or tag it. Asked before `git add -A`, which would stage a
# file still holding conflict markers and clear the very entry this looks for.
if [ -n "$(git diff --name-only --diff-filter=U)" ]; then
  echo "Error: unresolved conflicts remain; nothing was committed and last-upstream-merge was not moved:" >&2
  git diff --name-only --diff-filter=U >&2
  exit 1
fi

git add -A

# --- Commit (skip if nothing changed) ---

# Reached only by a merge that succeeded or whose conflicts were all resolved,
# so an empty index here really is "already up to date", and the tag may move.
if git diff --cached --quiet; then
  echo "Nothing to update — already at upstream $UPSTREAM_HASH."
  git tag -f last-upstream-merge "$UPSTREAM_REF" >/dev/null
  exit 0
fi

git commit -m "Import upstream updates from coursewright ($UPSTREAM_HASH)"

# --- Tag for future reference ---

git tag -f last-upstream-merge "$UPSTREAM_REF"
echo "Tagged last-upstream-merge at $UPSTREAM_HASH."

# --- Done ---

echo ""
echo "Done! Review the changes with: git diff HEAD~1 HEAD --stat"
echo "Then run: npm install"
