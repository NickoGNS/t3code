import "../../index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { applyRouteEvent, dropTargets, focusedTarget, leavesInCreationOrder } from "./layout";
import { openThreadInSplit } from "./openInSplit";
import { closePane, focusPaneByUser, useSplitViewStore } from "./splitViewStore";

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
  return { paneA: paneA!.id, paneB: paneB!.id, reset };
}

async function renderPanes(paneA: number, paneB: number, pane = { width: 600, height: 600 }) {
  const screen = await render(
    <div
      data-split-root=""
      style={{ position: "fixed", left: 0, top: 0, width: pane.width * 2, height: pane.height }}
    >
      <div
        data-split-pane={paneA}
        style={{ position: "absolute", left: 0, top: 0, width: pane.width, height: pane.height }}
      />
      <div
        data-split-pane={paneB}
        style={{
          position: "absolute",
          left: pane.width,
          top: 0,
          width: pane.width,
          height: pane.height,
        }}
      />
    </div>,
  );
  const router = screen.router!;
  const navigate = vi.spyOn(router, "navigate").mockResolvedValue(undefined);
  return { screen, router, navigate };
}

const to = (id: string, replace: boolean) =>
  expect.objectContaining({ params: { environmentId: "env", threadId: id }, replace });

describe("split view store navigation", () => {
  it("focusing a pane focuses its thread's route in place", async () => {
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, router, navigate } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    focusPaneByUser(router, paneB as never);
    expect(navigate, "the focused pane is a no-op").not.toHaveBeenCalled();
    focusPaneByUser(router, paneA as never);
    expect(focusedTarget(useSplitViewStore.getState().layout!)).toEqual(server("A"));
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith(to("A", true));
  });

  it("closing the focused pane falls back to its neighbour", async () => {
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, router, navigate } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    closePane(router, paneB as never);
    const layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root).map((leaf) => leaf.target)).toEqual([server("A")]);
    expect(navigate).toHaveBeenCalledWith(to("A", true));
    closePane(router, paneA as never);
    expect(
      leavesInCreationOrder(useSplitViewStore.getState().layout!.root),
      "the last pane stays",
    ).toHaveLength(1);
  });

  it("opening a thread in split focuses the pane that has it, else adds one", async () => {
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, router, navigate } = await renderPanes(paneA, paneB);
    await using _screen = screen;
    openThreadInSplit(router, ref("A"));
    let layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root)).toHaveLength(2);
    expect(focusedTarget(layout)).toEqual(server("A"));
    expect(navigate).toHaveBeenLastCalledWith(to("A", false));
    openThreadInSplit(router, ref("C"));
    layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root)).toHaveLength(3);
    expect(focusedTarget(layout)).toEqual(server("C"));
    expect(navigate).toHaveBeenLastCalledWith(to("C", false));
  });

  it("opening a thread in split replaces the thread of a pane too small to halve", async () => {
    const { paneA, paneB, reset } = setup();
    using _reset = reset;
    const { screen, router } = await renderPanes(paneA, paneB, { width: 500, height: 300 });
    await using _screen = screen;
    openThreadInSplit(router, ref("C"));
    const layout = useSplitViewStore.getState().layout!;
    expect(leavesInCreationOrder(layout.root).map((leaf) => leaf.target)).toEqual([
      server("A"),
      server("C"),
    ]);
  });
});
