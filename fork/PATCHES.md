# Upstream-file patches

The fork adds files and carries only the patches listed here (ADR-2). Source: `fork/research/PLAN.md` section 4.3.

| ID  | File                                                            | Change                                                                                                                             | When       | Status  |
| --- | --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------- |
| S1  | `apps/web/src/routes/_chat.tsx`                                 | Render `ThreadSplitView` (fork/splitView) instead of `ThreadRouteView`; keep it mounted while split on routes without a thread     | Split view | applied |
| S2  | `apps/web/src/components/ThreadRouteView.tsx`                   | `standDown` prop (defaults to `background`) drives `BackgroundThreadContext`, the redirects and the missing-thread `navigate("/")` | Split view | applied |
| S3  | `apps/web/src/components/ChatView.tsx`                          | Window-focus refocus effect skips `backgroundThread` (one condition, one dep)                                                      | Split view | applied |
| S4  | `apps/web/src/components/chat/useFocusComposerOnThreadOpen.ts`  | Skip focus restore on thread entry under `BackgroundThreadContext` (read through `useEffectEvent`, deps unchanged)                 | Split view | applied |
| S5  | `apps/web/src/components/chat/usePasteToFocusComposer.ts`       | Skip the window paste redirect under `BackgroundThreadContext`                                                                     | Split view | applied |
| S6  | `apps/web/src/components/pullRequest/LinkPullRequestDialog.tsx` | `LinkPullRequestDialogHost` returns null under `BackgroundThreadContext`                                                           | Split view | applied |
| S7  | `apps/web/src/components/chat/useThreadFindPositionReader.ts`   | Attach the find timeline only when not under `BackgroundThreadContext`                                                             | Split view | applied |
| S8  | `apps/web/src/components/chat/timelineViewport.ts`              | Body scroll keys skip timelines inside `[data-workspace-unavailable="true"]`                                                       | Split view | applied |
