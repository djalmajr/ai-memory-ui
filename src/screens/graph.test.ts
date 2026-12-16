import { afterEach, describe, expect, it, vi } from "vitest";

import type { CrossProjectEdge } from "~/lib/types";

import {
  MAX_ZOOM,
  MIN_ZOOM,
  buildCytoscapeOptions,
  buildGraphStyle,
  layout,
  nodeBoxSize,
  onGraphWheel,
  readGraphTokens,
  runGraphLayout,
  toCytoscapeColor,
  toCytoscapeElements,
  wrapNodeKey,
} from "./graph";

// Canvas 2D falso: guarda o `fillStyle` aceito (desconhecido é ignorado, como
// no canvas real) e devolve o pixel associado — é o navegador quem converte
// oklch→rgb pintando, aqui só provamos a fiação e a leitura do pixel.
const PAINTED: Record<string, [number, number, number, number]> = {
  "oklch(0.5 0.1 40)": [128, 64, 32, 255],
  "oklch(0.553 0.195 27.5)": [200, 40, 30, 128],
  "oklch(0.966 0.005 106.5)": [245, 245, 240, 255],
  "rgba(1, 2, 3, 0.5)": [1, 2, 3, 128],
};

function mockCanvas2d() {
  let current = "";
  const ctx = {
    set fillStyle(value: string) {
      if (value in PAINTED) current = value;
    },
    get fillStyle() {
      return current;
    },
    fillRect() {},
    getImageData() {
      return { data: new Uint8ClampedArray(PAINTED[current] ?? [0, 0, 0, 255]) };
    },
  };
  return vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
}

afterEach(() => {
  vi.restoreAllMocks();
});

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

  // F6: sem posições espaçadas o `preset` do construtor nasce com tudo na
  // origem e o primeiro render volta a emitir `invalid endpoints`.
  it("gives nodes spaced preset positions on a grid", () => {
    const model = layout([
      edge("ws", "alpha", "ws", "beta"),
      edge("ws", "beta", "ws", "gamma"),
      edge("ws", "gamma", "ws", "delta"),
    ]);
    const nodes = toCytoscapeElements(model).filter((el) => !el.data?.source);
    expect(nodes.map((n) => n.position)).toEqual([
      { x: 0, y: 0 },
      { x: 400, y: 0 },
      { x: 800, y: 0 },
      { x: 1200, y: 0 },
    ]);
  });

  // F7: chave longa sem espaços entra no rótulo já quebrada em linhas
  // explícitas ≤44 e a caixa (310×68) acompanha as 3 linhas desenhadas.
  it("breaks a long spaceless key into explicit label lines that fit the box", () => {
    const model = layout([
      edge(
        "a-very-long-workspace-name-that-keeps-going",
        "and-a-very-long-project-name-too-for-the-map",
        "ws",
        "short",
      ),
    ]);
    const nodes = toCytoscapeElements(model).filter((el) => !el.data?.source);
    const longNode = nodes.find(
      (n) => n.data?.id === "a-very-long-workspace-name-that-keeps-going/and-a-very-long-project-name-too-for-the-map",
    )!;
    expect(String(longNode.data?.label)).toBe(
      "a-very-long-workspace-name-that-keeps-going/\nand-a-very-long-project-name-too-for-the-map\n1 out · 0 in",
    );
    expect(longNode.data?.nodeWidth).toBe(310);
    expect(longNode.data?.nodeHeight).toBe(68);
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

describe("toCytoscapeColor", () => {
  it("converts an oklch token to rgb() from the painted pixel", () => {
    mockCanvas2d();
    expect(toCytoscapeColor("oklch(0.5 0.1 40)")).toBe("rgb(128, 64, 32)");
  });

  it("converts a translucent color to rgba() with the painted alpha", () => {
    mockCanvas2d();
    expect(toCytoscapeColor("oklch(0.553 0.195 27.5)")).toBe("rgba(200, 40, 30, 0.502)");
  });

  it("passes hex and rgb() through without touching the canvas", () => {
    const getContext = mockCanvas2d();
    expect(toCytoscapeColor("#a1b2c3")).toBe("#a1b2c3");
    expect(toCytoscapeColor("rgb(1, 2, 3)")).toBe("rgb(1, 2, 3)");
    expect(getContext).not.toHaveBeenCalled();
  });

  it("returns the original color when the paint does not take (invalid color)", () => {
    mockCanvas2d();
    expect(toCytoscapeColor("not-a-color")).toBe("not-a-color");
  });

  it("returns the original color when there is no 2D context (jsdom)", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    expect(toCytoscapeColor("oklch(0.5 0.1 40)")).toBe("oklch(0.5 0.1 40)");
  });
});

describe("nodeBoxSize", () => {
  it("sizes the box from the longest label line and grows height per line", () => {
    expect(nodeBoxSize("ws/a\n1 out · 0 in")).toEqual({ height: 52, width: 110 });
    const wide = nodeBoxSize("djalmajr/ai-memory-ui-self-service\n1 out · 0 in");
    expect(wide.width).toBeGreaterThan(110);
    expect(wide.height).toBe(52);
    expect(nodeBoxSize(`${"x".repeat(80)}\nline two\nline three`).width).toBe(320);
    expect(nodeBoxSize("a\nb\nc").height).toBe(68);
    // F4: a linha de 80 chars quebra em 2 visuais (296px) — altura para 4 linhas.
    expect(nodeBoxSize(`${"x".repeat(80)}\nline two\nline three`).height).toBe(84);
    // Linha única longa acima da largura da caixa também conta a quebra.
    expect(nodeBoxSize("x".repeat(50)).height).toBe(52);
  });

  it("node elements carry the box as data for data(nodeWidth)/data(nodeHeight)", () => {
    const model = layout([edge("ws", "short", "ws", "a-very-long-project-name")]);
    const nodes = toCytoscapeElements(model).filter((el) => !el.data?.source);
    const boxOf = (id: string) => nodes.find((n) => n.data?.id === id)!.data!;
    expect(boxOf("ws/short").nodeWidth).toBe(110);
    expect(Number(boxOf("ws/a-very-long-project-name").nodeWidth)).toBeGreaterThan(110);
    expect(boxOf("ws/short").nodeHeight).toBe(52);
  });
});

describe("wrapNodeKey", () => {
  it("leaves a short key on one line", () => {
    expect(wrapNodeKey("centralit/demo-grafo-01")).toEqual(["centralit/demo-grafo-01"]);
    expect(wrapNodeKey("ws/a")).toEqual(["ws/a"]);
  });

  // F7: empacota depois de `/` e `-` quando possível — a chave de 88 chars
  // da revisão vira duas linhas de 44, a primeira terminando na `/`.
  it("breaks after `/` and `-` into lines of at most 44 chars", () => {
    const key = "a-very-long-workspace-name-that-keeps-going/and-a-very-long-project-name-too-for-the-map";
    const lines = wrapNodeKey(key);
    expect(lines).toEqual([
      "a-very-long-workspace-name-that-keeps-going/",
      "and-a-very-long-project-name-too-for-the-map",
    ]);
    expect(lines.every((line) => line.length <= 44)).toBe(true);
    expect(lines.join("")).toBe(key);
    // Chave de 45 chars com `/` na posição 44: quebra logo depois dela.
    expect(wrapNodeKey(`${"a".repeat(43)}/b`)).toEqual([`${"a".repeat(43)}/`, "b"]);
  });

  it("hard-breaks a spaceless stretch longer than 44 as a fallback", () => {
    const lines = wrapNodeKey("y".repeat(90));
    expect(lines.map((line) => line.length)).toEqual([44, 44, 2]);
    expect(lines.join("")).toBe("y".repeat(90));
    // Trecho longo antes da `/`: quebra dura de 44 e o resto empacota com o fim.
    expect(wrapNodeKey(`${"x".repeat(50)}/short`)).toEqual(["x".repeat(44), `${"x".repeat(6)}/short`]);
  });
});

describe("buildCytoscapeOptions", () => {
  it("disables user zoom (plain wheel scrolls the page) and clamps programmatic zoom", () => {
    const container = document.createElement("div");
    const options = buildCytoscapeOptions({ container, elements: [], style: [] });

    expect(options.userZoomingEnabled).toBe(false);
    expect(options.zoomingEnabled).toBe(true);
    expect(options.minZoom).toBe(MIN_ZOOM);
    expect(options.maxZoom).toBe(MAX_ZOOM);
    expect(options.userPanningEnabled).toBe(true);
    expect(options.boxSelectionEnabled).toBe(false);
    // F6: `preset` impede o grid síncrono do construtor no primeiro frame.
    expect(options.layout).toEqual({ name: "preset" });
  });
});

describe("runGraphLayout", () => {
  it("fits only on layoutstop, and only while the instance is live", () => {
    let stop: (() => void) | null = null;
    const run = vi.fn();
    const fit = vi.fn();
    const cy = {
      fit,
      layout: vi.fn(() => ({
        on: (_event: string, cb: () => void) => {
          stop = cb;
        },
        run,
      })),
    };
    runGraphLayout(cy as unknown as Parameters<typeof runGraphLayout>[0], "fcose", () => true);
    expect(cy.layout).toHaveBeenCalledWith(
      expect.objectContaining({ animate: false, name: "fcose", padding: 24 }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(fit).not.toHaveBeenCalled();
    stop!();
    expect(fit).toHaveBeenCalledWith(undefined, 24);

    let stopDead: (() => void) | null = null;
    const fitDead = vi.fn();
    const cyDead = {
      fit: fitDead,
      layout: () => ({
        on: (_event: string, cb: () => void) => {
          stopDead = cb;
        },
        run: vi.fn(),
      }),
    };
    runGraphLayout(cyDead as unknown as Parameters<typeof runGraphLayout>[0], "fcose", () => false);
    stopDead!();
    expect(fitDead).not.toHaveBeenCalled();
  });

  it("F3: a layoutstop of a superseded layout on the same instance does not fit", () => {
    const stops: Array<() => void> = [];
    const fit = vi.fn();
    const cy = {
      fit,
      layout: vi.fn(() => ({
        on: (_event: string, cb: () => void) => {
          stops.push(cb);
        },
        run: vi.fn(),
      })),
    };
    const asCore = cy as unknown as Parameters<typeof runGraphLayout>[0];
    // Predicado do caminho de troca de modelo: verdade para os dois layouts.
    runGraphLayout(asCore, "fcose", () => true);
    runGraphLayout(asCore, "fcose", () => true);
    stops[0]!();
    expect(fit).not.toHaveBeenCalled();
    stops[1]!();
    expect(fit).toHaveBeenCalledTimes(1);
    expect(fit).toHaveBeenCalledWith(undefined, 24);
  });
});

describe("buildGraphStyle / readGraphTokens", () => {
  it("curves bidirectional pairs, draws the arrow and the weight, and sizes by data(edgeWidth)", () => {
    const style = buildGraphStyle({
      accent: "ACCENT",
      accentForeground: "ACCENT_FG",
      background: "BG",
      fontFamily: "FONT",
      foreground: "FG",
      mutedForeground: "MUTED_FG",
      primary: "PRIMARY",
      ring: "RING",
    });
    const edgeStyle = style.find((s) => s.selector === "edge")! as unknown as {
      css: Record<string, unknown>;
    };
    expect(edgeStyle.css).toMatchObject({
      // F1: sem `color` o Cytoscape usa preto — invisível sobre o fundo escuro.
      color: "FG",
      "curve-style": "bezier",
      "font-family": "FONT",
      label: "data(label)",
      "target-arrow-shape": "triangle",
      "text-background-color": "BG",
      "text-outline-color": "BG",
      width: "data(edgeWidth)",
    });
    const nodeStyle = style.find((s) => s.selector === "node")! as unknown as {
      css: Record<string, unknown>;
    };
    expect(nodeStyle.css).toMatchObject({
      "background-color": "ACCENT",
      "border-color": "PRIMARY",
      "font-family": "FONT",
      height: "data(nodeHeight)",
      label: "data(label)",
      width: "data(nodeWidth)",
    });
  });

  it("reads the theme CSS variables and converts them (var or fallback) to rgb()", () => {
    mockCanvas2d();
    const host = document.createElement("div");
    host.style.setProperty("--primary", "oklch(0.5 0.1 40)");
    const tokens = readGraphTokens(host);
    expect(tokens.primary).toBe("rgb(128, 64, 32)");
    expect(tokens.accent).toBe("rgb(245, 245, 240)");
  });

  it("node and edge labels use the product font family from --font-sans, with the DESIGN.md fallback", () => {
    const bare = document.createElement("div");
    const fallbackTokens = readGraphTokens(bare);
    expect(fallbackTokens.fontFamily).toBe("Noto Sans Variable, sans-serif");
    for (const selector of ["node", "edge"]) {
      const block = buildGraphStyle(fallbackTokens).find((s) => s.selector === selector)! as unknown as {
        css: Record<string, unknown>;
      };
      expect(block.css["font-family"]).toBe("Noto Sans Variable, sans-serif");
    }

    const host = document.createElement("div");
    host.style.setProperty("--font-sans", "'Custom Sans', sans-serif");
    const tokens = readGraphTokens(host);
    expect(tokens.fontFamily).toBe("'Custom Sans', sans-serif");
    for (const selector of ["node", "edge"]) {
      const block = buildGraphStyle(tokens).find((s) => s.selector === selector)! as unknown as {
        css: Record<string, unknown>;
      };
      // O Cytoscape rejeita família entre aspas; a folha sai sem aspas.
    expect(block.css["font-family"]).toBe("Custom Sans, sans-serif");
    }
  });
});

describe("onGraphWheel", () => {
  it("Ctrl/Cmd+wheel with deltaY === 0 only (horizontal scroll) does not zoom or preventDefault", () => {
    const host = document.createElement("div");
    const zoom = vi.fn(() => 1);
    const cy = { zoom } as unknown as Parameters<typeof onGraphWheel>[0];
    for (const init of [{ ctrlKey: true }, { metaKey: true }]) {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 120, deltaY: 0, ...init });
      Object.defineProperty(event, "currentTarget", { value: host });
      onGraphWheel(cy, event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(zoom).not.toHaveBeenCalled();
  });
});
