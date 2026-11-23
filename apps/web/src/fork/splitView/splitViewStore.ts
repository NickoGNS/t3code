import type { AnyRouter } from "@tanstack/react-router";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { requestWorkspaceFocus } from "../../lib/workspaceFocus";
import {
  buildDraftThreadRouteParams,
  buildThreadRouteParams,
  type ThreadRouteTarget,
} from "../../threadRoutes";
import {
  closeLeaf,
  focusLeaf,
  focusedTarget,
  parseSplitLayout,
  targetKey,
  withoutDraftLeaves,
  type LeafId,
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

export function commitRouteLayout(layout: SplitLayout): void {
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
