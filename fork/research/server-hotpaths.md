# server-hotpaths: where apps/server spends CPU and memory

Clone: `scratchpad/t3code` @ `69720261214c047e583b494675ea9624bbe3a00a` (2026-11-22). Shallow history starts 2026-08-22, so "90-day churn" = all commits in the clone.
Scratch artifacts: `scratchpad/prof/` (profiles, scripts, logs).

## Bottom line

- Steady-state server CPU is **Effect runtime + Effect Schema decode/encode + node:sqlite**. None of these is a rust-anything unit. Effect Schema validation alone was **28.6%** of sampled CPU.
- Ports that fit the bridge (bytes in, small JSON out, low churn) are all **user-triggered batch jobs**, not the chat streaming path:
  1. the usage transcript scan
  2. the agent-session import JSON selector
  3. one `diff` call
- Git cost is process spawning. Upstream already spends dozens of perf commits a quarter cutting spawn counts.
- Rust ports will not move idle memory, which is about 313 MB RSS / 152 MB V8 heap. That memory is module graph and Effect layers, not hot loops.
- Honest verdict: port 1 unit (usage scan), maybe 2 (agent-session JSON), and only behind a measured bench. The bigger server wins are TS-side: less Schema re-validation of trusted DB rows, and O(n) projection updates. Upstream would likely take those fixes too, which also removes merge cost.

## Part A: measurements

### Setup (worked, ~15 min)
- `node -v` → v24.20.0. The repo pins `engines.node 26.13.1` and `packageManager pnpm@12.14.0` (root `package.json`). Node 24 was used anyway. 2 Claude replay tests fail on it. Both failures look pre-existing and unrelated (assertion on subagent command-output streaming), and were not chased.
- `npx` is broken in Git Bash on this PC (`Cannot find module 'C:\Program Files\Git\Users\...\npx-cli.js'`). `corepack pnpm` in PowerShell worked and downloaded pnpm 12.14.0.
- `corepack pnpm install --frozen-lockfile` → exit 0, about 6 min. Only warning: mobile ratex download.
- `apps/server`: `vp pack` → "81 files, total: 70.30 MB, Build complete in 3511ms".

### Why not plain `--cpu-prof` or `rust-anything profile`
- `NODE_OPTIONS=--cpu-prof` under vitest wrote profiles only for the vitest parent and `vp` (2 files, parent user CPU 2.7 s). Vitest fork workers are killed, so their profiles never flush.
- `rust-anything profile apps/server -- node node_modules/vite-plus/bin/vp test run src/orchestration-v2/ThreadTransportPerformance.test.ts` (measured): "4391 ms in all; -0% of it in the repository's own code". The function table was empty, for the same worker reason.
- Fix used: a vitest setup file (`prof/prof-setup.mjs`) that runs `node:inspector` `Profiler.start/stop` inside each worker. It writes a `.cpuprofile` in `afterAll` and logs `process.resourceUsage().maxRSS`. It is injected through a wrapper config (`prof/vitest.prof.config.ts`), so the clone was not edited.

### Workload (a test-replay proxy, not production load)
`vp test run --config prof/vitest.prof.config.ts` on:
- `ClaudeReplayFixtures.integration.test.ts`
- `CodexReplayFixtures.integration.test.ts`
- `AcpRegistryReplayFixtures.integration.test.ts`
- `ws.test.ts`

These drive the real Orchestrator, adapters, ProjectionStore, sqlite and the ws layer from recorded provider transcripts. Result: 116 tests (114 pass), 309.85 s wall.

Caveats:
- The fixtures are small (for example `scripts/dev-replay/showcase_transcript.ndjson` is 6.3 KB).
- Each test builds fresh layers and a fresh DB, so setup and migrations are over-weighted.
- Streaming is simulated.

### CPU results (4 worker profiles, 230.9 s non-idle sampled)
Self time by bucket (`prof/attribute.mjs`):

| bucket | self | share |
|---|---:|---:|
| `effect` package (runtime + Schema + sql Statement) | 127.9 s | 55.4% |
| frames in `packages/shared` (almost all `nodeSqliteClient.ts`, i.e. native `node:sqlite` calls) | 31.1 s | 13.5% |
| `spawn` (git/process spawning) | 15.8 s | 6.8% |
| `readFileUtf8` (mostly module loading in tests) | 11.0 s | 4.8% |
| frames in `apps/server` | 10.3 s | 4.5% |
| GC | 9.8 s | 4.2% |

Effect self time by function (`prof/drill.mjs`):

| function | share |
|---|---:|
| `SchemaAST` | 8.1% |
| `SchemaGetter.try` | 7.7% |
| `internal/effect` anon | 4.4% |
| `MutableHashMap` | 2.9% |
| schema `interpreter` | 2.5% |
| `record.assignProperty` | 2.3% |
| `sql/Statement.compile` | 2.2% |
| `runLoop` | 2.1% |
| `parseChecks` | 2.0% |
| `dateTime.makeUnsafe` | 1.5% |

All Schema/record/dateTime frames together: **66.1 s = 28.6%** (`prof/schema-callers.txt`). 63.7 s of that has no server frame on the sync stack, because Effect's fiber `runLoop` is the stack root. That the callers are the ProjectionStore/EventStore `decode*Payload = Schema.decodeUnknownEffect(Schema.fromJsonString(...))` decoders (`ProjectionStore.ts:1447-1492`) is a **GUESS**, based on where those decoders sit and the 1.5 s that is directly attributed to `ProjectionStore.ts`.

Time credited to the innermost server/package frame:

| file | time | share |
|---|---:|---:|
| `nodeSqliteClient.ts` | 30.7 s | 13.3% |
| `ProjectionStore.ts` | 16.0 s | 6.9% |
| `VcsProcess.ts` | 1.2 s | 0.5% |

Everything else, including Orchestrator, adapters, EventSink, ProviderEventIngestor, WireProjection and assistantStreaming, is under 0.1% each. Line numbers inside those files are vite-transformed and should not be trusted.

### Memory results
- Test workers, peak RSS / peak heapUsed (`prof/rss2.jsonl`). These inflate across 40 tests per worker, so treat them as an upper bound, not server RSS:

| worker | peak RSS | peak heapUsed |
|---|---:|---:|
| Claude replay | 2004 MB | 1720 MB |
| Codex | 1379 MB | 1146 MB |
| ACP | 1353 MB | 1137 MB |
| ws | 625 MB | 434 MB |

- The 320 MB maxRSS in the first run (`prof/rss.jsonl`) is the vitest parent, not the server.
- **Real built server, idle and isolated.** Command: `node dist/bin.mjs --base-dir prof/t3home --port 49731 --host 127.0.0.1 --no-browser` under `scripts/profile-startup.mjs`, killed after 60 s. Data dir was separate from the live T3 install.
  - It reached "Listening on http://127.0.0.1:49731" about 1.5 s after migrations.
  - `prof/startup/10692-0.process.json` at about 20 s: `rss 327901184` (313 MB), `heapUsed 159523488` (152 MB), CPU user 2.66 s / sys 1.88 s.
  - Windows sample: WorkingSet 451 MB, Private 505 MB, CPU 4 s.
  - Startup self time 2.6 s. The top bundle chunk is `dist/Schema-*.mjs` at 22.1% (Effect Schema again), then `node:internal` at 27.4%.

## Part B: static candidates

Churn = commits in the 90-day clone (`git log --since=90.days --oneline -- <file> | wc -l`). Function churn uses `git log -L :fn:file`.

| # | Candidate | path:line | Why heavy | Pure? | Churn file / fn | Verdict |
|---|---|---|---|---|---|---|
| 1 | Usage transcript scan | `usage/usageTranscriptReader.ts:334` (`readTranscriptRecords`), `:328` (`transcriptLineGate`, byte-marker filter), `:381` (`parseLine`). Per-format `JSON.parse` in `provider/Drivers/claudeUsage.ts:26`, plus `codexUsage.ts`. Caller `UsageService.ts:596` | Walks every Claude/Codex transcript in 256 KB chunks (`:47`), splits lines, gates on markers, JSON-parses usage lines. First scans of years of history can be GBs. Upstream keeps optimizing it (perf commits #39659, #36009, #31586, #33993, #25711) | Mostly pure: path + resume offset in, usage records out. The Effect Schema state codec (`:351`) stays in TS | reader 16 / `readTranscriptRecords` 11; claudeUsage 9 / `parseClaudeLine` 2; codexUsage 14 | **Best port unit.** Batch the whole file in Rust (memchr gate + serde/simd-json). Cost is not measured by the replay workload: **GUESS**, bench it on a real `~/.claude/projects` copy first |
| 2 | Agent-session import JSON selector | `project/AgentSessionJson.ts:49-192` (`createTranscriptJsonReader`, token-level stream-json + Assembler). Used at `project/AgentSessionScanner.ts:1323,1357` | stream-json tokenizes every character in JS, per-token callbacks, then reassembles. Limits allow 4 GB transcripts and 100 per import (`AgentSessionScanner.ts:87-91`) | Reader is pure. The selector comes from an Effect `SchemaAST` walk (`AgentSessionJson.ts:10-42`), which would need to be precomputed into a path set | 5 / 5 | Good shape, rare trigger (user imports sessions). Second pick |
| 3 | Antigravity edit diff | `provider/acp/AntigravityEditLocation.ts:115` (`diff.structuredPatch` of before/after) | Myers diff, O(ND), on whole files per edit | Pure | 1 | Pure and stable, but niche provider. Low value |
| 4 | Claude create-file patch | `orchestration-v2/Adapters/ClaudeAdapterV2.ts:4085` | `structuredPatch("/dev/null", ..., "", content)`. Linear, cheap | Pure | file 268 | Not worth it |
| 5 | Git output parsers | `vcs/GitVcsDriverCore.ts:261` (`parseReviewNumstat`), `:300` (`parsePorcelainPath`) | Small string splits. The real cost is spawning git (`:1076-1124`), 6.8% `spawn` self in the profile | Pure | file 206 / fn 3 and 1 | Not worth it. Bridge overhead is about the same as the work. In-process git (gitoxide) would help but is tangled with Effect `ChildProcessSpawner` and diagnostics |
| 6 | Projection reducer | `orchestration-v2/ProjectionStore.ts:1035` (`applyToProjection`), `:937` (`upsertById`, O(n) copy), `:1099/1130/1199` → `:1610` (`withLocalVisibleTurnItems`) → `:1593` (`activeLocalTurnItems`) → `packages/shared/src/orchestrationV2Timeline.ts:75` | Every run/node/turn-item event rebuilds visibility over all turn items, so a replay loop (`Orchestrator.ts:1963`) is O(n²). Measured: ProjectionStore 6.9% attributed | Pure, but takes and returns the whole projection object graph | file 196 / fn 10 | **Bad bridge shape.** Marshalling the graph costs more than the JS. Fix it in TS (incremental visibility). Upstream-friendly |
| 7 | Effect Schema decode/encode of DB rows and wire | `ProjectionStore.ts:1328-1492` (`encode*`/`decode*` with `fromJsonString`), `ws.ts:3788` (`RpcSerialization.layerJson`) | **Measured 28.6% CPU** (plus 22% of startup self) | Not portable. It is the Effect library interpreting ASTs over JS objects | contracts/orchestrationV2.ts 144 | TS-side: skip validation for trusted sqlite rows, decode lazily or cache. Not rust-anything |
| 8 | sqlite | `packages/shared/src/nodeSqliteClient.ts` (`node:sqlite` `DatabaseSync` plus a checkpoint worker at about `:674`), PRAGMAs at `persistence/Sqlite.ts:72-89` | Measured 13.3% attributed, mostly native exec + `sql/Statement.compile` 2.2% | Already native C | 37 | Exclude. Cut query count instead |
| 9 | ws fan-out and live stream | `ws.ts:917` (`subscribeOrchestrationV2Thread`), `orchestration-v2/LiveStreamBudget.ts:29` (`serializedSize` = `JSON.stringify` per item, WeakMap cached), `WireProjection.ts:383` (per-subscriber body deduper), `ThreadLiveEventCoalescer.ts:18` (50 ms window) | Per-subscriber JSON + Schema encode | Effect Stream / RPC tangled, object graphs | ws 260, LiveStreamBudget 8, WireProjection 16 | Not worth it. Each under 0.1% in the profile |
| 10 | Streaming text accumulation | `Adapters/ProviderTextDeltaCoalescer.ts` emits the full accumulated `text` every 50 ms (`ClaudeAdapterV2.ts:9330`, `CodexAdapterV2.ts:263`). `message.updated` carries the whole text (`WireProjection.ts:409`) | O(n²) bytes per long message across persist + wire | Effect-tangled | coalescer 1 | Design issue (send deltas). TS/protocol change, not a port |
| 11 | Markdown boundary scan | `orchestration-v2/assistantStreaming.ts:45` (`advanceScan`, resumes from the previous scan) | Incremental, cheap | Pure | 8 / 4 | Not worth it |
| 12 | Attachments base64 | `ClaudeAdapterV2.ts:3325,3377`, `CodexAdapterV2.ts:3856` (`Buffer.toString("base64")`) | Native C++ already | n/a | — | Exclude |
| 13 | Provider JSON lines | `CodexAdapterV2.ts:1856` (`JSON.parse` of JSON-RPC). Claude SDK parses its own stream | V8 `JSON.parse` is native. A Rust bridge adds a copy | n/a | — | Exclude |
| 14 | Workspace file search | `workspace/WorkspaceSearchIndex.ts:43` (`@ff-labs/fff-node`, a native Rust lib) | Already native | — | 30 | Exclude |
| 15 | MCP service | `mcp/OrchestratorMcpService.ts:1122,1246` (`JSON.stringify` for output and byte budgets) | Small payloads | Effect-tangled | 153 | Not worth it |

Already-native pieces in the repo: `native/resource-monitor` (Rust, sysinfo), `node-pty`, `node:sqlite`, fff-node, `native/libghostty-vt`.

### Upstream perf pattern (evidence for where the cost really is)
- `git log --since=90.days --format=%s | grep -c '^perf'` → 843 perf commits across the monorepo.
- 271 of them are scoped server/shared/usage/vcs.
- 57 mention git status/branch/worktree/processes, for example "branch list reloads run 6 git processes instead of 9 (#40376)".
- Memory fixes are retention bugs, for example #17786 and #13763. Those are TS logic, not hot loops.

## Ranking: (cost) x (low churn) x (purity)

1. Usage transcript scan: high cost, but only during scans (GUESS). Low/medium churn, mostly pure. **Port first, behind a bench.**
2. AgentSessionJson reader: high cost per import, rare trigger. Churn 5. Pure once the selector is precomputed.
3. Antigravity `structuredPatch`: low cost, churn 1, pure. Only if trivial.
4. Everything on the chat/streaming path: cost is real but lives in Effect, Schema and sqlite, which are not portable. Do TS fixes (items 6, 7, 10). Rust ports would not help.

## Risks / unknowns
- The profile is a test-replay proxy on Node 24, not Node 26 or real user load. Usage and import scans were never exercised.
- Schema callers are inferred (GUESS), because async Effect stacks hide them.
- An idle-RSS win from Rust is unlikely. A smaller bundle or lazy layers would matter more.
