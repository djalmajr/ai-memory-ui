import { describe, expect, it } from "vitest";

import type { CrossProjectEdge } from "~/lib/types";

import { MAX_ZOOM, MIN_NODE_SPACING, MIN_ZOOM, fitViewBox, layout, panViewBox, zoomViewBox } from "./graph";

function edge(fromWs: string, fromProj: string, toWs: string, toProj: string): CrossProjectEdge {
  return {
    from_path: "notes/a.md",
    from_project: fromProj,
    from_workspace: fromWs,
    to_path: "notes/b.md",
    to_project: toProj,
    to_workspace: toWs,
  };
}

describe("graph layout", () => {
  // Regressão: a versão anterior agregava com `${from}${to}` e depois fazia
  // `k.split("")` — nomes multi-caractere viravam caracteres soltos e nenhum
  // link resolvia para um nó real.
  it("links reference real nodes for multi-character names", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
    ]);

    const keys = new Set(model.nodes.map((node) => node.key));
    expect(keys).toEqual(new Set(["djalmajr/infra", "zommehq/buntime"]));
    for (const link of model.links) {
      expect(keys).toContain(link.from);
      expect(keys).toContain(link.to);
    }
  });

  it("collapses page edges between the same projects into one weighted link", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
    ]);

    expect(model.links).toHaveLength(1);
    expect(model.links[0]).toMatchObject({ from: "djalmajr/infra", to: "zommehq/buntime", weight: 3 });
  });

  it("keeps opposite directions as separate links and counts degrees", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
    ]);

    expect(model.links).toHaveLength(2);
    const infra = model.nodes.find((node) => node.key === "djalmajr/infra")!;
    expect(infra.outbound).toBe(1);
    expect(infra.inbound).toBe(2);
  });

  it("keeps the drawing unchanged for up to 3 projects", () => {
    const model = layout([
      edge("ws", "alpha", "ws", "beta"),
      edge("ws", "beta", "ws", "gamma"),
    ]);
    expect(model.width).toBe(640);
    expect(model.height).toBe(300);
    expect(model.radius).toBe(74);
    // First key sorted (alpha) sits at the top of the circle, as before.
    expect(model.nodes[0]).toMatchObject({ key: "ws/alpha", x: 320, y: 300 / 2 - 74 });
  });

  it("grows the circle so neighbours keep the minimum spacing with 30 projects", () => {
    const edges = Array.from({ length: 30 }, (_, i) =>
      edge("ws", `p-${String(i).padStart(2, "0")}`, "ws", `p-${String((i + 1) % 30).padStart(2, "0")}`),
    );
    const model = layout(edges);
    expect(model.nodes).toHaveLength(30);
    expect(model.width).toBeGreaterThan(640);
    expect(model.height).toBeGreaterThan(560);
    let minDistance = Infinity;
    for (let i = 0; i < model.nodes.length; i++) {
      const a = model.nodes[i]!;
      const b = model.nodes[(i + 1) % model.nodes.length]!;
      minDistance = Math.min(minDistance, Math.hypot(b.x - a.x, b.y - a.y));
    }
    expect(minDistance).toBeGreaterThanOrEqual(MIN_NODE_SPACING - 1e-9);
  });
});

describe("graph zoom/pan viewBox", () => {
  it("fits the whole content by default", () => {
    expect(fitViewBox(640, 560)).toEqual({ x: 0, y: 0, width: 640, height: 560 });
  });

  it("clamps zoom between 0.25x and 4x", () => {
    const fit = fitViewBox(640, 560);
    const centre = { x: 320, y: 280 };
    const zoomedIn = zoomViewBox(fit, 100, centre, 640, 560);
    expect(640 / zoomedIn.width).toBe(MAX_ZOOM);
    const zoomedOut = zoomViewBox(fit, 0.001, centre, 640, 560);
    expect(640 / zoomedOut.width).toBe(MIN_ZOOM);
    // Zooming back in from the limit stays within the limit.
    const again = zoomViewBox(zoomedIn, 100, centre, 640, 560);
    expect(640 / again.width).toBe(MAX_ZOOM);
  });

  it("keeps the focal point under the cursor when zooming", () => {
    const fit = fitViewBox(640, 560);
    const focal = { x: 100, y: 120 };
    const zoomed = zoomViewBox(fit, 2, focal, 640, 560);
    expect((focal.x - zoomed.x) / zoomed.width).toBeCloseTo((focal.x - fit.x) / fit.width);
    expect((focal.y - zoomed.y) / zoomed.height).toBeCloseTo((focal.y - fit.y) / fit.height);
    expect(zoomed.width).toBe(320);
  });

  it("pans by shifting the viewBox origin", () => {
    expect(panViewBox(fitViewBox(640, 560), 40, -25)).toEqual({ height: 560, width: 640, x: 40, y: -25 });
  });
});
