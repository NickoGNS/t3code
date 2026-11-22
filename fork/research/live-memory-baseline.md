# Live memory baseline: installed T3 Code desktop (Windows 11)

Measured read-only on 2026-11-22 20:28 local (+02:00). No process was stopped, signalled or opened. Scripts: `scratchpad/tree.ps1`, `scratchpad/sample2.ps1`; raw output: `scratchpad/tree.txt`, `scratchpad/samples2.txt`.

## Machine and app

- CPU: AMD Ryzen 9 7950X, 32 logical. RAM 31.1 GB, 3.9 GB free at sample time (`Win32_OperatingSystem`).
- App: `T3 Code (Nightly)`, FileVersion `0.1.12-nightly.20261121.5064` (exe VersionInfo; same string as HKCU Uninstall `DisplayVersion`).
- Install path: `C:\Users\nicko\AppData\Local\Programs\t3code\` (exe `T3 Code (Nightly).exe`). User data: `C:\Users\nicko\AppData\Roaming\t3code-v2` (from `--user-data-dir`).
- `resources\`: `app.asar` 20.8 MB, `server.asar` 269.4 MB, `wsl-runtime.tar.gz` 187.5 MB, `resource-monitor\`, `elevate.exe`.
- Uptime at sample: main started 16:36:33, sampled 20:28 -> ~3h52m (~13,900 s). CPU seconds below are cumulative since start.

## Process tree (root = main PID 21236, parent 8696 = explorer/launcher)

All children of the main process run the same exe; role from command line:

| PID | Role | How identified |
|---|---|---|
| 21236 | Electron main (browser process) | no `--type`, root |
| 7228 | `--type=gpu-process` | cmdline |
| 32012 | `--type=renderer` client-id 4 (main window, started with app) | cmdline |
| 30404 | `--type=renderer` client-id 8 (started 20:23, second window/view) | cmdline |
| 17884 | `--type=utility` NetworkService | cmdline |
| 23168 | `--type=utility` AudioService | cmdline |
| 31384 | **Node server**: `--require ...compileCache.cjs ...\server.asar\apps\server\dist\bin.mjs --bootstrap-fd 3` | cmdline; spawned with `ELECTRON_RUN_AS_NODE: "1"` per `apps/desktop/src/backend/DesktopBackendConfiguration.ts:560-575` |
| 9252 | Electron-as-Node worker `snapShot\RegionSnapShotWorker.cjs` | cmdline; upstream `apps/desktop/scripts/dev-electron.mjs:28-30` |
| 30264 | Electron-as-Node worker `snapShot\SnapShotAccessibilityWorker.cjs read` | cmdline |
| 17608 | Electron-as-Node worker `snapShot\GlobalShiftShortcutWorker.cjs shift` | cmdline |
| 16336 | `t3-resource-monitor.exe` (native, child of server) | path; upstream `DesktopBackendConfiguration.ts:169-194` (`native/resource-monitor`) |

Children of the Node server (31384) also include the agent subtree: 3x `claude.exe` (agent sessions, one is this one), their MCP servers (`node.exe` context-mode, `solidcraft-cli.exe`, `rust-anything.exe`), plus bash/conhost/git/pnpm spawned by agents. That is workload, not app overhead; reported separately as bucket E.

## Samples (3 x ~12 s apart; WS = WorkingSet64, Priv = PrivateMemorySize64, MB)

Per-process, sample 1 (20:28:05):

| Bucket | PID | Role | WS | Priv | CPU s |
|---|---|---|---|---|---|
| A Chromium | 21236 | electron-main | 190.7 | 161.7 | 81.1 |
| A Chromium | 7228 | gpu-process | 174.8 | 410.9 | 140.6 |
| A Chromium | 32012 | renderer (main window) | 460.3 | 462.8 | 433.7 |
| A Chromium | 30404 | renderer (2nd) | 150.6 | 43.1 | 1.8 |
| A Chromium | 17884 | utility/network | 57.3 | 14.5 | 7.4 |
| A Chromium | 23168 | utility/audio | 102.0 | 11.0 | 3.1 |
| C Electron-node workers | 9252 | RegionSnapShotWorker | 53.1 | 22.8 | 0.1 |
| C Electron-node workers | 30264 | SnapShotAccessibilityWorker | 53.7 | 31.8 | 0.3 |
| C Electron-node workers | 17608 | GlobalShiftShortcutWorker | 56.2 | 29.3 | 19.0 |
| B Node server | 31384 | server.asar bin.mjs | 331.9 | 444.5 | 432.5 |
| D native helper | 16336 | t3-resource-monitor | 9.7 | 3.1 | 1.5 |

Bucket totals (the sampling script tagged the 3 snapshot workers `other` inside A because of a regex escaping bug; numbers below move them to C by hand, using the per-PID rows in `samples2.txt`):

| Sample | A Chromium (6 procs) WS / Priv / CPU | B Node server WS / Priv / CPU | C node workers (3) WS / Priv | D monitor WS / Priv | E agent subtree WS / Priv |
|---|---|---|---|---|---|
| 1 20:28:05 | 1135.7 / 1104.0 / 667.7 s | 331.9 / 444.5 / 432.5 s | 163.0 / 83.9 | 9.7 / 3.1 | 2707.5 / 3589.7 (n=52) |
| 2 20:28:17 | 1129.3 / 1107.7 / 671.9 s | 332.7 / 445.7 / 433.2 s | 163.1 / 84.1 | 9.7 / 3.1 | 2788.1 / 3706.6 (n=54) |
| 3 20:28:29 | 1125.1 / 1018.9 / 673.8 s | 325.3 / 437.1 / 433.9 s | 162.4 / 83.1 | 9.7 / 3.1 | 2735.6 / 3621.0 (n=50) |

App-only total (A+B+C+D) ~1.63 GB WS / ~1.55-1.64 GB private. GPU private swings 333-419 MB between samples (most of the A-Priv change).

Note: WS sums double-count shared pages (Chromium shares the exe/DLL image across processes), so the A WS total overstates unique RAM. Private bytes are the better sum. Commit (Priv) includes reserved-but-committed V8/GPU heaps that may not be resident.

### CPU

- Cumulative average over ~13,900 s uptime: main-window renderer 436 s (~3.1% of one core), Node server 434 s (~3.1%), GPU 141 s (~1.0%), main 82 s (~0.6%), GlobalShift worker 19 s.
- Over the 24 s sample window (agents streaming output): renderer +3.0 s (~12.5% of a core), main +1.7 s, GPU +1.1 s, Node server +1.4 s (~6%).
- The renderer and the Node server are the two CPU hot spots, roughly equal over the session.

### Agent subtree (E, for context; not app overhead)

Sample 2 top groups: `claude.exe` x3 1126 MB WS / 2479 MB Priv; `pnpm-native.exe` 574 MB; `node.exe` x5 (MCP servers) 309 MB; bash x15 192 MB; conhost x18 166 MB. This dwarfs the app itself and is untouched by any shell change.

## Caveats

- First sampling run (`samples.txt`) mislabelled roles via stale `$matches`; discarded. Its bucket totals agree with run 2 within ~5%.
- 30404 is a second renderer started 20:23, during this measurement session; what it hosts was not checked (not opening UI). GUESS: a secondary window or preview view.
- Point-in-time on one machine with one long session; renderer heap grows with thread history, so a fresh start would be lower.

## How a Tauri shell would change each bucket (all GUESS)

| Bucket | Today | With Tauri (WebView2) | Projection (GUESS) |
|---|---|---|---|
| Electron main 21236 (190 WS / 160 Priv) | Chromium browser process + Node main-process JS (Effect desktop code) | Rust core process (tao/wry) + a separate `msedgewebview2.exe` browser process | Rust core ~20-50 MB. The WebView2 browser process still exists (~60-120 MB). Net saving maybe 50-100 MB, not the whole 160. |
| GPU 7228 (~170 WS / 330-420 Priv) | Chromium GPU process | WebView2 GPU process (same Chromium code) | ~unchanged. Driven by compositing the same React UI. |
| Renderers 32012 + 30404 (~610 WS / ~505 Priv) | Chromium renderers running apps/web | WebView2 renderers running the same apps/web bundle | ~unchanged. Same JS, same V8, same DOM. Savings only from web-side work (virtualisation, smaller stores). This is the largest bucket. |
| Network + audio utility (~160 WS / ~25 Priv) | Chromium utility services | WebView2 has its own network/utility processes; audio only if used | ~unchanged to slightly lower. WebView2 runtime is shared with Edge only when the same user-data folder/runtime instance is used, which is not the case for an app's own data folder, so no sharing win. |
| C: 3 snapshot workers (~163 WS / ~84 Priv) | Full Electron exe run as Node (ELECTRON_RUN_AS_NODE) each | Must be rewritten: Rust threads in the core or small native helpers | Real saving: ~80 MB private, ~160 MB WS, 3 processes gone, if ported to Rust in-process. |
| B: Node server 31384 (~330 WS / ~440 Priv, ~3% core avg) | server.asar on Electron's Node (ELECTRON_RUN_AS_NODE) | Needs a standalone Node runtime (sidecar) since Tauri has no Node | ~unchanged unless units are ported to Rust. A plain `node.exe` sidecar instead of the Electron binary might save tens of MB of image (GUESS). Rust-anything ports target this bucket and its CPU. |
| D: resource monitor (10 MB) | Native Rust helper already | Could fold into the Rust core | ~10 MB saved, trivial. |
| E: agents (~2.7 GB WS / ~3.6 GB Priv) | claude.exe etc. | Same | Unchanged. Biggest memory user on the box; no shell choice touches it. |

Overall GUESS: Tauri saves roughly 150-250 MB private (mostly the 3 Electron-as-Node workers and part of the main process) out of ~1.6 GB app-only, i.e. ~10-15%. The renderer + GPU (~850 MB private) stay because WebView2 is Chromium. Bigger wins need (1) web-side renderer memory work and (2) porting Node server units to Rust. Measure an actual Tauri/WebView2 prototype on this machine before trusting these numbers; a .NET WebView2 host would land in the same buckets (same WebView2 processes, CLR host instead of Rust core, GUESS ~40-80 MB for the host).
