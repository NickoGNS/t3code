import { type ReactNode, useLayoutEffect, useRef } from "react";

import { ThreadRouteView } from "../../components/ThreadRouteView";
import type { ChatComposerHandle } from "../../components/chat/ChatComposer";
import { ComposerHandleContext, useComposerHandleContext } from "../../composerHandleContext";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  applyRouteEvent,
  layoutGeometry,
  leavesInCreationOrder,
  type LeafGeometry,
  type LeafNode,
} from "./layout";
import { commitRouteLayout, useSplitViewStore } from "./splitViewStore";
import "./splitView.css";

/**
 * Renders every pane as a flat, keyed child in creation order, positioned by percentages, so a
 * split, move, close or resize never re-parents a pane and its ChatView stays mounted.
 */
export function ThreadSplitView({
  target,
  background,
  outlet,
}: {
  /** Null only while split, on a route without a thread: the focused pane shows `outlet`. */
  target: ThreadRouteTarget | null;
  background: boolean;
  outlet: ReactNode;
}) {
  const stored = useSplitViewStore((state) => state.layout);
  const layout = target === null ? stored : applyRouteEvent(stored, target);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- writes the route-applied layout back to the persisted store before any input acts on the stale copy
  useLayoutEffect(() => {
    if (layout !== null && layout !== stored) commitRouteLayout(layout);
  }, [layout, stored]);
  if (layout === null) return null;
  const geometry = layoutGeometry(layout.root);
  return (
    <div data-split-root="" className="relative flex h-svh w-full min-w-0 flex-1 md:h-dvh">
      {leavesInCreationOrder(layout.root).map((leaf) => (
        <SplitPane
          key={leaf.id}
          leaf={leaf}
          rect={geometry.leaves.get(leaf.id)!}
          focused={leaf.id === layout.focusedLeafId}
          background={background}
          outlet={target === null && leaf.id === layout.focusedLeafId ? outlet : undefined}
        />
      ))}
    </div>
  );
}

function SplitPane({
  leaf,
  rect,
  focused,
  background,
  outlet,
}: {
  leaf: LeafNode;
  rect: LeafGeometry;
  focused: boolean;
  background: boolean;
  outlet: ReactNode;
}) {
  const sharedComposerRef = useComposerHandleContext();
  // A peer pane's right panel still inserts into its own composer, so it gets its own handle.
  const ownComposerRef = useRef<ChatComposerHandle | null>(null);
  return (
    <div
      data-split-pane={leaf.id}
      className="absolute isolate flex"
      style={{
        left: `${rect.x * 100}%`,
        top: `${rect.y * 100}%`,
        width: `${rect.w * 100}%`,
        height: `${rect.h * 100}%`,
      }}
    >
      <ComposerHandleContext value={focused ? sharedComposerRef : ownComposerRef}>
        {outlet === undefined ? (
          <ThreadRouteView
            target={leaf.target}
            background={background}
            standDown={background || !focused}
          />
        ) : background ? null : (
          outlet
        )}
      </ComposerHandleContext>
    </div>
  );
}
