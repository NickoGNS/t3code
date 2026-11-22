# server-runtime: cheapest memory and startup cuts for apps/server without forking its code

Clone: `scratchpad/t3code` (paths below relative to it). Host for measurements: Windows 11, Node v24.20.0, Bun 1.4.5, rustc 1.100.0. Scratch benches: `scratchpad/napibench/`, `scratchpad/buncompat/`, `scratchpad/bcscripts/`.

## 1. How the server runs today (read in source)

- Package `t3` v0.1.11, bin `t3 -> ./dist/bin.mjs`, `engines.node: "^22.16 || ^23.11 || >=24.10"` (`apps/server/package.json:10-12, 26-28`). Root pins `engines.node: "26.13.1"`, `packageManager: pnpm@12.14.0` (root `package.json:75-78`).
- Desktop spawns the server as a child of the **Electron binary in Node mode**: `executablePath: process.execPath`, env `ELECTRON_RUN_AS_NODE: "1"`, args `[--require <compileCachePath>] <backendEntryPath> --bootstrap-fd 3`, plus extra fds 3-7 for bootstrap/telemetry/browser streams (`apps/desktop/src/backend/DesktopBackendConfiguration.ts` ~lines 562-584 of the file; spawn in `apps/desktop/src/backend/DesktopBackendManager.ts` ~lines 470-495 using `additionalFds`). Electron is `44.10.1` (`apps/desktop/package.json:26`).
- Startup already optimised upstream:
  - `bin.ts` keeps a tiny launcher graph, loads the CLI lazily; fast paths (`acp-mcp-bridge`, `acp-mcp-call`, workers) skip "seconds of evaluation" of the full CLI graph (`apps/server/src/binMain.ts:3-5`, `:6-50`).
  - Compile cache: `enableCliCompileCache()` (`apps/server/src/cliCompileCache.ts:8-28`) for CLI; desktop uses a **prepared, portable, shipped compile cache** generated at package time (`scripts/lib/server-compile-cache.ts:69-142` `enablePreparedServerCache`, `:144-182` `generatePreparedServerCache`), and `flushCompileCache` after startup because "Windows force-kills on quit" (`apps/server/src/compileCache.ts:14-23`).
  - SEA already exists: `build:exe` -> `node scripts/cli.ts build-exe` builds `dist-exe/t3` via Node `--build-sea` (`apps/server/scripts/cli.ts:105-187`), with `seaConfig: { useCodeCache: false, execArgv: ["--require-module"] }` because "Node SEA useCodeCache breaks import(), which the server needs" (`apps/server/vite.config.ts:130-135`). Bootstrap capped at 1 MiB for "the service launcher's memory win" (`apps/server/scripts/cli.ts:160-167`). The SEA "still resolves native packages from a node_modules tree beside it" (`cli.ts:184`).
  - In SEA mode the CLI compile cache is **skipped**: `if (NodeSea.isSea()) return;` (`cliCompileCache.ts:10-11`). So the SEA path has neither SEA code cache nor module compile cache.
- Persistence is `node:sqlite` via `@t3tools/shared/nodeSqliteClient` (`apps/server/src/persistence/Sqlite.ts:9, 27`), not a native sqlite addon.
- Native deps: `node-pty ^1.2.0-beta.15` (loaded with `require`, kept external, `apps/server/src/terminal/NodePtyAdapter.ts:38-42`), `@napi-rs/keyring`, `@ff-labs/fff-node`, `ffi-rs`, `transcribe-cpp` (`apps/server/package.json` deps). So shipping one more napi-rs `.node` beside the server is an existing, solved packaging path.
- Effect is `4.1.5`, `@effect/platform-node 4.1.5`, `undici 8.12.4` (`pnpm-workspace.yaml:51-52,71,82`).
- Upstream already caps child heaps: DocumentText worker gets `NODE_OPTIONS ... --max-old-space-size=192` (`apps/server/src/provider/DocumentText.ts:83`). No heap flags on the main server anywhere (grep for `max-old-space|max-semi|optimize-for-size` in apps/packages/scripts found only that, tests and mobile EAS).

## 2. CRITICAL for the Tauri plan: pointer compression

- Electron has V8 pointer compression ON since Electron 14 (https://www.electronjs.org/blog/v8-memory-cage: "we previously enabled a related technology, pointer compression, in Electron 14"). Because the server runs inside Electron's binary (`ELECTRON_RUN_AS_NODE`), **today's desktop server heap is already compressed**.
- Stock Node is not: measured `node -p process.config.variables.v8_enable_pointer_compression` -> `0`, heap limit 4288 MB on this host (Node 24.20.0).
- Platformatic's node-caged benchmark (Node 25, AWS EKS, Next.js SSR app): "50% memory savings with only a 2-4% increase in average latency ... reduced P99 latency by 7%" (https://blog.platformatic.dev/we-cut-nodejs-memory-in-half). Vendor benchmark, server workload, not ours.
- Availability: pointer-compressed Node builds exist only as unofficial **Linux** flavors (`linux-x64-pointer-compression` v14-v22 only; `linux-arm64-pointer-compression` v22.17+, v24.2+, v26.x) plus the platformatic Docker image (https://github.com/nodejs/unofficial-builds README table). No Windows/macOS build found. Compressed builds have a different ABI for non-Node-API addons (search summary of unofficial-builds; node-pty/keyring/napi-rs are Node-API, so GUESS: they load fine).
- **Measured** (downloaded `electron-v44.10.1-win32-x64.zip` from GitHub releases into `scratchpad/electron44/`, ran with `ELECTRON_RUN_AS_NODE=1`):
  - `process.versions.node` = 24.22.1, `v8_enable_pointer_compression` = **1**, heap limit 4192 MB.
  - Same toy Effect HTTP server, 3 runs each: Electron-as-node `heapUsed` 17.8-17.9 MB, RSS 98.0-99.2 MB; stock Node 24.20.0 `heapUsed` 33.7-33.8 MB, RSS 108.6-110.9 MB. So **~47% less JS heap, ~10% less RSS** on the toy.
  - Idle `-e`: Electron-as-node RSS 36.3/39.0 MB, heap 2.4 MB; Node RSS 52.2/52.3 MB, heap 3.9 MB.
- Consequence: if Tauri replaces Electron and the server moves to stock Node (or the upstream SEA built from stock Node), the server's JS heap roughly **doubles** (measured on the toy; on the real server the ratio applies to heapUsed, and RSS grows by that delta - magnitude on the real server unmeasured). The Tauri RAM win on the shell side could be partly eaten by the server side. Options: (a) build Node from source with `--experimental-enable-pointer-compression` for Win/mac (cost: own toolchain, ABI checks, 4 GiB per-isolate heap cap); (b) keep Electron's binary only as the server runtime (`electron` in run-as-node mode; the zip is 150.7 MB, measured; this keeps today's prepared compile cache logic intact too, but defeats much of the "no Electron" goal on disk); (c) Bun (JavaScriptCore, different heap model; see section 4). This must be measured before committing to Tauri: run the real server under Electron-as-node vs stock Node and compare `heapUsed`/RSS after an identical replay.

## 3. Node flags (cheap, no code fork)

Docs (https://nodejs.org/api/cli.html):
- `--max-old-space-size=MiB`: "As memory consumption approaches the limit, V8 will spend more time on garbage collection". It is a ceiling, not a target.
- `--max-semi-space-size=MiB`: young gen is 3x semi-space; "Increasing ... may improve throughput ... at the cost of more memory". "For memory limits up to and including 2GiB, the default max size of a semi-space will be less than 16 MiB on 64-bit systems." Lowering it trades throughput for memory.
- `--max-old-space-size-percentage` exists (takes precedence over `--max-old-space-size`).
- `NODE_COMPILE_CACHE`, `NODE_COMPILE_CACHE_PORTABLE=1`, and `NODE_COMPILE_CACHE_READONLY=1` (added v26.8.0) exist; compile cache "no longer experimental" since v25.4.0 (https://nodejs.org/api/cli.html, https://nodejs.org/api/module.html).

Measured on a toy Effect 4.1.5 `@effect/platform-node` HTTP server + one fetch (`scratchpad/bcscripts/effect-http.mjs`), RSS after 1.5 s, 3 runs each, Node 24.20.0 Windows:

| flags | RSS MB |
|---|---|
| none | 108.1 / 108.2 / 108.4 |
| `--max-semi-space-size=1` | 85.7 / 85.9 / 85.5 |
| `--optimize-for-size` | 84.0 / 83.9 / 83.5 |
| both | 84.9 / 84.3 / 84.3 |
| `--max-old-space-size=256` | 112.5 / 112.8 / 112.9 (no win; it is only a ceiling) |
| `--v8-pool-size=1` | 109.0 / 109.1 / 109.1 (no win) |
| `--jitless` | crashes: `ReferenceError: WebAssembly is not defined at lazyllhttp` (undici fetch needs wasm) - unusable |

So ~22 MB (~20%) RSS drop on a toy from a semi-space cap. Real server effect unknown; throughput cost unknown (GUESS: small for an IO-bound websocket server, measurable for bursty JSON/stream parsing). Must be benched on the real server with the record/replay harness.

How to inject without forking code:
- Desktop path today: args array in `DesktopBackendConfiguration.ts` (one-line patch; conflict risk low but nonzero). Do **not** use `NODE_OPTIONS` env: the env is inherited by provider children (`extendEnv: true`, same file), e.g. Claude Agent SDK / Codex CLIs, and upstream deliberately uses `--require` to stop "cache settings leaking to provider subprocesses" (same file, comment above `args`).
- Tauri path: the Tauri sidecar spawner owns argv, so flags live in the fork's Rust shell, zero upstream conflict.
- SEA path: SEA config `execArgv` (docs: `"execArgv": ["--no-warnings", "--max-old-space-size=4096"]`, https://nodejs.org/api/single-executable-applications.html) - upstream already sets `execArgv: ["--require-module"]` (`vite.config.ts:134`), so appending flags is a one-line fork patch there.

## 4. Bun as server runtime (measured + docs)

Docs (https://bun.sh/docs/runtime/nodejs-compat, page says it tracks Node v26):
- `node:sqlite` "Fully implemented" (backup() is sync). Measured: works, sqlite 3.54.1.
- `node:sea` "Not implemented". Measured: `No such built-in module: node:sea`. **Hard blocker**: `apps/server/src/bin.ts:3` and `apps/server/src/cliCompileCache.ts:6` statically `import * as NodeSea from "node:sea"` - the entrypoint will not load under Bun without patching upstream files.
- `node:module`: "Missing ... registerHooks". Measured `typeof registerHooks === "undefined"`. Used by `bin.ts` SEA loader (only in SEA branch, but import above already fails).
- `node:v8`: `setFlagsFromString` ignores flags; heap stats describe JSC.
- `node:child_process`: partial (no `channel.ref/unref`, `spawnSync` lacks extra stdio). Extra fds 3-7 on spawn: not verified under Bun (GUESS: works for the server as the child, since the parent spawns it; the server itself spawning with extra fds is unverified).
- Bun's own PTY (`Bun.spawn({terminal})`) is POSIX only (https://bun.com/blog/bun-v1.3.5: "Terminal support is only available on POSIX systems").

Measured (Windows, `scratchpad/bcscripts/`):
- `node-pty@1.2.0-beta.15` prebuild spawning `cmd.exe /c echo PTY_OK`: works on Node 24.20.0 and Bun 1.4.5 (`exit 0 sawOutput true` on both).
- Toy Effect 4.1.5 platform-node HTTP server: works on Bun; RSS 73.9 / 75.2 MB vs Node 108.4 / 108.5 MB (Node with `--max-semi-space-size=1`: ~85.7).
- Idle process RSS: Node 52.6-52.8 MB, Bun 28.7 MB. Bare `-e 0` wall time on Windows: noise-level (Node 207-260 ms, Bun 196-272 ms) - no clear startup win.
- napi-rs addon loads and runs under Bun (section 5).

Verdict: Bun saves ~30% RSS on the toy, but needs upstream-file patches (`node:sea` imports, SEA loader), loses V8 compile-cache work upstream invested in, and Bun-specific bugs become the fork's problem on every upstream merge. GUESS: not "cheapest"; treat as an experiment behind a switch, after the pointer-compression question is answered.

## 5. napi-rs per-call cost (measured) - which rust-anything ports can win

rust-anything bridges TS units via napi-rs or wasm, with a batch mode for hot loops (`~/.claude/skills/rust-anything/SKILL.md:18, 147-169`).

Bench: napi 3.x / napi-derive 3.7.1, release+LTO cdylib, Windows x64; best of 3 runs; JS baseline is the same function in JS (JIT-inlined, so it is a floor). `scratchpad/napibench/bench.mjs`.

| call | Node 24.20 napi | Node JS | Bun 1.4.5 napi | Bun JS |
|---|---|---|---|---|
| `noop()` | 25 ns | 3.6 ns | 51 ns | 3.2 ns |
| `add(i32,i32)` | 131 ns | 6.7 ns | 134 ns | 0.8 ns |
| `strLen(16 B string)` | 152 ns | 5.7 ns | 176 ns | 7.2 ns |
| `strLen(4 KB string)` | 1,227 ns | 11.8 ns | 290 ns | 7.0 ns |
| `echoStr(4 KB)` in+out | 1,917 ns | 5.7 ns | 1,026 ns | 4.2 ns |
| `bufSum(4 KB Buffer)` | 373 ns | 1,760 ns | 404 ns | 1,666 ns |
| return `{x,y,label}` object | 424 ns | 11.3 ns | 456 ns | 15.0 ns |
| `sumArray(100 numbers)` Vec<f64> | 3,482 ns | 47 ns | 1,449 ns | 105 ns |

Read-outs:
- Fixed boundary cost ~25-130 ns per call; **strings cost ~0.3 ns/byte each way** on Node (UTF-16 -> UTF-8 copy), objects ~400 ns, JS arrays ~35 ns/element. Buffers are zero-copy and are where Rust wins (4.7x on a trivial sum).
- Rule for picking units: a port wins only if the Rust work saved per call >> (boundary + marshalling). Good: CPU-heavy, Buffer-in/Buffer-out, coarse calls (diff of whole files, NDJSON/stream-json parsing of a whole chunk, search/fuzzy match over a corpus held in Rust, hashing, zip, protocol framing on Buffers). Bad: anything called per event/per message with small strings or objects (Effect Schema decode of a small message, per-line terminal output transforms, per-event projection updates) - napi marshalling alone is 10-100x the JS cost.
- Synchronous napi calls block the event loop; long work must use napi `AsyncTask` (libuv threadpool). **Measured** `AsyncTask` round trip for a trivial add (`scratchpad/napibench/async.mjs`): Node 24.20 10.7-11.3 us per sequential `await`, 2.0 us/call amortised with 10k concurrent; Bun 15.6 us / 2.3 us. JS `await Promise.resolve()` is 0.04 us. So an async port needs >~10 us of real work per call to break even.
- Memory: a Rust port only reduces RSS if it keeps data out of the JS heap (e.g. a large index held in Rust). Converting results back to JS objects re-creates the heap cost.

## 6. Ranked recommendations (cheapest first)

1. **Measure first**: real server RSS/heap under (a) Electron-as-node, (b) stock Node 26.13.1, (c) SEA, after the same replay, using the existing `T3CODE_STARTUP_PROFILE_DIR` hook (`apps/server/src/binMain.ts:46-48`) for startup. Without this, the Tauri move may regress server memory (section 2).
2. **Heap flags via the launcher argv** (Tauri sidecar argv or SEA `execArgv`): `--max-semi-space-size` small (1-4) and/or `--optimize-for-size`; ~20% RSS on a toy. Gate on replay latency.
3. **Compile cache under Tauri is NOT free.** The prepared shipped cache only works inside Electron's asar layout: `enablePreparedServerCache` returns false unless the entry matches `(app|server).asar` (`scripts/lib/server-compile-cache.ts:71`); `seedPreparedCache` rejects entries not shaped `(app|server).asar/apps/server/dist/*.mjs` (`:48`); `runtimeIdentity()` includes `process.versions.electron` (`:12`); and the caller `apps/desktop/src/compileCache.ts` runs only in Electron. Without Electron the server falls back to `enableCliCompileCache` (`binMain.ts:40`), a per-user tmp cache that is cold on first launch. SEA mode gets neither cache (`vite.config.ts:130-132`, `cliCompileCache.ts:10-11`). Keeping a warm first start under Tauri needs a fork patch (a non-asar variant of the asar regex/generator, regenerated under the target Node binary) or `NODE_COMPILE_CACHE_READONLY`-style shipped cache via env set by the Tauri sidecar (docs: read-only cache, Node v26.8.0+, https://nodejs.org/api/module.html). Startup effect: unmeasured.
4. **rust-anything ports** only for coarse, Buffer-shaped, CPU-heavy units (section 5).
5. **Bun**: experiment only; blocked by static `node:sea` imports without upstream patches.
6. **Pointer-compressed Node** for Win/mac: highest win if Electron goes away, but requires building Node yourself (no official or unofficial Win/mac build found).

## Unverified / GUESS list
- Measurement caveat: all flag and Bun numbers are from Node 24.20.0 (repo pins 26.13.1; Electron 44 embeds 24.22.1) and a toy server sampled at 1.5 s. Early RSS is dominated by young-gen reservation, so the ~20% semi-space win may shrink at steady state.
- Server heap growth magnitude on the real server when leaving Electron's compressed V8 (toy: 2x heapUsed).
- Throughput cost of semi-space cap on the real server.
- Bun extra-fd spawning and full server boot (not attempted; needs pnpm install of the clone, which this task did not authorise).
- Compressed-Node ABI with node-pty/keyring (Node-API, expected OK).
