# fork/

Private fork of T3 Code (`origin`), merged from `upstream` (pingdotgg/t3code, fetch only) every day. Goal: faster and lighter on Windows. Rust ports land only where a real-data bench proves a win; a Tauri shell only if a prototype saves 150 MB of tree-private memory over Electron. The plan and its sources are in `research/PLAN.md`.

Rules: add files, do not edit upstream files except the patches in `PATCHES.md`. Upstream workflows stay as files and are disabled in settings; fork CI is `.github/workflows/fork-*.yml`.

## Sync loop

`fork/scripts/sync.sh` fetches upstream, rebuilds `sync/<date>` from `main`, merges `upstream/main`, and writes reports to `fork/out/` (`summary.md` is the PR body). It runs `bridge-contract.mjs --check` (report only) and, once crates exist under `rust/`, re-records and re-gates them. It returns to your branch when done.

```sh
bash fork/scripts/sync.sh          # local only
bash fork/scripts/sync.sh --push   # also push the branch and open or update the PR
bash fork/scripts/sync.sh --reset  # rebuild sync/<date> even if it holds hand-made commits (discards them)
```

On merge conflicts it exits 2 and `fork/out/summary.md` lists the files and the commands: merge on `sync/<date>` by hand, then `git push -u origin sync/<date>` and `gh pr create --base main --head sync/<date>`. Do not rerun `sync.sh` for that day; it refuses while the branch has commits it did not make.

`fork-sync.yml` runs it daily with `--push`; a human merges the PR. It needs a `FORK_SYNC_TOKEN` repo secret (PAT; classic: `repo` + `workflow`, fine-grained: contents, pull requests and workflows write) and fails at once without it, because `GITHUB_TOKEN` cannot push the upstream workflow-file changes most merges bring. `fork-ci.yml` checks PRs and `main`, and on `main` re-disables any new upstream workflow.

- `node fork/scripts/bridge-contract.mjs --check|--write [--ipc <file>]`: compare or refresh `contract/desktop-bridge.json`, the `DesktopBridge` and `DesktopPreviewBridge` members from `packages/contracts/src/ipc.ts`.
- `bash fork/scripts/disable-upstream-workflows.sh [--apply]`: disable every non-`fork-*` workflow on origin; dry run by default.

## Benches

Benches go in `fork/bench/` (Phase 1, not written yet). Each runs on a copy of real data, outside the repo or under the git-ignored `fork/bench/data/`, 3 runs per number, and records results in `fork/bench/baseline.json`. Port bench: `rust-anything bench rust/<unit>-rs`.
