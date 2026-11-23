import "../../index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { DraftId } from "../../composerDraftStore";
import {
  dropThreadContext,
  endThreadContextDrag,
  moveThreadContextDrag,
  THREAD_CONTEXT_DROP_EVENT,
} from "../../components/chat/threadContextDrag";
import { applyRouteEvent, dropTargets, focusedTarget, leavesInCreationOrder } from "./layout";
import { SplitDropOverlay } from "./SplitDropOverlay";
import { useSplitViewStore } from "./splitViewStore";

const ref = (id: string) => scopeThreadRef("env" as EnvironmentId, id as ThreadId);
const server = (id: string) => ({ kind: "server", threadRef: ref(id) }) as const;

function setup() {
  const single = applyRouteEvent(null, server("A"));
  const layout = dropTargets(single, single.focusedLeafId, { kind: "edge", side: "right" }, [
    server("B"),
  ]);
  useSplitViewStore.setState({ layout });
  const [paneA, paneB] = leavesInCreationOrder(layout.root);
  // The store persists to the origin's localStorage, which later browser test files share.
  const reset: Disposable = {
    [Symbol.dispose]: () => {
      useSplitViewStore.setState({ layout: null });
      useSplitViewStore.persist.clearStorage();
    },
  };
  return { layout, paneA: paneA!.id, paneB: paneB!.id, reset };
}

async function renderPanes(paneA: number, paneB: number) {
  const onComposerDrop = vi.fn<(event: Event) => void>();
  const rootRef: { current: HTMLDivElement | null } = { current: null };
  const screen = await render(
    <div ref={rootRef} style={{ position: "fixed", left: 0, top: 0, width: 1280, height: 800 }}>
      <div
        data-split-pane={paneA}
        style={{ position: "absolute", left: 0, top: 0, width: 640, height: 800 }}
      />
      <div
        data-split-pane={paneB}
        style={{ position: "absolute", left: 640, top: 0, width: 640, height: 800 }}
      >
        <form
          data-thread-context-drop="true"
          ref={(form) => {
            form?.addEventListener(THREAD_CONTEXT_DROP_EVENT, onComposerDrop);
          }}
          style={{ position: "absolute", left: 50, top: 650, width: 500, height: 120 }}
        />
      </div>
      <SplitDropOverlay rootRef={rootRef} canSplit />
    </div>,
  );
  const navigate = vi.spyOn(screen.router!, "navigate").mockResolvedValue(undefined);
  return { screen, navigate, onComposerDrop };
}

const label = { title: "C", count: 1 };

async function wideViewport(): Promise<AsyncDisposable> {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  await page.viewport(1400, 900);
  return { [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height) };
}

describe("SplitDropOverlay", () => {
  it("hands a drop over a composer to that composer", async () => {
    await using _viewport = await wideViewport();
    const { layout, paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, onComposerDrop } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    const composer = screen.container.querySelector("form")!;
    await act(() => moveThreadContextDrag({ x: 900, y: 700 }, label));
    await vi.waitFor(() => expect(composer.getAttribute("data-thread-context-over")).toBe("true"));
    await act(() => {
      expect(dropThreadContext({ x: 900, y: 700 }, [ref("C")])).toBe(true);
      endThreadContextDrag();
    });
    expect(onComposerDrop).toHaveBeenCalledOnce();
    expect((onComposerDrop.mock.calls[0]![0] as CustomEvent).detail).toEqual([ref("C")]);
    expect(composer.hasAttribute("data-thread-context-over"), "the mark clears").toBe(false);
    expect(useSplitViewStore.getState().layout, "the layout is untouched").toBe(layout);
  });

  it("splits a pane on an edge drop and opens the thread there", async () => {
    await using _viewport = await wideViewport();
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, navigate, onComposerDrop } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    await act(() => moveThreadContextDrag({ x: 1250, y: 300 }, label));
    await act(() => {
      dropThreadContext({ x: 1250, y: 300 }, [ref("C")]);
      endThreadContextDrag();
    });
    const layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root)).toHaveLength(3);
    expect(focusedTarget(layout)).toEqual(server("C"));
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ params: { environmentId: "env", threadId: "C" }, replace: false }),
    );
    expect(onComposerDrop).not.toHaveBeenCalled();
  });

  it("opens an unsent draft in a split pane and keeps it out of composers", async () => {
    await using _viewport = await wideViewport();
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, navigate, onComposerDrop } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    const draft = { ...ref("D"), draftId: DraftId.make("draft-1") };
    await act(() => moveThreadContextDrag({ x: 900, y: 700 }, label));
    await act(() => {
      dropThreadContext({ x: 900, y: 700 }, [draft]);
      endThreadContextDrag();
    });
    expect(onComposerDrop, "a draft has no transcript to attach").not.toHaveBeenCalled();
    await act(() => moveThreadContextDrag({ x: 1250, y: 300 }, label));
    await act(() => {
      dropThreadContext({ x: 1250, y: 300 }, [draft]);
      endThreadContextDrag();
    });
    const layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root)).toHaveLength(3);
    expect(focusedTarget(layout)).toEqual({ kind: "draft", draftId: "draft-1" });
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ to: "/draft/$draftId", params: { draftId: "draft-1" } }),
    );
  });

  it("replaces the pane's thread on a center drop", async () => {
    await using _viewport = await wideViewport();
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    await act(() => moveThreadContextDrag({ x: 300, y: 400 }, label));
    await act(() => {
      dropThreadContext({ x: 300, y: 400 }, [ref("C")]);
      endThreadContextDrag();
    });
    const layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root).map((leaf) => leaf.target)).toEqual([
      server("C"),
      server("B"),
    ]);
  });
});
