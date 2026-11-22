#!/usr/bin/env bash
# Usage: fork/scripts/sync.sh [--push] [--reset]
# Merges upstream/main into sync/<date>; with --push also pushes it and opens or updates the PR.
# Refuses to rebuild sync/<date> while it holds commits this script did not make; --reset discards them.
# Exit codes: 0 merged or up to date, 1 error, 2 merge conflicts (listed in fork/out/summary.md).
set -euo pipefail
shopt -s nullglob

own_commits='^[0-9a-f]+ (fork: disable rust units for merge|merge upstream [0-9a-f]+|fork: re-record ports, refresh port map)$'

# The whole body is parsed before it runs, so switching branches under the running script is safe.
main() {
  local push=0 reset=0 arg
  for arg in "$@"; do
    case "$arg" in
      --push) push=1 ;;
      --reset) reset=1 ;;
      *) echo "usage: $0 [--push] [--reset]" >&2; exit 1 ;;
    esac
  done

  cd "$(git rev-parse --show-toplevel)"
  if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
    echo "sync: working tree has uncommitted changes; commit or stash them first" >&2
    exit 1
  fi

  local day branch out=fork/out units=(rust/*-rs)
  start=$(git symbolic-ref --quiet --short HEAD || git rev-parse HEAD)
  day=$(date -u +%F)
  branch="sync/$day"
  mkdir -p "$out"
  : > "$out/passing.txt"
  : > "$out/failing.txt"
  rm -f "$out/summary.md"
  trap cleanup EXIT

  git fetch --quiet upstream
  git fetch --quiet origin
  git switch --quiet main
  git pull --quiet --ff-only origin main
  if (( ! reset )); then
    local foreign
    foreign=$(for ref in "$branch" "origin/$branch"; do
      git rev-parse -q --verify "$ref^{commit}" > /dev/null || continue
      git log --format='%h %s' "$ref" ^main ^upstream/main
    done | grep -Ev "$own_commits" | sort -u || true)
    if [[ -n "$foreign" ]]; then
      echo "sync: $branch has commits not made by this script (a hand resolution?):" >&2
      echo "$foreign" >&2
      echo "sync: push it and open the PR by hand (see fork/README.md), or rerun with --reset to discard them" >&2
      exit 1
    fi
  fi
  local base upstream_sha incoming
  base=$(git merge-base HEAD upstream/main)
  upstream_sha=$(git rev-parse --short upstream/main)
  incoming=$(git rev-list --count HEAD..upstream/main)
  git switch --quiet -C "$branch"

  # Kill switch: every unit back to TypeScript; a no-op while enable runs only at build time (ADR-6).
  for c in "${units[@]}"; do rust-anything disable "$c"; done
  git diff --quiet || git commit --quiet -am "fork: disable rust units for merge"

  local status="merged $incoming upstream commits (upstream/main $upstream_sha)"
  if ! git merge --quiet --no-ff upstream/main -m "merge upstream $upstream_sha"; then
    if git diff --name-only --diff-filter=U | grep -qx pnpm-lock.yaml; then
      git checkout --theirs pnpm-lock.yaml
      corepack pnpm install --lockfile-only
      git add pnpm-lock.yaml
    fi
    local conflicts
    conflicts=$(git diff --name-only --diff-filter=U)
    if [[ -n "$conflicts" ]]; then
      { echo "# Sync $day: merge conflicts"
        echo
        echo "Merging upstream/main $upstream_sha into main conflicts in:"
        echo
        sed 's/^/- /' <<<"$conflicts"
        echo
        echo "Resolve by hand (if \`$branch\` is not local yet, run \`bash fork/scripts/sync.sh\` first):"
        echo
        echo '```sh'
        echo "git switch $branch && git merge upstream/main   # fix conflicts, then git commit"
        echo "git push -u origin $branch"
        echo "gh pr create --base main --head $branch --title \"sync upstream $day\""
        echo '```'
        echo
        echo "Do not rerun sync.sh for $branch afterwards: it refuses while the branch has your commits, and \`--reset\` throws them away."; } > "$out/summary.md"
      cat "$out/summary.md"
      exit 2
    fi
    git commit --quiet --no-edit
  fi
  (( incoming )) || status="already up to date with upstream/main $upstream_sha"

  node fork/scripts/bridge-contract.mjs --check > "$out/contract.txt" 2>&1 || true
  git diff --name-only --diff-filter=A "$base" upstream/main -- .github/workflows > "$out/new-workflows.txt"

  if (( ${#units[@]} )); then
    corepack pnpm install --frozen-lockfile
    if ! rust-anything map . --check; then
      for c in "${units[@]}"; do
        if rust-anything record "$c" && rust-anything diff "$c" && rust-anything gate "$c"; then
          echo "$c" >> "$out/passing.txt"
        else
          echo "$c" >> "$out/failing.txt"
        fi
      done
    fi
    rust-anything map . --write
    git add rust/
    git diff --cached --quiet || git commit --quiet -m "fork: re-record ports, refresh port map"
  fi

  { echo "# Sync $day"
    echo
    echo "Branch \`$branch\`: $status."
    echo
    echo "## Bridge contract"
    echo
    echo '```'; cat "$out/contract.txt"; echo '```'
    echo
    echo "## New upstream workflows (disable after merge)"
    echo
    bullets "$out/new-workflows.txt"
    echo
    echo "## Units passing gate"
    echo
    bullets "$out/passing.txt"
    echo
    echo "## Units failing gate (stay off)"
    echo
    bullets "$out/failing.txt"; } > "$out/summary.md"
  cat "$out/summary.md"

  if (( push )) && (( incoming )); then
    local repo
    repo=$(git remote get-url origin | sed -E 's#\.git$##; s#^.*github\.com[:/]##')
    # Same-day reruns rebuild the branch from main; the foreign-commit check above keeps this from dropping hand work.
    git push --quiet --force-with-lease -u origin "$branch"
    local pr
    pr=$(gh pr list -R "$repo" --head "$branch" --state open --json number --jq '.[0].number // empty')
    if [[ -n "$pr" ]]; then
      gh pr edit "$pr" -R "$repo" --body-file "$out/summary.md"
    else
      gh pr create -R "$repo" --base main --head "$branch" --title "sync upstream $day" --body-file "$out/summary.md"
    fi
  fi
}

bullets() {
  if [[ -s "$1" ]]; then sed 's/^/- /' "$1"; else echo "none"; fi
}

# Abort a half-done merge and return to the branch the run started on.
cleanup() {
  [[ -n "${start:-}" ]] || return 0
  if git rev-parse -q --verify MERGE_HEAD > /dev/null; then git merge --abort; fi
  git switch --quiet "$start" 2> /dev/null || git switch --quiet --detach "$start"
}

main "$@"
