import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { resolveStorage } from "../../lib/storage";
import { resolveThreadOpenRoute } from "../../lib/sideChatPane";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import { rightPanelHostRef } from "../../rightPanelStore";
import { readThreadShell } from "../../state/entities";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../../threadRoutes";
import {
  closeLeaf,
  dropTargets,
  focusLeaf,
  focusedTarget,
  parseSplitLayout,
  targetKey,
  withoutDraftLeaves,
  type LeafId,
  type PaneDrop,
  type SplitLayout,
} from "./layout";

interface SplitViewState {
  readonly layout: SplitLayout | null;
}

/** The only writer of the split layout. Synchronous storage, so it hydrates before the first render. */
export const useSplitViewStore = create<SplitViewState>()(
  persist((): SplitViewState => ({ layout: null }), {
    name: "t3code-fork:thread-split:v1",
    version: 1,
    storage: createJSONStorage(() =>
      resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
    ),
    partialize: ({ layout }) => {
      const persisted = layout && withoutDraftLeaves(layout);
      return { layout: persisted && { ...persisted, lastRouteKey: null } };
    },
    merge: (persisted, current) => ({
      ...current,
      layout:
        typeof persisted === "object" && persisted !== null && "layout" in persisted
          ? parseSplitLayout(persisted.layout)
          : null,
    }),
  }),
);

export function useSplitViewActive(): boolean {
  return useSplitViewStore((state) => state.layout?.root.kind === "split");
}

export function commitLayout(layout: SplitLayout): void {
  useSplitViewStore.setState({ layout });
}

function navigateTo(router: AnyRouter, target: ThreadRouteTarget, replace: boolean) {
  void (target.kind === "server"
    ? router.navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(target.threadRef),
        replace,
      })
    : router.navigate({
        to: "/draft/$draftId",
        params: buildDraftThreadRouteParams(target.draftId),
        replace,
      }));
}

/** Store first, route second: the route event that follows finds its pane already focused. */
function commit(router: AnyRouter, next: SplitLayout, replace: boolean) {
  const previous = useSplitViewStore.getState().layout;
  useSplitViewStore.setState({ layout: next });
  if (previous === null || targetKey(focusedTarget(previous)) !== targetKey(focusedTarget(next))) {
    navigateTo(router, focusedTarget(next), replace);
  }
}

/** The pointer or caret is already where the user wants it, so this never moves DOM focus. */
export function focusPaneByUser(router: AnyRouter, leafId: LeafId): void {
  const layout = useSplitViewStore.getState().layout;
  if (layout === null) return;
  const next = focusLeaf(layout, leafId);
  if (next !== layout) commit(router, next, true);
}

export function closePane(router: AnyRouter, leafId: LeafId): void {
  const layout = useSplitViewStore.getState().layout;
  if (layout === null) return;
  const next = closeLeaf(layout, leafId);
  if (next === layout) return;
  commit(router, next, true);
  if (next.focusedLeafId !== layout.focusedLeafId) requestWorkspaceFocus({ area: "composer" });
}

/** A side chat shown in a panel stays there; it never opens as a peer pane. */
export function isOpenAsSideChat(ref: ScopedThreadRef): boolean {
  return scopedThreadKey(rightPanelHostRef(ref)) !== scopedThreadKey(ref);
}

/**
 * An unsent draft riding the thread drag channel. It is a ref of its pre-allocated thread plus its
 * draft id, and it has no title, so a composer that receives it drops it.
 */
export type DraftDropRef = ScopedThreadRef & { readonly draftId: DraftId };

export const isDraftDropRef = (ref: ScopedThreadRef): ref is DraftDropRef => "draftId" in ref;

const DRAFT_DRAG_PREFIX = "draft:";

export const draftDragId = (draftId: DraftId): string => `${DRAFT_DRAG_PREFIX}${draftId}`;

export function draftDropRef(draftId: DraftId): DraftDropRef | null {
  const session = useComposerDraftStore.getState().getDraftSession(draftId);
  return session && !session.promotedTo
    ? { ...scopeThreadRef(session.environmentId, session.threadId), draftId }
    : null;
}

/** The sidebar's drag id of a draft row, as a drop ref; null for any other row. */
export function draftDropRefFromDragId(dragId: string): DraftDropRef | null {
  return dragId.startsWith(DRAFT_DRAG_PREFIX)
    ? draftDropRef(dragId.slice(DRAFT_DRAG_PREFIX.length) as DraftId)
    : null;
}

/** A thread or draft drag ended on a pane, or "Open in split" chose one. */
export function dropOnPane(
  router: AnyRouter,
  leafId: LeafId,
  drop: PaneDrop,
  refs: readonly ScopedThreadRef[],
): void {
  const layout = useSplitViewStore.getState().layout;
  if (layout === null) return;
  const targets = refs.flatMap((ref): ThreadRouteTarget[] => {
    if (isDraftDropRef(ref)) return [{ kind: "draft", draftId: ref.draftId }];
    if (isOpenAsSideChat(ref)) return [];
    const threadRef = scopeThreadRef(ref.environmentId, ref.threadId);
    // A side chat thread opens as its parent's panel tab, so the parent takes the pane.
    return [
      {
        kind: "server",
        threadRef: resolveThreadOpenRoute(threadRef, readThreadShell(threadRef)),
      },
    ];
  });
  const next = dropTargets(layout, leafId, drop, targets);
  if (next === layout) return;
  commit(router, next, false);
  requestWorkspaceFocus({ area: "composer" });
}
