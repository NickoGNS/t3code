import { useRouter } from "@tanstack/react-router";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import {
  THREAD_CONTEXT_DROP_EVENT,
  type ThreadContextDragGhost,
  threadContextDropTargetProps,
  useThreadContextDragGhost,
} from "../../components/chat/threadContextDrag";
import type { ThreadContextDropRef } from "../../components/chat/threadContextDrop.logic";
import { type DropZone, type LeafId, type PxRect, resolveDropZone } from "./layout";
import { dropOnPane } from "./splitViewStore";

const OVER_ATTRIBUTE = "data-thread-context-over";

interface Hit {
  readonly leafId: LeafId;
  readonly zone: DropZone;
  /** The pane, relative to the split root. */
  readonly pane: PxRect;
  readonly composer: HTMLElement | null;
}

const toPxRect = (rect: DOMRect, origin: DOMRect): PxRect => ({
  left: rect.left - origin.left,
  top: rect.top - origin.top,
  width: rect.width,
  height: rect.height,
});

function hitTest(root: HTMLElement, ghost: ThreadContextDragGhost, canSplit: boolean): Hit | null {
  const origin = root.getBoundingClientRect();
  const point = { x: ghost.x - origin.left, y: ghost.y - origin.top };
  for (const pane of root.querySelectorAll<HTMLElement>(":scope > [data-split-pane]")) {
    const rect = toPxRect(pane.getBoundingClientRect(), origin);
    const composers = [...pane.querySelectorAll<HTMLElement>("[data-thread-context-drop]")];
    const zone = resolveDropZone({
      pane: rect,
      point,
      composers: composers.map((c) => toPxRect(c.getBoundingClientRect(), origin)),
      canSplit,
    });
    if (zone.kind === "none") continue;
    return {
      leafId: Number(pane.dataset.splitPane) as LeafId,
      zone,
      pane: rect,
      composer: zone.kind === "context" ? (composers[zone.composerIndex] ?? null) : null,
    };
  }
  return null;
}

/**
 * While a thread drag is in flight, one overlay covers every pane and is the drop target the
 * existing drag channel finds first. Over a composer the drop is handed on to that composer, so
 * "add as context" works as before; elsewhere it splits an edge or replaces the pane's thread.
 */
export function SplitDropOverlay(props: {
  rootRef: RefObject<HTMLDivElement | null>;
  canSplit: boolean;
}) {
  const ghost = useThreadContextDragGhost();
  return ghost === null ? null : <ActiveDropOverlay {...props} ghost={ghost} />;
}

function ActiveDropOverlay({
  rootRef,
  canSplit,
  ghost,
}: {
  rootRef: RefObject<HTMLDivElement | null>;
  canSplit: boolean;
  ghost: ThreadContextDragGhost;
}) {
  const router = useRouter();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const lastHit = useRef<Hit | null>(null);
  const [hit, setHit] = useState<Hit | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the panes under the drag pointer and marks the hovered composer, both DOM state outside React
  useLayoutEffect(() => {
    const root = rootRef.current;
    const next = root ? hitTest(root, ghost, canSplit) : null;
    const previous = lastHit.current;
    if (previous?.composer && previous.composer !== next?.composer) {
      previous.composer.removeAttribute(OVER_ATTRIBUTE);
    }
    next?.composer?.setAttribute(OVER_ATTRIBUTE, "true");
    lastHit.current = next;
    setHit(next);
  }, [canSplit, ghost, rootRef]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens for the drag channel's drop event on the overlay element and clears the composer mark on unmount
  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay) return;
    const onDrop = (event: Event) => {
      const refs = (event as CustomEvent<ReadonlyArray<ThreadContextDropRef>>).detail;
      const target = lastHit.current;
      if (!target) return;
      if (target.zone.kind === "context") {
        target.composer?.dispatchEvent(
          new CustomEvent(THREAD_CONTEXT_DROP_EVENT, { detail: refs }),
        );
      } else if (target.zone.kind === "center" || target.zone.kind === "edge") {
        dropOnPane(router, target.leafId, target.zone, refs);
      }
    };
    overlay.addEventListener(THREAD_CONTEXT_DROP_EVENT, onDrop);
    return () => {
      overlay.removeEventListener(THREAD_CONTEXT_DROP_EVENT, onDrop);
      lastHit.current?.composer?.removeAttribute(OVER_ATTRIBUTE);
    };
  }, [router]);

  return (
    <div
      ref={overlayRef}
      {...threadContextDropTargetProps()}
      data-split-drop-overlay=""
      className="absolute inset-0 z-40"
    >
      {hit && (hit.zone.kind === "edge" || hit.zone.kind === "center") ? (
        <div
          aria-hidden
          className="pointer-events-none absolute rounded-md bg-primary/15 ring-2 ring-primary/60 ring-inset transition-[left,top,width,height] duration-100"
          style={previewRect(hit.pane, hit.zone)}
        />
      ) : null}
    </div>
  );
}

function previewRect(pane: PxRect, zone: DropZone) {
  const half = { width: pane.width / 2, height: pane.height / 2 };
  if (zone.kind !== "edge") {
    return { left: pane.left, top: pane.top, width: pane.width, height: pane.height };
  }
  switch (zone.side) {
    case "left":
      return { left: pane.left, top: pane.top, width: half.width, height: pane.height };
    case "right":
      return {
        left: pane.left + half.width,
        top: pane.top,
        width: half.width,
        height: pane.height,
      };
    case "top":
      return { left: pane.left, top: pane.top, width: pane.width, height: half.height };
    case "bottom":
      return {
        left: pane.left,
        top: pane.top + half.height,
        width: pane.width,
        height: half.height,
      };
  }
}
