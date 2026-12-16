import { describe, expect, it } from "vitest";

import type { CrossProjectEdge } from "~/lib/types";

import {
  MAX_ZOOM,
  MIN_ZOOM,
  buildCytoscapeOptions,
  buildGraphStyle,
  layout,
  readGraphTokens,
  toCytoscapeElements,
} from "./graph";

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
});

describe("toCytoscapeElements", () => {
  it("emits one node per project labelled workspace/project plus degree", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
    ]);
    const elements = toCytoscapeElements(model);
    const nodes = elements.filter((el) => !el.data?.source);

    expect(nodes.map((n) => n.data?.id)).toEqual(["djalmajr/infra", "zommehq/buntime"]);
    expect(nodes[0]!.data).toMatchObject({
      inbound: 2,
      outbound: 1,
      project: "infra",
      workspace: "djalmajr",
    });
    expect(String(nodes[0]!.data?.label)).toContain("djalmajr/infra");
    expect(String(nodes[0]!.data?.label)).toContain("1 out · 2 in");
  });

  it("emits one directed edge per pair carrying the weight as label and capped width", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
    ]);
    const elements = toCytoscapeElements(model);
    const edges = elements.filter((el) => el.data?.source);

    expect(edges).toHaveLength(2);
    expect(edges[0]!.data).toMatchObject({
      edgeWidth: 6,
      label: "7",
      source: "djalmajr/infra",
      target: "zommehq/buntime",
      weight: 7,
    });
    expect(edges[1]!.data).toMatchObject({ label: "1", source: "zommehq/buntime", weight: 1 });
  });
});

describe("buildCytoscapeOptions", () => {
  it("disables user zoom (plain wheel scrolls the page) and clamps programmatic zoom", () => {
    const container = document.createElement("div");
    const options = buildCytoscapeOptions({ container, elements: [], layoutName: "fcose", style: [] });

    expect(options.userZoomingEnabled).toBe(false);
    expect(options.zoomingEnabled).toBe(true);
    expect(options.minZoom).toBe(MIN_ZOOM);
    expect(options.maxZoom).toBe(MAX_ZOOM);
    expect(options.userPanningEnabled).toBe(true);
    expect(options.boxSelectionEnabled).toBe(false);
    expect(options.layout).toMatchObject({ fit: true, name: "fcose" });
  });
});

describe("buildGraphStyle / readGraphTokens", () => {
  it("curves bidirectional pairs, draws the arrow and the weight, and sizes by data(edgeWidth)", () => {
    const style = buildGraphStyle({
      accent: "ACCENT",
      accentForeground: "ACCENT_FG",
      background: "BG",
      foreground: "FG",
      mutedForeground: "MUTED_FG",
      primary: "PRIMARY",
      ring: "RING",
    });
    const edgeStyle = style.find((s) => s.selector === "edge")! as unknown as {
      css: Record<string, unknown>;
    };
    expect(edgeStyle.css).toMatchObject({
      "curve-style": "bezier",
      label: "data(label)",
      "target-arrow-shape": "triangle",
      width: "data(edgeWidth)",
    });
    const nodeStyle = style.find((s) => s.selector === "node")! as unknown as {
      css: Record<string, unknown>;
    };
    expect(nodeStyle.css).toMatchObject({ "background-color": "ACCENT", "border-color": "PRIMARY" });
  });

  it("reads the theme CSS variables and falls back to the DESIGN.md light values", () => {
    const host = document.createElement("div");
    host.style.setProperty("--primary", "oklch(0.5 0.1 40)");
    const tokens = readGraphTokens(host);
    expect(tokens.primary).toBe("oklch(0.5 0.1 40)");
    expect(tokens.accent).toBe("oklch(0.966 0.005 106.5)");
  });
});
