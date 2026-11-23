# Upstream-file patches

The fork adds files and carries only the patches listed here (ADR-2). Source: `fork/research/PLAN.md` section 4.3.

| ID  | File                                          | Change                                                                                                                             | When       | Status  |
| --- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------- |
| S1  | `apps/web/src/routes/_chat.tsx`               | Render `ThreadSplitView` (fork/splitView) instead of `ThreadRouteView`; keep it mounted while split on routes without a thread     | Split view | applied |
| S2  | `apps/web/src/components/ThreadRouteView.tsx` | `standDown` prop (defaults to `background`) drives `BackgroundThreadContext`, the redirects and the missing-thread `navigate("/")` | Split view | applied |
