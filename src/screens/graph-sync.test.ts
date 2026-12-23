import cytoscape from "cytoscape";
import { describe, expect, it } from "vitest";

import { layout, syncGraphElements, toCytoscapeElements } from "~/screens/graph";
import type { CrossProjectEdge } from "~/lib/types";

// Cytoscape REAL sem tela: o que muda no mapa vivo quando chegam dados novos.

const edge = (from: string, to: string, path = "a.md"): CrossProjectEdge => ({
  from_path: path,
  from_project: from,
  from_workspace: "ws",
  to_path: "b.md",
  to_project: to,
  to_workspace: "ws",
});

function map(edges: CrossProjectEdge[]) {
  const cy = cytoscape({ elements: toCytoscapeElements(layout(edges)), headless: true, styleEnabled: true });
  cy.nodes().forEach((node, index) => void node.position({ x: 1000 + index * 37, y: 500 - index * 53 }));
  cy.zoom(0.777);
  cy.pan({ x: 12, y: 34 });
  return cy;
}
const positions = (cy: cytoscape.Core) =>
  Object.fromEntries(cy.nodes().map((node) => [node.id(), { ...node.position() }]));

describe("[F3] syncGraphElements", () => {
  it("adds a project beside its neighbour and keeps zoom, pan, positions and selection", () => {
    const cy = map([edge("a", "b"), edge("b", "c")]);
    const before = positions(cy);
    const live = cy.getElementById("ws/a");
    live.select();
    syncGraphElements(cy, layout([edge("a", "b"), edge("b", "c"), edge("c", "new"), edge("new", "newer")]));
    const after = positions(cy);
    expect(after).toMatchObject(before);
    expect(Object.keys(after).sort()).toEqual(["ws/a", "ws/b", "ws/c", "ws/new", "ws/newer"]);
    expect(cy.edges()).toHaveLength(4);
    expect(cy.zoom()).toBe(0.777);
    expect(cy.pan()).toEqual({ x: 12, y: 34 });
    expect(live.inside() && live.selected()).toBe(true);
    const spots = Object.values(after);
    for (const added of [after["ws/new"]!, after["ws/newer"]!]) {
      const overlaps = spots.filter(
        (spot) => spot !== added && Math.abs(spot.x - added.x) < 320 && Math.abs(spot.y - added.y) < 60,
      );
      expect(overlaps).toEqual([]);
    }
    expect(Math.hypot(after["ws/new"]!.x - before["ws/c"]!.x, after["ws/new"]!.y - before["ws/c"]!.y)).toBeLessThan(1100);
  });

  it("removes only what is gone and updates the weight of a link that stays", () => {
    const cy = map([edge("a", "b"), edge("b", "c")]);
    const before = positions(cy);
    syncGraphElements(cy, layout([edge("a", "b"), edge("a", "b", "z.md")]));
    expect(positions(cy)).toEqual({ "ws/a": before["ws/a"], "ws/b": before["ws/b"] });
    expect(cy.edges()).toHaveLength(1);
    expect(cy.edges()[0]!.data()).toMatchObject({ edgeWidth: 3, label: "2", weight: 2 });
  });
});
