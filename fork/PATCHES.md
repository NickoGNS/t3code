# Upstream-file patches

The fork adds files and carries only the patches listed here (ADR-2). Source: `fork/research/PLAN.md` section 4.3.

| ID  | File                                                           | Change                                                                                                                             | When                                     | Status      |
| --- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ----------- |
| P1  | `apps/web/src/browser/previewRuntime.ts:78`                    | `isElectron` -> `isElectron && window.desktopBridge?.preview !== undefined`                                                        | Only if the Tauri shell ships            | not applied |
| P2  | `apps/desktop/src/backend/DesktopBackendConfiguration.ts` args | add `--max-semi-space-size` to the server launcher argv (never `NODE_OPTIONS`, ADR-10)                                             | Only if the Phase 2 gate passes          | not applied |
| P3  | The original TS files named by each crate                      | `rust-anything enable` blocks                                                                                                      | Build time only, never on `main` (ADR-6) | not applied |
| S1  | `apps/web/src/routes/_chat.tsx`                                | Render `ThreadSplitView` (fork/splitView) instead of `ThreadRouteView`; keep it mounted while split on routes without a thread     | Split view                               | applied     |
| S2  | `apps/web/src/components/ThreadRouteView.tsx`                  | `standDown` prop (defaults to `background`) drives `BackgroundThreadContext`, the redirects and the missing-thread `navigate("/")` | Split view                               | applied     |
