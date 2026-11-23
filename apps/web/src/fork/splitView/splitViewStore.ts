import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "../../lib/storage";
import { parseSplitLayout, withoutDraftLeaves, type SplitLayout } from "./layout";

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
