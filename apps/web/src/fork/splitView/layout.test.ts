import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { DraftId } from "../../composerDraftStore";
import type { ThreadRouteTarget } from "../../threadRoutes";
import {
  MAX_PANES,
  applyRouteEvent,
  closeLeaf,
  dropTargets,
  focusLeaf,
  focusedTarget,
  layoutGeometry,
  leavesInCreationOrder,
  normalize,
  parseSplitLayout,
  preferredSplitSide,
  resizeSplit,
  resolveDropZone,
  targetKey,
  withoutDraftLeaves,
  type LeafId,
  type LeafNode,
  type PaneNode,
  type SplitLayout,
  type SplitNode,
} from "./layout";

const server = (id: string): ThreadRouteTarget => ({
  kind: "server",
  threadRef: scopeThreadRef("env" as EnvironmentId, id as ThreadId),
});
const draft = (id: string): ThreadRouteTarget => ({ kind: "draft", draftId: id as DraftId });
const A = server("A");
const B = server("B");
const C = server("C");
const D = server("D");

const label = (target: ThreadRouteTarget) =>
  target.kind === "server" ? target.threadRef.threadId : `draft:${target.draftId}`;

type Shape = string | { readonly [axis: string]: readonly Shape[] };
const shape = (node: PaneNode): Shape =>
  node.kind === "leaf"
    ? label(node.target)
    : { [node.axis]: node.children.map((c) => shape(c.node)) };

const leafOf = (layout: SplitLayout, target: ThreadRouteTarget): LeafNode => {
  const leaf = leavesInCreationOrder(layout.root).find(
    (l) => targetKey(l.target) === targetKey(target),
  );
  if (!leaf) throw new Error(`no pane shows ${label(target)}`);
  return leaf;
};

const focused = (layout: SplitLayout) => label(focusedTarget(layout));

function assertLayout(layout: SplitLayout): SplitLayout {
  const ids = new Set<number>();
  const keys = new Set<string>();
  const walk = (node: PaneNode, parent: SplitNode | null) => {
    expect(ids.has(node.id), `id ${node.id} is unique`).toBe(false);
    expect(node.id, `id ${node.id} is below nextSeq`).toBeLessThan(layout.nextSeq);
    ids.add(node.id);
    if (node.kind === "leaf") {
      const key = targetKey(node.target);
      expect(keys.has(key), `${key} shows in one pane only`).toBe(false);
      keys.add(key);
      return;
    }
    expect(node.children.length, "a split has two or more children").toBeGreaterThanOrEqual(2);
    expect(node.axis, "a split never shares its parent's axis").not.toBe(parent?.axis);
    for (const child of node.children) {
      expect(
        Number.isFinite(child.weight) && child.weight > 0,
        `weight ${child.weight} is finite and positive`,
      ).toBe(true);
      walk(child.node, node);
    }
  };
  walk(layout.root, null);
  expect(
    leavesInCreationOrder(layout.root).some((l) => l.id === layout.focusedLeafId),
    "focus names a pane in the tree",
  ).toBe(true);
  return layout;
}

const right = { kind: "edge", side: "right" } as const;
const left = { kind: "edge", side: "left" } as const;
const bottom = { kind: "edge", side: "bottom" } as const;
const center = { kind: "center" } as const;

function drop(
  layout: SplitLayout,
  on: ThreadRouteTarget,
  where: Parameters<typeof dropTargets>[2],
  ...targets: ThreadRouteTarget[]
) {
  const pane = leafOf(layout, on).id;
  const next = assertLayout(dropTargets(layout, pane, where, targets));
  expect(dropTargets(next, pane, where, targets), "dropping again is a no-op").toBe(next);
  return next;
}

const single = (target: ThreadRouteTarget) => assertLayout(applyRouteEvent(null, target));

describe("split layout", () => {
  it("follows the README flow", () => {
    let l = single(A);
    l = drop(l, A, right, B);
    expect(shape(l.root)).toEqual({ row: ["A", "B"] });
    expect(focused(l)).toBe("B");
    l = assertLayout(applyRouteEvent(l, B));
    expect(applyRouteEvent(l, B), "the drop's own navigation to B changes nothing").toBe(l);
    l = assertLayout(applyRouteEvent(l, A));
    expect(focused(l), "a route to an open thread focuses its pane").toBe("A");
    expect(shape(l.root)).toEqual({ row: ["A", "B"] });
    l = assertLayout(applyRouteEvent(l, C));
    expect(shape(l.root), "any other route replaces the focused pane's thread").toEqual({
      row: ["C", "B"],
    });
    expect(applyRouteEvent(l, C), "the same route applies once").toBe(l);
  });

  it("splits an edge, shares the pane's weight, and flattens a same-axis neighbour", () => {
    let l = drop(single(A), A, right, B);
    l = drop(l, B, right, C);
    expect(shape(l.root)).toEqual({ row: ["A", "B", "C"] });
    expect((l.root as SplitNode).children.map((c) => c.weight)).toEqual([1, 0.5, 0.5]);
    l = drop(l, C, bottom, D);
    expect(shape(l.root)).toEqual({ row: ["A", "B", { column: ["C", "D"] }] });
  });

  it("opens several dropped threads on one side, in order, skipping duplicates and itself", () => {
    const l = drop(single(A), A, left, B, C, B, A);
    expect(shape(l.root)).toEqual({ row: ["B", "C", "A"] });
    expect(focused(l)).toBe("B");
  });

  it("moves an open thread's pane instead of opening it twice", () => {
    let l = drop(single(A), A, right, B, C);
    const paneC = leafOf(l, C);
    l = drop(l, A, left, C);
    expect(shape(l.root)).toEqual({ row: ["C", "A", "B"] });
    expect(leafOf(l, C), "the moved pane keeps its node, so its ChatView stays mounted").toBe(
      paneC,
    );
    l = drop(l, A, bottom, B);
    expect(shape(l.root)).toEqual({ row: ["C", { column: ["A", "B"] }] });
  });

  it("replaces on a center drop, or focuses the pane already showing the thread", () => {
    let l = drop(single(A), A, right, B);
    const paneA = leafOf(l, A).id;
    l = drop(l, A, center, D);
    expect(shape(l.root)).toEqual({ row: ["D", "B"] });
    expect(leafOf(l, D).id, "the pane keeps its id").toBe(paneA);
    const before = l.root;
    l = drop(l, D, center, B);
    expect(l.root, "a center drop of an open thread leaves the tree alone").toBe(before);
    expect(focused(l)).toBe("B");
  });

  it("closes a pane, promotes its sibling, and repairs focus", () => {
    let l = drop(single(A), A, right, B);
    l = drop(l, B, bottom, C);
    l = assertLayout(closeLeaf(l, leafOf(l, C).id));
    expect(shape(l.root), "the column collapses into its remaining child").toEqual({
      row: ["A", "B"],
    });
    expect(focused(l), "focus moves to the nearest neighbour").toBe("B");
    expect(closeLeaf(l, 99 as LeafId), "closing an unknown pane is a no-op").toBe(l);
    l = assertLayout(closeLeaf(l, leafOf(l, A).id));
    expect(shape(l.root)).toBe("B");
    expect(closeLeaf(l, leafOf(l, B).id), "the last pane can't be closed").toBe(l);
  });

  it("flattens when a close leaves a split inside a same-axis parent", () => {
    let l = drop(single(A), A, right, B);
    l = drop(l, B, bottom, C);
    l = drop(l, C, right, D);
    expect(shape(l.root)).toEqual({ row: ["A", { column: ["B", { row: ["C", "D"] }] }] });
    l = assertLayout(closeLeaf(l, leafOf(l, B).id));
    expect(shape(l.root)).toEqual({ row: ["A", "C", "D"] });
    expect((l.root as SplitNode).children.map((c) => c.weight)).toEqual([1, 0.5, 0.5]);
    expect(normalize(l.root), "a normal tree normalizes to itself").toBe(l.root);
  });

  it("applies a route once, so a stale route can't undo a close or a focus", () => {
    let l = drop(single(A), A, right, B);
    l = assertLayout(applyRouteEvent(l, B));
    l = assertLayout(closeLeaf(l, leafOf(l, B).id));
    expect(applyRouteEvent(l, B), "the stale route of the closed pane leaves A alone").toBe(l);
    l = assertLayout(applyRouteEvent(l, A));
    l = assertLayout(applyRouteEvent(l, B));
    expect(shape(l.root), "a later route to B opens it in the focused pane").toBe("B");

    let m = drop(single(A), A, right, B);
    m = assertLayout(applyRouteEvent(m, A));
    m = assertLayout(focusLeaf(m, leafOf(m, B).id));
    expect(focusLeaf(m, leafOf(m, B).id), "focusing the focused pane is a no-op").toBe(m);
    expect(applyRouteEvent(m, A), "the stale route of the old focus is ignored").toBe(m);
    expect(focused(m)).toBe("B");
  });

  it("caps panes at MAX_PANES: new panes fall back to center, moves still work", () => {
    const threads = Array.from({ length: MAX_PANES + 2 }, (_, i) => server(`T${i}`));
    let l = single(threads[0]!);
    for (const target of threads.slice(1, MAX_PANES)) l = drop(l, focusedTarget(l), right, target);
    expect(leavesInCreationOrder(l.root)).toHaveLength(MAX_PANES);
    const extra = threads[MAX_PANES]!;
    l = drop(l, threads[0]!, right, extra);
    expect(leavesInCreationOrder(l.root), "no ninth pane").toHaveLength(MAX_PANES);
    expect(focused(l), "the pane shows the dropped thread instead").toBe("T8");
    l = drop(l, extra, left, threads[3]!);
    expect(focused(l), "an open thread still moves at the cap").toBe("T3");

    let near = single(threads[0]!);
    for (const target of threads.slice(1, MAX_PANES - 1)) {
      near = drop(near, focusedTarget(near), right, target);
    }
    near = drop(near, threads[0]!, bottom, threads[8]!, threads[9]!);
    expect(leavesInCreationOrder(near.root), "a multi-drop opens only what fits").toHaveLength(
      MAX_PANES,
    );
    expect(leafOf(near, threads[8]!)).toBeDefined();
    expect(() => leafOf(near, threads[9]!)).toThrow();
  });

  it("resizes to an absolute boundary, clamped, sharing every untouched node", () => {
    let l = drop(single(A), A, right, B, C);
    const split = l.root as SplitNode;
    const [divider] = layoutGeometry(l.root).dividers;
    expect(divider?.position, "three panes from one start equal").toBeCloseTo(1 / 3);
    const resized = assertLayout(resizeSplit(l, split.id, 0, 0.3, 0.1));
    expect(resizeSplit(resized, split.id, 0, 0.3, 0.1), "resizing again is a no-op").toBe(resized);
    expect(layoutGeometry(resized.root).dividers[0]?.position).toBeCloseTo(0.3);
    expect(
      leavesInCreationOrder(resized.root).every(
        (leaf) => leaf === leavesInCreationOrder(l.root).find((old) => old.id === leaf.id),
      ),
      "leaves keep their identity across a resize",
    ).toBe(true);
    l = assertLayout(resizeSplit(l, split.id, 1, 0.99, 0.1));
    expect(layoutGeometry(l.root).dividers[1]?.position, "clamped to the minimum").toBeCloseTo(0.9);
    expect(resizeSplit(l, split.id, 5, 0.5, 0.1), "an unknown divider is a no-op").toBe(l);
  });

  it("computes rects, root edges and dividers", () => {
    let l = drop(single(A), A, right, B);
    l = drop(l, B, bottom, C);
    const geometry = layoutGeometry(l.root);
    const rectOf = (target: ThreadRouteTarget) => geometry.leaves.get(leafOf(l, target).id)!;
    expect(rectOf(A)).toMatchObject({ x: 0, y: 0, w: 0.5, h: 1 });
    expect([...rectOf(A).edges].toSorted()).toEqual(["bottom", "left", "top"]);
    expect(rectOf(C)).toMatchObject({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect([...rectOf(C).edges].toSorted()).toEqual(["bottom", "right"]);
    expect(geometry.dividers.map((d) => d.axis)).toEqual(["row", "column"]);
  });

  it("resolves drop zones: composer, edge band, center", () => {
    const pane = { left: 0, top: 0, width: 1000, height: 800 };
    const composers = [{ left: 100, top: 650, width: 800, height: 120 }];
    const zone = (x: number, y: number, canSplit = true, p = pane) =>
      resolveDropZone({ pane: p, point: { x, y }, composers, canSplit });
    expect(zone(500, 700)).toEqual({ kind: "context", composerIndex: 0 });
    expect(zone(950, 400)).toEqual({ kind: "edge", side: "right" });
    expect(zone(500, 40)).toEqual({ kind: "edge", side: "top" });
    expect(zone(500, 400)).toEqual({ kind: "center" });
    expect(zone(950, 400, false), "at the cap an edge is a center drop").toEqual({
      kind: "center",
    });
    expect(
      zone(10, 400, true, { left: 0, top: 0, width: 500, height: 800 }),
      "a split that leaves a pane under the minimum is a center drop",
    ).toEqual({ kind: "center" });
    expect(zone(1200, 400)).toEqual({ kind: "none" });
    expect(preferredSplitSide(pane)).toBe("right");
    expect(preferredSplitSide({ ...pane, width: 600 })).toBe("bottom");
  });

  it("drops draft panes before persisting", () => {
    const l = drop(single(A), A, right, draft("x"));
    const persisted = withoutDraftLeaves(l);
    expect(persisted && shape(persisted.root)).toBe("A");
    expect(persisted && focused(persisted), "focus leaves the dropped draft").toBe("A");
    const clean = drop(single(A), A, right, B);
    expect(withoutDraftLeaves(clean), "nothing to drop is a no-op").toBe(clean);
    expect(withoutDraftLeaves(single(draft("x"))), "only drafts persist nothing").toBeNull();
  });

  it("round-trips through JSON and rejects anything malformed", () => {
    let l = drop(single(A), A, right, B);
    l = drop(l, B, bottom, C);
    const parsed = parseSplitLayout(JSON.parse(JSON.stringify(l)));
    expect(parsed).toEqual({ ...l, lastRouteKey: null });
    assertLayout(parsed!);

    const json = JSON.parse(JSON.stringify(l));
    const leafA = {
      kind: "leaf",
      id: 1,
      target: { kind: "server", threadRef: json.root.children[0].node.target.threadRef },
    };
    const malformed: Array<[string, unknown]> = [
      ["not an object", "garbage"],
      ["null", null],
      ["nextSeq not above every id", { ...json, nextSeq: 2 }],
      ["focus outside the tree", { ...json, focusedLeafId: 42 }],
      ["focus on a split", { ...json, focusedLeafId: json.root.id }],
      [
        "one-child split",
        {
          ...json,
          root: { kind: "split", id: 9, axis: "row", children: [{ weight: 1, node: leafA }] },
        },
      ],
      [
        "zero weight",
        {
          ...json,
          root: {
            ...json.root,
            children: [{ ...json.root.children[0], weight: 0 }, json.root.children[1]],
          },
        },
      ],
      [
        "same-axis nesting",
        {
          ...json,
          root: {
            kind: "split",
            id: 9,
            axis: "column",
            children: [
              { weight: 1, node: leafA },
              { weight: 1, node: { ...json.root.children[1].node, axis: "column" } },
            ],
          },
          nextSeq: 10,
        },
      ],
      [
        "duplicate ids",
        {
          ...json,
          root: { ...json.root, children: [json.root.children[0], json.root.children[0]] },
        },
      ],
      [
        "empty thread id",
        {
          ...json,
          root: {
            ...leafA,
            target: { kind: "server", threadRef: { environmentId: "env", threadId: "" } },
          },
          focusedLeafId: 1,
        },
      ],
    ];
    for (const [why, raw] of malformed) {
      expect(parseSplitLayout(raw), why).toBeNull();
    }
  });
});
