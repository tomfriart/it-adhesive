#!/usr/bin/env bash
# Export a clean, data-free copy of IT-Adhesive for publication
# (for example, to a public GitHub repository).
#
# What it does
#   * copies the source tree with rsync
#   * excludes secrets, database dumps, build artifacts, caches and the
#     internal design mockups that contain real names
#   * installs the public README (README.public.md -> README.md)
#   * fails loudly if any obvious data/secret file survived
#   * optionally initialises a fresh git repository and commits the snapshot
#
# The exported copy contains NO application data: all real data lives in the
# PostgreSQL volume, which is never part of this repository.
#
# Usage
#   scripts/export-public.sh                     # -> ../it-adhesive-github
#   scripts/export-public.sh --target /path      # custom destination
#   scripts/export-public.sh --dry-run           # show what would change
#   scripts/export-public.sh --no-git            # skip git init/commit
#   scripts/export-public.sh --no-delete         # keep extra files in target
#
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SRC="$(cd "$SCRIPT_DIR/.." && pwd)"
DEFAULT_TARGET="$(cd "$SRC/.." && pwd)/it-adhesive-github"

TARGET="$DEFAULT_TARGET"
DRY_RUN=0
DO_GIT=1
DO_DELETE=1

usage() {
  sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --target) TARGET="${2:?--target needs a path}"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --no-git) DO_GIT=0; shift ;;
    --no-delete) DO_DELETE=0; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage; exit 2 ;;
  esac
done

TARGET="${TARGET/#\~/$HOME}"
TARGET="$(cd "$(dirname "$TARGET")" 2>/dev/null && pwd)/$(basename "$TARGET")" || TARGET="$TARGET"

log() { printf '\033[1;34m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m %s\n' "$*" >&2; }
die() { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# --- Safety checks -----------------------------------------------------------
[[ -f "$SRC/docker-compose.yml" && -d "$SRC/backend" ]] || die "Source does not look like the IT-Adhesive repo: $SRC"
PUBLIC_README="$SRC/README.public.md"
if [[ ! -f "$PUBLIC_README" ]]; then
  # Running from a published snapshot: README.md is already the public README.
  PUBLIC_README="$SRC/README.md"
fi
[[ -f "$PUBLIC_README" ]] || die "Missing README.public.md / README.md in $SRC"
[[ "$TARGET" != "$SRC" ]] || die "Target must not be the source directory"
case "$TARGET/" in
  "$SRC"/*) die "Target must live outside the source tree (got $TARGET)" ;;
esac

log "Source: $SRC"
log "Target: $TARGET"

RSYNC_ARGS=(
  -a
  --human-readable
  --stats
  --exclude='.git/'
  --exclude='.env'
  --exclude='.env.local'
  --exclude='.env.*.local'
  --exclude='*.dump'
  --exclude='*.dump.*'
  --exclude='*.sql'
  --exclude='*.sqlite'
  --exclude='*.sqlite3'
  --exclude='*.tar.gz'
  --exclude='*.tgz'
  --exclude='backups/'
  --exclude='node_modules/'
  --exclude='frontend/dist/'
  --exclude='frontend/demo-dist/'
  --exclude='.vite/'
  --exclude='__pycache__/'
  --exclude='*.py[cod]'
  --exclude='.ruff_cache/'
  --exclude='.pytest_cache/'
  --exclude='.venv/'
  --exclude='venv/'
  --exclude='.DS_Store'
  --exclude='*.log'
  --exclude='.idea/'
  --exclude='.vscode/'
  --exclude='playwright-report/'
  --exclude='test-results/'
  --exclude='frontend/e2e/artifacts/'
  # Internal design mockups contain real names/emails; never publish them.
  --exclude='frontend/public/mockups/'
  # The public README is installed separately as README.md below.
  --exclude='README.public.md'
)

if [[ "$DO_DELETE" -eq 1 ]]; then
  RSYNC_ARGS+=(--delete)
fi
if [[ "$DRY_RUN" -eq 1 ]]; then
  RSYNC_ARGS+=(--dry-run --itemize-changes)
  log "DRY RUN — no files will be written"
fi

mkdir -p "$TARGET"
rsync "${RSYNC_ARGS[@]}" "$SRC/" "$TARGET/"

if [[ "$DRY_RUN" -eq 1 ]]; then
  log "Dry run complete."
  exit 0
fi

# Public README replaces the internal one.
cp "$PUBLIC_README" "$TARGET/README.md"
rm -f "$TARGET/README.public.md"

# --- Post-copy verification --------------------------------------------------
log "Verifying the snapshot is data-free…"
problems=()

for forbidden in ".env" "*.dump" "*.sql" "*.sqlite" "*.sqlite3" "*.tar.gz" "*.tgz"; do
  while IFS= read -r hit; do
    problems+=("data file: ${hit#$TARGET/}")
  done < <(find "$TARGET" -type f -name "$forbidden" -not -path '*/.git/*' 2>/dev/null)
done

for dir in node_modules dist .ruff_cache __pycache__ .venv venv; do
  while IFS= read -r hit; do
    problems+=("build/cache dir: ${hit#$TARGET/}")
  done < <(find "$TARGET" -type d -name "$dir" -not -path '*/.git/*' 2>/dev/null)
done

while IFS= read -r hit; do
  problems+=("internal mockups: ${hit#$TARGET/}")
done < <(find "$TARGET" -type d -path '*/frontend/public/mockups' 2>/dev/null)

if grep -rIl --exclude-dir=.git --exclude='export-public.sh' -E 'itadhesive\.tom\.[a-z]+\.be' "$TARGET" >/dev/null 2>&1; then
  while IFS= read -r hit; do
    problems+=("personal reference: ${hit#$TARGET/}")
  done < <(grep -rIl --exclude-dir=.git --exclude='export-public.sh' -E 'itadhesive\.tom\.[a-z]+\.be' "$TARGET")
fi

if [[ ${#problems[@]} -gt 0 ]]; then
  printf 'Forbidden content found:\n'
  printf '  - %s\n' "${problems[@]}"
  die "Refusing to publish. Fix the excludes or remove the files."
fi

# --- Fresh git history -------------------------------------------------------
if [[ "$DO_GIT" -eq 1 ]]; then
  cd "$TARGET"
  if [[ ! -d .git ]]; then
    log "Initialising a fresh git repository…"
    git init -q -b main
  fi
  if ! git config user.email >/dev/null 2>&1 || [[ -z "$(git config user.email || true)" ]]; then
    git config user.name "IT-Adhesive Export"
    git config user.email "export@localhost"
  fi
  git add -A
  if git diff --cached --quiet; then
    log "No changes to commit."
  else
    git commit -q -m "IT-Adhesive public snapshot"
    log "Committed $(git rev-parse --short HEAD) on $(git branch --show-current)"
  fi
fi

FILES="$(find "$TARGET" -type f -not -path '*/.git/*' | wc -l | tr -d ' ')"
SIZE="$(du -sh "$TARGET" | awk '{print $1}')"
log "Done: $FILES files, $SIZE at $TARGET"
