#!/usr/bin/env bash
# Usage: fork/scripts/disable-upstream-workflows.sh [--apply]
# Disables every active workflow on origin except .github/workflows/fork-*.yml. Dry run unless --apply.
set -euo pipefail

apply=0
case "${1:-}" in
  --apply) apply=1 ;;
  "") ;;
  *) echo "usage: $0 [--apply]" >&2; exit 1 ;;
esac

# gh would default to the upstream remote, so name origin's repo explicitly.
repo=${GH_REPO:-$(git remote get-url origin | sed -E 's#\.git$##; s#^.*github\.com[:/]##')}

targets=$(gh workflow list -R "$repo" --all --limit 500 --json id,path,state \
  --jq '.[] | select(.state == "active" and (.path | startswith(".github/workflows/"))
    and (.path | test("^\\.github/workflows/fork-[^/]*\\.ya?ml$") | not)) | "\(.id) \(.path)"')

if [[ -z "$targets" ]]; then
  echo "$repo: no active non-fork workflows"
  exit 0
fi

while read -r id path; do
  if (( apply )); then
    gh workflow disable "$id" -R "$repo"
    echo "disabled $path"
  else
    echo "would disable $path"
  fi
done <<<"$targets"
