# PLAN: private T3 Code fork that is faster and uses less memory

Date: 2026-11-22. Upstream: `pingdotgg/t3code` @ `69720261` (2026-11-22). Installed app measured: T3 Code (Nightly) 0.1.12-nightly.20261121.5064 on Windows 11, Ryzen 9 7950X, 31.1 GB RAM [LM].

## Source keys

Every number carries a key. GUESS means not measured.

| Key | Source |
|---|---|
| [LM] | `research/live-memory-baseline.md` (raw `scratchpad/samples2.txt`) |
| [SH] | `research/server-hotpaths.md` (raw `scratchpad/prof/`) |
| [SR] | `research/server-runtime.md` (toy benches `scratchpad/bcscripts/`, `scratchpad/napibench/`) |
| [NP] | `research/native-and-packaging.md` |
| [DC] | `research/desktop-contract.md` |
| [WC] | `research/web-chromium-deps.md` |
| [TF] | `research/tauri-fit.md` |
| [DN] | `research/dotnet-fit.md` (bench `scratchpad/bench-dotnet-fit/`) |
| [V] | Verifier re-check. Where [V] corrects a report, the [V] value is used. |
| [C] | Checked in the upstream clone during this synthesis |
| [B] | Task brief (upstream churn figures) |

## Decisions at a glance

1. Keep Electron as the shipping shell for now. Tauri 2 is the only challenger. It gets a Windows prototype with a numeric pass bar (Phase 4). The .NET host is dropped.
2. No server unit has earned a Rust port yet. Two batch jobs have the right shape. Port one only after a bench on real data says so.
3. The fork adds new files only, plus a short tracked list of upstream patches. Upstream workflows are disabled, not deleted or edited.

---

## 1. Measured baselines

### 1.1 Live Electron app (Windows, about 3h52m uptime, 3 samples 12 s apart)

| Item | Working set | Private | Source |
|---|---|---|---|
| App only, 11 processes | ~1.63 GB | ~1.55-1.64 GB | [LM] |
| Chromium bucket (main, GPU, 2 renderers, network, audio) | 1125-1136 MB | 1019-1108 MB | [LM][V] |
| Main-window renderer (largest app process) | 455.8-460.3 MB | 458.0-462.8 MB | [V] |
| GPU process | ~170 MB | 333-419 MB (swings) | [LM][V] |
| Electron main process | 190.7 MB | 161.7 MB | [LM] |
| Node server (Electron-as-node, `server.asar`) | 325.3-332.7 MB | 437.1-445.7 MB | [V] |
| 3 snapshot workers (each a full Electron exe as Node) | 162.4-163.1 MB | 83.1-84.1 MB | [V] |
| `t3-resource-monitor` (Rust) | 9.7 MB | 3.1 MB | [LM] |
| Agent subtree (claude.exe, MCP servers, shells; not app) | 2.7-2.8 GB | 3.6-3.7 GB | [LM] |

CPU:
- Renderer: 436.7 CPU-s over 13,915 s, so 3.1% of one core [V].
- Node server: 433.9 CPU-s, 3.1% of one core [V].
- GPU about 1.0%, Electron main about 0.6% [LM].
- During 24 s of agent streaming: renderer about 12.5% of a core, server about 6% [LM].

Reading:
- The renderer and the server are the two hot spots [LM].
- The agent subtree uses more memory than the app. No shell or port touches it [LM].
- Working-set sums double-count shared Chromium pages. Private bytes are the better sum [LM].

### 1.2 Isolated built server (stock Node 24.20.0, idle, about 20 s after start)

| Item | Value | Source |
|---|---|---|
| RSS | 312.7 MiB | [V] |
| heapUsed | 152.1 MiB | [V] |
| CPU to that point | 2.656 s user + 1.875 s sys | [V] |
| Listening after migrations | ~1.5 s | [SH] |
| Startup self time | ~2.6 s | [SH][V] |
| Effect Schema modules in startup | ~195 ms (~7.6%) | [V] |
| `internal/effect.js` in startup | 197 ms | [V] |

The report's Windows figures (451 MB WS, 505 MB private) are dropped. No saved sample backs them [V]. The report's "22.1% Schema" startup share is the whole shared chunk, not Schema [V].

### 1.3 Server CPU profile (test-replay proxy)

Workload: Claude, Codex and ACP replay fixtures plus `ws.test.ts`. 116 tests, 114 pass. Node 24.20. 230.9 s non-idle sampled [SH][V].

| Bucket | Share | Metric | Source |
|---|---|---|---|
| `effect` package | 55.4% | self | [V] |
| Effect Schema decode/encode | 28.6% (66.1 s) | all Schema frames | [V] |
| `nodeSqliteClient.ts` (native `node:sqlite`) | 13.3% | innermost server frame | [V] |
| `ProjectionStore.ts` | 6.9% (7.06% inclusive) | innermost server frame | [V] |
| Git/process spawn | 6.8% | self | [V] |
| `apps/server` own frames | 4.5% | self | [V] |
| `Orchestrator.ts` | 1.21% (2.79 s) | inclusive | [V] |
| Adapters, EventSink, LiveStreamBudget | each < 0.1% | inclusive | [V] |
| Projection visibility recompute | 0.23% | inclusive | [V] |

Caveats:
- 63.7 s of the 66.1 s Schema time has no traceable caller. The claim that row decoders drive it is not confirmed [V].
- The fixtures are small. The showcase transcript is 6.3 KB [SH].
- WireProjection (3 ms) and assistantStreaming (1 ms) were barely exercised [V].
- The usage scan and session import never ran [V].
- 176 s of samples carry no server frame [V].

### 1.4 Runtime micro-benches (toy Effect 4.1.5 HTTP server, Windows)

| Item | Value | Source |
|---|---|---|
| Electron 44.10.1 run-as-node | Node 24.22.1, pointer compression on, heap limit 4192 MB | [V] |
| heapUsed, Electron-as-node vs stock Node 24.20.0 | 18.0 vs 36.3 MB (~50% less) | [V] |
| RSS, same pair | 106.8-109.6 vs 114.6-114.8 MB (~5% less) | [V] |
| `--max-semi-space-size=1` | RSS 108.1-108.4 → 85.5-85.9 MB | [SR] |
| `--optimize-for-size` | RSS 83.5-84.0 MB | [SR] |
| `--max-old-space-size=256` | RSS 112.5-112.9 MB (no win) | [SR] |
| `--jitless` | crashes: undici needs WebAssembly | [SR] |
| Bun 1.4.5 | RSS 73.9-75.2 vs Node 108.4-108.5 MB | [SR] |

napi-rs call cost (Node 24.20, 2 runs) [V]:
- noop 22.8-26.3 ns.
- add 105-113 ns.
- 16 B string 142-147 ns.
- 4 KB string in 1156-1197 ns. In and out 1525-1531 ns.
- Object return 412-422 ns.
- `Vec<f64>` of 100: 3533-3563 ns.
- 4 KB Buffer sum 349-360 ns vs JS 1745-1750 ns.
- Pure-JS equivalents take 3-50 ns, so every case except the Buffer sum is 5-300x slower through napi [V].
- `AsyncTask` round trip 10.7-11.3 µs sequential, 2.0 µs amortised [SR].

### 1.5 Shell host micro-bench (Windows, same WebView2, 216 B page, 1 logged sample per host)

| Host | Host private | Tree private | Tree processes | Source |
|---|---|---|---|---|
| wry (Rust, Tauri's layer) | 4.1 MB | 150.4 MB | 8 | [DN][V] |
| Photino.NET NativeAOT | 6.7 MB | 154.1 MB | 7 | [DN][V] |
| Photino.NET JIT | 9.8 MB | 160.6 MB | 7 | [DN][V] |
| Bare .NET AOT console | 3.7 MB | n/a | n/a | [DN] |
| Avalonia NativeWebView AOT | unmeasured (exited, then quarantined by Defender) | unmeasured | n/a | [V] |

- wry was lowest on host and tree. The AOT gap is a few MB and roughly at noise level. It is not shown to be noise [V].
- Avalonia ships about 37.0 MB of binaries. wryhost is 0.78 MB [V].
- Startup was not validly measured for any host [DN].

### 1.6 Published benchmarks (not local, empty apps)

- Elanis, median of per-run med over 10 runs, Tauri ^2.12.4 vs Electron ^45.1.0 [V]:
  - Windows: Electron 278.8 MB, Tauri 312.4 MB.
  - macOS: Electron 371.3 MB, Tauri 96.0 MB. Tauri likely undercounts WKWebView XPC processes [TF] (GUESS).
  - Linux: Electron 596.5 MB, Tauri 94.3 MB. Tauri per-run max is about 405 MB [V].
- Tauri's own Linux mprof hello world swings 248-412 MB over its last 30 runs, median about 279 MB [V]. Its Electron series stopped in 2023 at Electron 25.1.1 [V].

### 1.7 Not measured yet

- T3's real UI under Tauri or WebView2.
- The real server under stock Node 26.13.1 (the repo pin [SR]).
- Startup of any shell.
- Usage-scan and session-import cost.
- Anything on macOS or Linux.

---

## 2. Shell decision

### 2.1 Scores

| Criterion | Keep Electron | Tauri 2 | .NET host (Avalonia NativeWebView, AOT) |
|---|---|---|---|
| Memory (Windows) | Known baseline: 1.55-1.64 GB app private [LM]. Server keeps pointer compression [SR]. | Unproven. Empty-app bench is 33.6 MB worse on Windows [V]. The projected 150-250 MB saving is unverified [V]. Server JS heap may double on stock Node (toy) [V]. | Same WebView2 as Tauri. Photino AOT host +2.6 MB over wry [V]. Avalonia unmeasured, likely higher (GUESS). |
| Startup | Prepared server compile cache works today [SR]. | Unmeasured. Server loses the prepared cache. A persistent cache warms after the first launch [V]. | Unmeasured [DN]. |
| Cross-platform reach | One Chromium on 3 OSes. | 3 engines: WebView2, WKWebView, WebKitGTK [TF]. macOS < 26.2 crashes on unguarded `window.navigation` under a bridge [WC]. | Avalonia covers 3 OSes. MAUI has no Linux [V]. Photino is stale [DN]. |
| Desktop-contract coverage | 152 methods, 100% [DC][V]. | Preview (52 methods) has no drop-in. 7 groups need custom per-OS native Rust (2.3). The rest are plugins or glue [DC]. | Same webview gaps. Stable multi-webview control is its one plus [DN]. |
| Upstream-merge cost | About zero. Desktop commits merge as-is. | Every desktop commit becomes a manual re-port: 557 per 90 days [B]. `ipc.ts` 76 per 90 days [DC]. | As Tauri, plus a third toolchain [DN]. |
| Winner | 4 of 5 (memory unproven either way) | Beats .NET on every row except multi-webview | Dropped |

### 2.2 Pick: keep Electron now; Tauri 2 is a gated Windows prototype

Why:
- No measurement shows Tauri saving memory on Windows. The only one shows it costing more [V].
- About 84 MB of the projected saving is the 3 snapshot workers [LM]. Starting them lazily inside Electron could recover that without a shell swap (GUESS, upstream TS change).
- Under Tauri the server leaves Electron's pointer-compressed V8. On the toy server that doubles JS heap [V]. The real server's heap is 152.1 MiB on stock Node [V], so the swing could be tens of MB (GUESS).
- The embedded preview breaks on every Tauri target [WC].
- Merge cost is permanent [B][DC].

Why Tauri over .NET:
- .NET can at best tie on memory. It measured a few MB above wry [V].
- It adds a third toolchain (Node + Rust + .NET) [DN].
- Avalonia's stable multi-webview does not save the preview, because CDP is missing on macOS/Linux for both [DN].

Tauri pass bar (Phase 4). All three must hold:
1. Tree private bytes are at least 150 MB below Electron. Count shell, WebView2, server and helpers; exclude agents. Measure with the preview closed in both shells. Same machine, same copied user data, same workload, 3 runs x 3 samples. 150 MB is about 9% of the 1.63 GB app [LM]. The bar itself is a GUESS; see Q1.
2. Launch to first interactive window is at most Electron + 10% (GUESS bar).
3. Smoke flow passes: open project, run a thread, stream output, settings, server-stream preview. With the preview open, count the server's headless Chromium as app, not agent.

Fail any: stay on Electron, archive `apps/desktop-tauri/`, write the ADR.

### 2.3 Bridge surface by difficulty (for Tauri)

Surface: 143 methods on `window.desktopBridge` (112 invoke, 20 push, 7 sendSync, 4 local), 1 PiP method, 8 Clerk methods: 152 in total [V]. Contract: `packages/contracts/src/ipc.ts:1107-1250` (84 members) and `:1328-1419` (preview, 47 members) [V]. 101 apps/web files reference the bridge, 26 of them tests [V]. Desktop is detected by bridge presence alone (`apps/web/src/env.ts:2`) [V].

Easy (official plugin or core API):
- Dialogs, pickers, theme (5).
- Context menu (1). Application menu (`onMenuAction`).
- `openExternal`, clipboard, provider auth callbacks (2): opener and deep-link plugins.
- Client settings (2). Zoom factor (1). `probeRemoteEditors`.
- Single instance, window state, notifications (plugin has desktop click since 2.6.0) [TF].
- Deep links: static registration only on macOS [TF].
- Apple Speech (3): keep the Swift sidecar [DC].

Medium (core API plus glue or a custom command):
- 9 sync IPC sites (7 bridge methods plus 2 preload-time calls) [V]:
  - Immutable values (branding, locale, languages, telemetry flag, bootstraps, primary-paste): inject a JSON snapshot via `initialization_script`.
  - Mutable values (`getWindowFullscreenState`, read again by `AppSidebarLayout.tsx:103,114`; `getLocalEnvironmentEnabled`): a cache kept current by push events. A sync XHR to a custom-scheme endpoint is another option [V].
- `getPathForFile`: feed Tauri drag-drop event paths. `drag_drop_enabled` defaults to true and must be false for HTML5 drag and drop on Windows [V]. Choose one; folder-drop-to-open-project depends on it [WC].
- Notification badge (2). Window reveal, fullscreen, quit-hold (6): no `before-input-event` in Tauri [DC].
- Local environment (5). Connection catalog (2): `keyring` crate for new storage [DC][TF].
- Updates and CLI command (10): `tauri-plugin-updater`, new signed manifest [DC][TF].
- Web links and app activation (5). File drag-out (1, community plugin, GUESS).
- Custom URI scheme that serves the UI and proxies to the server. The origin changes, so localStorage and IndexedDB move [DC].
- PiP and extra windows. Power events (no plugin found) [TF].
- Windows `titleBarOverlay`: draw caption buttons in HTML [DC]. Snap Layouts loss is a GUESS [TF].

Node-only (easy in a Node sidecar, hard as a Rust rewrite), about 8k LOC [DC]:
- SSH (10), server exposure and Tailscale (4), WSL (4), LoopbackTunnel, browser cookie import (read side).

Hard (custom per-OS native Rust), 7 groups:
1. SnapShot capture (13 methods): ScreenCaptureKit / Windows.Graphics.Capture. Linux helpers are already Rust [DC][NP].
2. macOS TCC permissions [DC].
3. Trackpad scroll begin/end (2, NSEvent) [DC].
4. Clerk bridge (8): community plugin only, or Clerk web plus system-browser OAuth [TF].
5. Native passkeys (`electron-webauthn`, macOS) [DC].
6. Decrypting existing `safeStorage` blobs (Chromium os_crypt) [DC].
7. Wayland global shortcuts: the plugin is X11-only [TF].

No drop-in (needs redesign):
- Preview, 52 methods [DC]:
  - DOM `<webview>`: Tauri child webviews need the `unstable` feature and are native overlays. No web UI can sit on top [V][TF].
  - CDP on Windows: WebView2 `CallDevToolsProtocolMethodAsync`, as a custom plugin. Per-session (flattened `sessionId`) support is unverified [V].
  - CDP on macOS/Linux: none. WebKit has its own inspector protocol and WebDriver. Options: rewrite agent automation against those, or bundle CEF (`tauri-runtime-cef` 3.0.0-alpha.7 on crates.io, open Linux bugs #16189, #16251) [V].
- `setDisplayMediaRequestHandler` (preview recording) [DC].
- `restartAudioService` [DC].
- Chromium command-line switches: WebView2 browser args are Windows-only [DC].
- `webRequest` interception of external URLs on macOS/Linux [TF].

Server launch under Tauri. Today it uses `process.execPath` + `ELECTRON_RUN_AS_NODE=1`, bootstrap on fd 3 and fds 4-7 for telemetry and browser [V]. Packaged Windows keeps the server in `server.asar`, which plain Node cannot read [V]. Four routes:
1. Stdin bootstrap through the plain shell plugin. The WSL backend uses it today (`DesktopBackendConfiguration.ts:705`). It loses fds 4-7 (desktop telemetry and the browser relay) [V].
2. Unix: build the sidecar command, convert it to `std::process::Command`, add fds 3-7 with `command-fds` [V].
3. Windows: raw `CreateProcessW` filling `lpReserved2` in libuv's CRT-fd format. Unverified [V].
4. A small Node launcher that receives named-pipe paths. No server change, but one more Node process [V].

Prototype pick: route 1.

Preview under Tauri: use the existing server-stream preview (`ServerBrowserSurface`) on every OS [V].
- The shim must omit `preview`. `startElectronBrowserHost` already returns early without it (`ElectronBrowserHost.tsx:115-116`) [C].
- `rendersServerTabNatively` gates on `isElectron` alone (`apps/web/src/browser/previewRuntime.ts:78`) [C]. It needs fork patch P1 (section 4.3).
- The server then runs its own headless Chromium through Playwright. It downloads `chrome-headless-shell` from Chrome for Testing on first use (`apps/server/src/preview/PreviewBrowser.ts:24-113`, `ServerBrowserContexts.ts:187-188`) [C]. That is extra memory whenever the preview is open (size GUESS).

---

## 3. Server

### 3.1 Port candidates: none earns a port yet

Measured steady-state CPU sits in the Effect runtime (55.4% self), Effect Schema (28.6%) and native sqlite (13.3%) [V]. rust-anything cannot port library internals or code that is already native. The units with the right bridge shape (bytes in, small result out, low churn) are user-triggered batch jobs. Their cost was never measured [V].

| Rank | Unit | Shape | Churn (90 d) | Cost | Source |
|---|---|---|---|---|---|
| 1 | Usage transcript scan: `usage/usageTranscriptReader.ts:334` plus `claudeUsage`/`codexUsage` line parsers | 256 KB chunks, byte-marker gate, `JSON.parse` per usage line. Lines over 8 MB go to stream-json | reader 16, claudeUsage 9, codexUsage 14 | Unmeasured | [SH][V] |
| 2 | Agent-session import selector: `project/AgentSessionJson.ts:49` | Token-level stream-json in JS. Up to 4 GiB per transcript, 100 per import. The SchemaAST selector must be precomputed | 5 commits, lifetime | Unmeasured | [V] |
| 3 | Antigravity `structuredPatch` (`AntigravityEditLocation.ts:115`) | Pure diff, niche provider | 1 | Low (GUESS) | [SH] |

Excluded:
- Projection reducer: 0.2% CPU, and it moves whole object graphs [V].
- Effect Schema: library internals [SH].
- sqlite: already native [SH].
- Git parsers: the cost is spawn, not parsing [SH].
- ws fan-out and live stream: under 0.1%, barely exercised [V].
- base64 and provider `JSON.parse`: already native [SH].

Bridge rule (from 1.4): marshalling small strings or objects costs 5-300x the JS work [V]. Async calls break even only above about 10 µs of work [SR]. Port only coarse, Buffer-shaped calls.

Measurements that would change this:
- M1. Bench the usage scan on a copy of the real `~/.claude/projects` and Codex sessions. Record wall time, CPU, peak RSS, and event-loop delay p99 (`perf_hooks.monitorEventLoopDelay`) during a first full scan. Port if CPU exceeds 5 s or p99 delay exceeds 100 ms (GUESS bars), and `rust-anything bench` shows at least 3x end-to-end.
- M2. The same bench for importing the largest real agent sessions.
- M3. A production-like profile: built server, long real-session replay, Node 26.13.1 and Electron-as-node. Any pure unit at 5% or more inclusive CPU with a bytes shape becomes a candidate.
- M4. Attribute the 63.7 s of untraced Schema time with Effect tracing spans [V]. If it is trusted-row re-validation, the fix is TypeScript and goes upstream.

### 3.2 Zero-code runtime wins

| # | Change | Evidence | Cost | Verdict |
|---|---|---|---|---|
| R1 | Keep the server on Electron-as-node | Toy heap 18.0 vs 36.3 MB [V] | none | Keep. Do not lose it in a shell swap. |
| R2 | `--max-semi-space-size` (1-8) or `--optimize-for-size` in the launcher argv | Toy RSS -20% [SR]. Steady-state effect unknown [SR] | Electron: one-line patch in `DesktopBackendConfiguration.ts` (churn 43 [C]). Tauri: sidecar argv, no patch | Try in Phase 2. Gate on replay latency. |
| R3 | Never put flags in `NODE_OPTIONS` | It leaks to provider subprocesses. Upstream uses `--require` for that reason [SR] | none | Rule |
| R4 | Compile cache | Electron ships a prepared cache [SR]. Outside Electron a persistent cache warms after the first launch; it is off under AppImage [V] | Tauri: optional read-only shipped cache (`NODE_COMPILE_CACHE` + `NODE_COMPILE_CACHE_READONLY`, Node ≥ 26.8) [SR]. These are env vars, so provider children inherit them too (R3); harm is a GUESS | Measure first-launch startup in Phase 4 |
| R5 | Node SEA | No compile cache under SEA [V]. Native addons resolve from `node_modules` beside it [NP]. No macOS x64 [NP]. Stock Node loses pointer compression [V] | none (upstream builds it) | Not a win. Packaging convenience only. |
| R6 | `--max-old-space-size`, `--v8-pool-size=1`, `--jitless` | No RSS win, or a crash [SR] | n/a | Skip |
| R7 | Bun | Toy RSS 73.9-75.2 vs 108.4-108.5 MB [SR]. Static `node:sea` imports block it (`bin.ts:3`, `cliCompileCache.ts:6`) [SR] | Upstream-file patches | Experiment only |

TypeScript-side hypotheses to measure, then upstream (not fork patches):
- Send text deltas instead of the full accumulated text every 50 ms. O(n²) bytes per long message, unmeasured [SH][V].
- Start the 3 snapshot workers lazily (84 MB private idle [LM]). Whether they can be lazy is a GUESS.
- Skip Schema re-validation of trusted rows, if M4 confirms the callers [V].

---

## 4. Upstream-sync design

### 4.1 Repository

A GitHub fork of a public repo cannot be private. Create a private repo, keep Actions off for the first push, then add `upstream`:

```sh
gh repo create <owner>/t3code-private --private
gh api -X PUT repos/<owner>/t3code-private/actions/permissions -F enabled=false   # first push triggers nothing
git clone https://github.com/pingdotgg/t3code.git t3code-private
cd t3code-private
git remote rename origin upstream
git remote set-url --push upstream no_push        # blocks accidental pushes upstream
git remote add origin https://github.com/<owner>/t3code-private.git
git push -u origin main
gh api -X PUT repos/<owner>/t3code-private/actions/permissions -F enabled=true
gh workflow list --all --json path --jq '.[].path | select(test("/fork-") | not)' \
  | xargs -n1 basename | xargs -n1 gh workflow disable
```

Whether workflows register while Actions is off is not checked (GUESS). If they do not, the window between the two `actions/permissions` calls is the exposure. `release.yml` runs on cron at minutes 8 and 38 [NP], so run the last two commands back to back.

### 4.2 Layout (new files only)

```
rust/                       rust-anything crates, one per unit (rust/<unit>-rs/), each with its own Cargo.lock
rust/.gitignore             target/   (upstream ignores only native/**/target/ [NP])
rust/PORT_MAP.md            written by `rust-anything map --write`
apps/desktop-tauri/         only if Phase 4 runs; NO package.json
  src-tauri/                standalone Cargo crate; frontendDist -> ../../web/dist
  shim/desktopBridge.ts     window.desktopBridge over invoke/listen; type-imports packages/contracts by relative path
  shim/tsconfig.json        type gate only (noEmit)
fork/.gitignore             out/
fork/scripts/sync.sh        the sync loop below
fork/scripts/bridge-contract.mjs
fork/contract/desktop-bridge.json   committed contract snapshot
fork/bench/                 measurement scripts and results
fork/PATCHES.md             the tracked list of upstream-file patches
.github/workflows/fork-ci.yml, fork-sync.yml, fork-release.yml
```

Rules:
- No `package.json` under `apps/desktop-tauri/`. `pnpm-workspace.yaml` globs `apps/*` [C]. A package there adds an importer to `pnpm-lock.yaml`, so most merges conflict. Install the CLI with `cargo install tauri-cli`.
- No Cargo workspace at the repo root or in `rust/`. Upstream builds `native/*` crates standalone with `--manifest-path` [NP]. A workspace root above them, or above rust-anything's standalone crates, breaks those builds (GUESS; check with one `cargo build`). Fork CI loops over `rust/*/Cargo.toml`.
- Shim type gate: `corepack pnpm exec tsc -p apps/desktop-tauri/shim/tsconfig.json`. That the root resolves `tsc` is a GUESS; the clone ships typescript 6.0.3 [V].

### 4.3 Upstream-file patches (tracked in `fork/PATCHES.md`)

| ID | File | Change | When | Churn |
|---|---|---|---|---|
| P1 | `apps/web/src/browser/previewRuntime.ts:78` | `isElectron` → `isElectron && window.desktopBridge?.preview !== undefined` | Only if Tauri ships | 5 per 90 d [C] |
| P2 | `apps/desktop/src/backend/DesktopBackendConfiguration.ts` args | add the semi-space flag | Only if the Phase 2 gate passes | 43 per 90 d [C] |
| P3 | Original TS files named by each crate | `rust-anything enable` blocks | Build time only (ADR-6) | per unit |

`enable` rewrites upstream source files in place, and `disable` removes the block byte for byte (rust-anything help). Recommendation: `main` never carries enabled blocks. Release builds run `enable` for every unit that passes `gate`, just before building the server:

```sh
# fork-release.yml, before the server build
for c in rust/*-rs; do rust-anything gate "$c" && rust-anything enable "$c"; done
```

Then the loop's `disable` step is a no-op and merges never touch enable blocks. Cost: the release build must ship each unit's `.node` beside the server. Upstream already ships and signs third-party `.node` and `.dll` files [NP]. CI runners need the `rust-anything` CLI; how to install it there is not checked (GUESS).

### 4.4 The sync loop (`fork/scripts/sync.sh`)

The script never runs the test gates and never aborts on a contract change. It reports, pushes and opens a PR. `fork-ci.yml` runs the gates on that PR.

```sh
#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob
units=(rust/*-rs)
mkdir -p fork/out && : > fork/out/passing.txt && : > fork/out/failing.txt

git fetch upstream
git switch main && git pull --ff-only origin main
BASE=$(git merge-base HEAD upstream/main)
git switch -c "sync/$(date +%F)"

# 1. Kill switch: every unit back to TypeScript (no-op when enable runs only at build time)
for c in "${units[@]}"; do rust-anything disable "$c"; done
git diff --quiet || git commit -am "fork: disable rust units for merge"

# 2. Merge; the lockfile is the only conflict resolved automatically
if ! git merge --no-ff upstream/main -m "merge upstream $(git rev-parse --short upstream/main)"; then
  if git diff --name-only --diff-filter=U | grep -qx pnpm-lock.yaml; then
    git checkout --theirs pnpm-lock.yaml
    corepack pnpm install --lockfile-only
    git add pnpm-lock.yaml
  fi
  if git diff --name-only --diff-filter=U | grep -q .; then echo "manual conflicts"; exit 1; fi
  git commit --no-edit
fi
corepack pnpm install --frozen-lockfile

# 3. Reports for the PR body (never abort here)
node fork/scripts/bridge-contract.mjs --base "$BASE" --head upstream/main > fork/out/contract.txt 2>&1 || true
git diff --name-only --diff-filter=A "$BASE" upstream/main -- .github/workflows > fork/out/new-workflows.txt

# 4. Ported units: if upstream changed any original, re-record and re-gate every unit
if (( ${#units[@]} )); then
  if ! rust-anything map . --check; then
    for c in "${units[@]}"; do
      if rust-anything record "$c" && rust-anything diff "$c" && rust-anything gate "$c"; then
        echo "$c" >> fork/out/passing.txt
      else
        echo "$c" >> fork/out/failing.txt
      fi
    done
  fi
  rust-anything map . --write
  git add rust/
  git diff --cached --quiet || git commit -m "fork: re-record ports, refresh port map"
fi

# 5. Push and open the PR
git push -u origin HEAD
{ echo "## Bridge contract"; cat fork/out/contract.txt
  echo "## New upstream workflows (disable after merge)"; cat fork/out/new-workflows.txt
  echo "## Units failing gate (stay off)"; cat fork/out/failing.txt; } > fork/out/pr-body.md
gh pr create --base main --title "sync upstream $(date +%F)" --body-file fork/out/pr-body.md
```

Notes:
- A unit that fails `gate` stays off. The release build enables only units whose `gate` passes.
- New upstream workflows become active when the sync PR lands on `main`. A `fork-ci.yml` job on push to `main` re-runs the disable one-liner from 4.1 with `permissions: actions: write`. A short window before it runs is unavoidable (GUESS on its length).
- Cadence: `fork-sync.yml` runs the loop daily on cron and opens a PR. A human merges. Upstream lands about 112 commits a day [B], so a weekly merge would carry about 800 (GUESS on how hard that is to merge).

### 4.5 CI check for bridge-contract changes

`fork/scripts/bridge-contract.mjs`:
1. Run `git diff --name-only $BASE..upstream/main` over:
   - `packages/contracts/src/ipc.ts`
   - `apps/desktop/src/preload.ts`, `apps/desktop/src/preview-pip-preload.ts`, `apps/desktop/src/preview-pick-preload.ts`
   - `apps/desktop/src/ipc/channels.ts`
   - `apps/server/src/cli/config.ts` (bootstrap fds)
   - `apps/desktop/src/backend/DesktopBackendConfiguration.ts` (spawn contract)
2. Parse with the repo's own `typescript` (the verifier used typescript 6.0.3 from the clone [V]). List:
   - `DesktopBridge` and `DesktopPreviewBridge` members with their signature text;
   - each preload leaf's transport (invoke, push, sendSync, local) and channel constant;
   - `channels.ts` exports;
   - bootstrap fields.
3. Compare with `fork/contract/desktop-bridge.json`. On any difference, exit 1 and print added, removed and changed members. The PR that updates the snapshot must also update the shim.
4. Grep the merge diff for Chromium-only APIs: `window.navigation`, `getLayoutMap`, `windowControlsOverlay`, `app-region`, `<webview`, `getPathForFile`, `field-sizing`, `navigator.gpu`, `showOpenFilePicker`, `scheduler.` [WC]. Print warnings.

Where it runs:
- `sync.sh` runs it in report mode, so the PR always opens.
- `fork-ci.yml` runs it as a failing check on the PR. The PR merges only after the snapshot and shim are updated.

Type gate: the shim ends `satisfies Omit<DesktopBridge, "preview">`. A new required member then fails `tsc` in fork CI [WC].

Expected firing rate: `ipc.ts` 76, `preload.ts` 57 and `channels.ts` 42 commits per 90 days [DC]. Expect the check to fire on most daily syncs (GUESS).

### 4.6 Upstream workflows in the private fork

All 27 upstream workflows stay as files [C]. They are disabled with `gh workflow disable` (4.1): zero diff, no merge conflicts. Deleting them causes modify/delete conflicts [NP]. Editing them conflicts too. Their `blacksmith-*` runners do not exist for a fork; this includes `windows-tests.yml` [C][NP].

Re-created as fork files on GitHub-hosted runners:

| Upstream | Fork replacement | Content |
|---|---|---|
| `ci.yml` | `fork-ci.yml` | `corepack pnpm install --frozen-lockfile`; `pnpm run lint`, `typecheck`, `test`; cargo fmt/test loop over `native/*` and `rust/*`; `rust-anything gate` per unit; bridge-contract check; shim `tsc`; disable new upstream workflows on push to `main` |
| `windows-tests.yml` | job in `fork-ci.yml` on `windows-latest` | manual dispatch |
| `release.yml`, `release-desktop.yml` | `fork-release.yml` | Windows NSIS first. Enable step from 4.3. No cron, no npm, AUR, Vercel, Discord or relay. Set `T3CODE_DESKTOP_UPDATE_REPOSITORY` [NP] |

Disabled, not replaced:
- `agent-context-budget`.
- `deploy-relay`, `relay-preview`, `relay-preview-cleanup`.
- `desktop-macos-preview`, `desktop-macos-preview-publish`, `web-preview`.
- The 8 `mobile-*` workflows [C].
- `publish-aur`.
- `issue-labels`, `issue-vouch`, `pr-limits`, `pr-size`, `pr-vouch`, `stale-needs-more-info`, `thread-transfer-report`.

Release feed: a private repo's releases need a token. Use the admin-policy `feedUrl` generic feed (`DesktopUpdates.ts:1307-1313`) on a private host, or a separate release repo [V]. Signing is optional and auto-detected [NP]. Unsigned binaries may be quarantined: Defender removed the unsigned Avalonia AOT exe [DN].

---

## 5. Phased plan

Each phase ends in a check. A failed check stops that track.

| Phase | Work | Check (exit criterion) |
|---|---|---|
| 0. Fork plumbing | Private repo and remotes (4.1). Disable 27 workflows. Add `fork-ci.yml`, `sync.sh`, `.gitignore` files, contract snapshot | `sync.sh` merges `upstream/main` with zero manual conflicts and opens a PR; `fork-ci` green; `gh workflow list` shows all 27 upstream workflows disabled |
| 1. Re-runnable baselines | `fork/bench/`: (a) process-tree sampler with the regex bug fixed [V], over idle 10 min plus one streaming thread; (b) built server idle plus a long real-session replay, Electron-as-node vs stock Node 26.13.1, startup via `T3CODE_STARTUP_PROFILE_DIR` [SR]; (c) M1 and M2 benches on copied real data; (d) M3 profile and M4 attribution | `fork/bench/baseline.json` committed. 3 runs each. Spread ≤ 10% per bucket (GUESS bar) |
| 2. Runtime flags | R2 with values 1, 4, 8, via patch P2 | Real-server idle RSS drops ≥ 10% and replay p95 latency rises ≤ 5% (GUESS bars). Otherwise drop P2 |
| 3. First Rust unit (only if M1 or M2 crosses its bar) | `rust-anything go` / `bridge`, `record` (plus a corpus from real history), port, `build`, `diff`, `bench`, `gate` | `diff` N/N; `gate` passes; `bench` ≥ 3x end-to-end on real data; `RUST_ANYTHING_UNIT_<NAME>=original` kill switch tested; packaged Windows server loads the `.node` |
| 4. Tauri Windows prototype (time-box 2 weeks, GUESS) | `apps/desktop-tauri/`: window, custom scheme serving `apps/web/dist` and proxying to the server, shim for the boot-critical subset (9 sync sites, local env, settings, `openExternal`, dialogs, menus), P1, server via route 1 on the Electron-as-node binary first, then stock Node. Preview is the server stream with downloaded `chrome-headless-shell` [C] | The pass bar in 2.2, measured with the Phase 1 sampler |
| 5. Decision | ADR-5 records go or no-go | Go: Phase 6. No-go: archive `apps/desktop-tauri/` |
| 6. Tauri parity (Go only) | Bridge tiers: easy, medium, Node sidecar, hard. Tauri bundler NSIS. `tauri-plugin-updater`. Fresh user-data dir | Contract check shows 0 unimplemented non-preview members; Playwright smoke on the Tauri shell passes; one week as daily driver without a blocking bug (GUESS bar) |
| 7. macOS/Linux (only if Q2 says so) | Fork-only vitest config that adds a Playwright WebKit instance (upstream runs Chromium only, `apps/web/vite.config.ts:147` [WC]); guard `window.navigation` | WebKit lane pass rate equals the Chromium lane, minus a written known list |

Continuous: every sync PR runs the contract check, `rust-anything map --check` and every unit's `gate`.

---

## 6. ADR candidates

1. ADR-1: The fork is a private repo with a push-disabled `upstream` remote, not a GitHub fork.
2. ADR-2: Upstream TypeScript is the source of truth. The fork adds files and carries only the patches in `fork/PATCHES.md`.
3. ADR-3: Rust ports live in `rust/<unit>-rs/` as standalone crates, with no Cargo workspace.
4. ADR-4: A unit is ported only after a real-data bench crosses its bar and `gate` passes.
5. ADR-5: Electron stays the shipping shell until a Tauri prototype passes the bar in 2.2.
6. ADR-6: `rust-anything enable` runs only at build time. `main` never carries enable blocks.
7. ADR-7: Any shell replacement is Tauri 2. .NET hosts are out.
8. ADR-8: Under Tauri, the preview uses the server-side Chromium stream on every OS.
9. ADR-9: The server runtime under Tauri is chosen by measurement (Electron-as-node vs stock Node vs SEA).
10. ADR-10: Node flags go in launcher argv, never in `NODE_OPTIONS`.
11. ADR-11: Upstream workflows are disabled in settings. Fork CI lives in `fork-*.yml`.
12. ADR-12: A bridge-contract snapshot plus a `satisfies` type gate guard every sync.
13. ADR-13: No `package.json` in fork-added directories under `apps/*`.
14. ADR-14: Windows first. Other OSes only after the WebKit lane passes.
15. ADR-15: Measured TypeScript perf fixes go upstream rather than staying as fork patches.

## 7. Open questions (each with a recommendation)

1. Q1. Is Tauri required, or only if it saves memory? Rec: only if it clears the 150 MB tree-private bar on Windows.
2. Q2. Which OSes must the fork ship? Rec: Windows only.
3. Q3. Must the Tauri shell keep the native embedded preview and agent browser? Rec: no. Use the server-stream preview.
4. Q4. Which server runtime should the Tauri prototype use? Rec: the Electron binary as Node first, to isolate the shell's effect. Then measure stock Node 26.13.1.
5. Q5. How many upstream-file patches are acceptable? Rec: P1 and P2 only, each tracked.
6. Q6. Should `enable` run on `main` or only at build time? Rec: build time only.
7. Q7. Is auto-update needed? Rec: manual installs first, then a generic feed via policy `feedUrl`.
8. Q8. Are Clerk sign-in, T3 Connect and passkeys needed? Rec: leave them off in the fork. They need Clerk and Cloudflare secrets the fork lacks [NP].
9. Q9. Migrate existing user data? Rec: no. Give the fork its own user-data dir.
10. Q10. Send measured TypeScript fixes upstream? Rec: yes. It removes merge cost.
11. Q11. Sync cadence? Rec: a daily automated PR, merged by a human.
12. Q12. Pursue lazy snapshot workers (84 MB private [LM])? Rec: measure in Phase 1, then propose upstream.

## 8. Risks

1. The CPU profile is a test-replay proxy on Node 24 with small fixtures. Production may differ [SH][V].
2. Tauri may save nothing on Windows, or cost memory [V].
3. Leaving Electron drops V8 pointer compression for the server. The toy server's JS heap doubles [V]. No Windows or macOS pointer-compressed Node build exists [V].
4. The preview has no drop-in under Tauri. P1 is a permanent apps/web patch. The server-stream preview adds a headless Chromium [C][V].
5. A Tauri shell makes every desktop commit a manual port, permanently: 557 per 90 days [B].
6. Ported units called per message lose to JS: marshalling costs 5-300x the work [V].
7. `enable` edits upstream files. Enabled blocks left on `main` conflict on merges (rust-anything help).
8. Any fork `package.json` under `apps/*` makes `pnpm-lock.yaml` conflict on most merges [C].
9. Upstream workflows on `blacksmith-*` runners never start in the fork. Deleting them causes merge conflicts [NP]. New upstream workflows run briefly before the disable job catches them (GUESS).
10. Private releases break unauthenticated electron-updater [V].
11. A shell switch moves localStorage and IndexedDB to a new origin, and orphans `safeStorage` blobs, Clerk tokens and the updater feed [DC].
12. Windows fd passing from a Rust parent is unverified [V].
13. WebKit regressions arrive silently. Upstream tests Chromium only [WC].
14. Version skew: Electron 44 embeds Node 24.22.1 and the repo pins 26.13.1 [V]. Ports must stay on Node-API.
15. Patch P2's file changes often (43 commits per 90 days) [C]. Expect conflicts on it.
16. Unsigned fork binaries may be quarantined by Defender [DN].
17. Sync lag compounds: about 112 upstream commits a day [B].
18. The `rust-anything` CLI must run on CI runners. Its install path there is unchecked (GUESS).
