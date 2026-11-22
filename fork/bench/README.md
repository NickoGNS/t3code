# fork/bench: Phase 1 baselines

Re-runnable measurements for `fork/research/PLAN.md` Phase 1. Windows only. Raw output and data copies go to a data dir outside the repo. `baseline.json` holds aggregate numbers only: no paths, project names or transcript text.

Common flags for the `.mjs` scripts:
- `--data <dir>`: raw output and the transcript copy. Default `%TEMP%/t3code-bench`.
- `--root <dir>`: the t3code checkout whose `apps/server` is measured. Default: this repo. It needs `node_modules`, and server-idle also needs `apps/server/dist` (`corepack pnpm install`, then `vp pack` in `apps/server`).
- `--runs <n>`: default 3. Each run is a fresh process.

## Rerun everything

```sh
D=$TEMP/t3code-bench
pwsh -NoProfile -File fork/bench/sample-tree.ps1 -Samples 3 -IntervalSec 10 -Out "$D/tree.json"
node fork/bench/server-idle.mjs   --data "$D"
node fork/bench/usage-scan.mjs    --data "$D"
node fork/bench/session-import.mjs --data "$D"
node fork/bench/baseline.mjs      --data "$D"   # machine, versions, tree aggregates
```

Each script merges its own section into `baseline.json`. Every number is reported as `{runs, median, spreadPct}`, where spread = (max - min) / median. A measurement that fails is stored as `{failed: reason}`.

## What each script measures

| Script | What | Notes |
|---|---|---|
| `sample-tree.ps1` | The running T3 Code desktop tree. It reports private bytes, working set and CPU-seconds delta in these buckets: `chromium` (`--type=` processes), `electron-main`, `node-server` (`server.asar`), `snapshot-workers` (`snapShot\*.cjs`), `native-helpers` (`t3-resource-monitor` and other non-Electron app children), `total-app` | Read-only (CIM and Get-Process). It walks only through app processes, so the agent subtree (claude.exe, codex, MCP servers, shells under the server) is excluded and reported only as `excludedAgentSubtree`. The CPU delta counts PIDs alive in both the first and the last sample. Fixes the old sampler's `snapShot\(\w+)` regex: it escaped the paren, not the backslash, so the workers fell into `other`. |
| `server-idle.mjs` | Built `apps/server/dist/bin.mjs` under stock `node` and under the installed T3 Code exe with `ELECTRON_RUN_AS_NODE=1` (the exe path comes from the running app, or from `--electron <exe>`). It records time to first TCP accept, then RSS, heapUsed, private bytes and CPU after `--idle` seconds (default 20) | Throwaway `--base-dir`, HOME and USERPROFILE under the data dir; free port; `T3CODE_*`, `CLAUDE_CONFIG_DIR` and `CODEX_HOME` cleared. Memory comes from the `idle-probe.cjs` preload (`--require` in argv, never `NODE_OPTIONS`). One warm-up run per runtime fills the compile cache. Its listen time is `coldListenS`, and it is left out of the median. Only the spawned server tree is killed. The empty HOME makes this fresh-install idle. A live server with real history sits much higher. |
| `usage-scan.mjs` (M1) | A first full usage scan: `listTranscriptFiles(dir, 0)` plus `readTranscriptRecords` with `claudeUsageFormat` / `codexUsageFormat`, 4 files at a time like `UsageService`. It records wall time, CPU time, peak RSS and event-loop delay p99/max | It first copies `~/.claude/projects` and `~/.codex/sessions` transcripts read-only into `<data>/home-copy`. Over 20 GiB it copies the largest files up to 20 GiB. The child runs with HOME and USERPROFILE set to the copy. Server TS is imported directly by stock node (native type stripping), with no build. Leaves out UsageService dedupe, aggregation and cache writes. |
| `session-import.mjs` (M2) | The agent-session import reader on the 5 (`--top`) largest `.jsonl` in the copy: per line `createTranscriptJsonReader` with the schema selector, then `TranscriptRecord` decode, in 32 KiB reads. This mirrors the loop in `AgentSessionScanner.ts`. Same metrics as M1, plus wall time per file | `TranscriptRecord` is private upstream, so a copy lives in the script, marked `shortcut:`. For each file it reports records, reserved MiB, and whether the real import's 100k-record cap or 32 MiB history cap would stop it early. A file past either cap makes the number an upper bound. Leaves out thread building and DB writes. |
| `baseline.mjs` | Writes `machine`, `date`, `app_version`, `node_versions` and the tree aggregates from `<data>/tree.json` | |

## The bars in PLAN.md

- **Phase 1 exit:** 3 runs each, spread ≤ 10% per bucket (GUESS bar). GPU private memory and scan CPU swing more than that. Read `spreadPct` before trusting a median.
- **M1 port bar (PLAN 3.1):** the usage scan is ported only if both halves hold:
  1. Cost gate: a first full scan costs **CPU > 5 s or event-loop p99 > 100 ms**.
  2. Win gate: `rust-anything bench` shows **≥ 3x end-to-end** on the same real data.

  This folder measures half 1 only.
- **M2 port bar:** the same two halves, for importing the largest real sessions.
- **Phase 2 gate (runtime flags):** real-server idle RSS drops ≥ 10% (from `server_idle`) and replay p95 latency rises ≤ 5%.
- **Tauri bar (PLAN 2.2):** tree private bytes at least 150 MB below Electron's `total-app.privMB`, with the agent subtree excluded and the preview closed, 3 runs x 3 samples, measured with `sample-tree.ps1`.

## Not covered yet (PLAN Phase 1)

- A 10-minute idle sample plus one streaming thread (`sample-tree.ps1 -Samples 60 -IntervalSec 10` while a thread streams).
- A long real-session replay, and a run under stock Node 26.13.1. Only Node 24.20.0 is installed here.
- M3 (production-like profile) and M4 (Schema time attribution).
- M1/M2 under the Electron-as-node runtime the desktop server actually uses.
