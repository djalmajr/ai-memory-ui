import { afterEach, describe, expect, it, vi } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import type { CrossProjectEdge } from "~/lib/types";

import {
  MAX_ZOOM,
  MIN_ZOOM,
  buildCytoscapeOptions,
  buildGraphStyle,
  graphStatsText,
  layout,
  minimapBounds,
  minimapToCanvas,
  minimapToModel,
  minimapTransform,
  minimapViewportRect,
  nodeBoxSize,
  onGraphWheel,
  readGraphTokens,
  runGraphLayout,
  GRAPH_POPOVER_LIMIT,
  nodeNeighbours,
  projectHref,
  wheelZoomFactor,
  toCytoscapeColor,
  toCytoscapeElements,
  neighbourhoodClasses,
  HIGHLIGHT_CLASSES,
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

// jsdom 31 reescreveu o computed style: custom properties só resolvem no
// `getComputedStyle` de elementos ligados ao documento (o jsdom 29 resolvia
// desligados). Os testes de tokens ligam o host ao body; o afterEach limpa.
function attachedHost(): HTMLDivElement {
  const host = document.createElement("div");
  document.body.append(host);
  return host;
}

afterEach(() => {
  document.body.replaceChildren();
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

  it("keeps opposite directions as separate links", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
    ]);

    expect(model.links).toHaveLength(2);
    expect(model.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ from: "djalmajr/infra", to: "zommehq/buntime", weight: 1 }),
        expect.objectContaining({ from: "zommehq/buntime", to: "djalmajr/infra", weight: 2 }),
      ]),
    );
    expect(model.nodes.map((node) => node.key)).toEqual(["djalmajr/infra", "zommehq/buntime"]);
  });
});

describe("toCytoscapeElements", () => {
  it("marks every node pannable so a drag that starts on a node pans the view", () => {
    const model = layout([edge("ws", "a", "ws", "b")]);
    const nodes = toCytoscapeElements(model).filter((el) => !el.data?.source);
    expect(nodes.length).toBeGreaterThan(0);
    for (const node of nodes) expect(node.pannable).toBe(true);
  });

  it("emits one node per project labelled only with workspace/project", () => {
    const model = layout([
      edge("djalmajr", "infra", "zommehq", "buntime"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
      edge("zommehq", "buntime", "djalmajr", "infra"),
    ]);
    const elements = toCytoscapeElements(model);
    const nodes = elements.filter((el) => !el.data?.source);

    expect(nodes.map((n) => n.data?.id)).toEqual(["djalmajr/infra", "zommehq/buntime"]);
    expect(nodes[0]!.data).toMatchObject({
      project: "infra",
      workspace: "djalmajr",
    });
    // O grau saiu do rótulo (pin do Djalma, 16/12): só a chave.
    expect(nodes[0]!.data?.label).toBe("djalmajr/infra");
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
      "a-very-long-workspace-name-that-keeps-going/\nand-a-very-long-project-name-too-for-the-map",
    );
    expect(longNode.data?.nodeWidth).toBe(310);
    expect(longNode.data?.nodeHeight).toBe(52);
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
    expect(boxOf("ws/short").nodeHeight).toBe(44);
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
  it("disables built-in user zoom (onGraphWheel handles every wheel over the canvas) and clamps programmatic zoom", () => {
    const container = document.createElement("div");
    const options = buildCytoscapeOptions({ container, elements: [], style: [] });

    expect(options.userZoomingEnabled).toBe(false);
    expect(options.zoomingEnabled).toBe(true);
    expect(options.minZoom).toBe(MIN_ZOOM);
    expect(options.maxZoom).toBe(MAX_ZOOM);
    expect(options.userPanningEnabled).toBe(true);
    // O destaque da tabela usa select() programático; com autounselectify os
    // elementos nascem não-selecionáveis e o select() vira no-op.
    expect(options.autounselectify).toBe(false);
    // Nós não se arrastam: arrastar sobre um nó move a vista.
    expect(options.autoungrabify).toBe(true);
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
      successForeground: "SUCCESS_FG",
    });
    const edgeStyle = style.find((s) => s.selector === "edge")! as unknown as {
      css: Record<string, unknown>;
    };
    // Destaque do nó selecionado: sai em primária, entra em verde, resto esmaece.
    const byKey = (sel: string) =>
      (style.find((s) => s.selector === sel) as unknown as { css: Record<string, unknown> } | undefined)?.css;
    expect(byKey("edge.graph-out")).toMatchObject({ "line-color": "PRIMARY", "target-arrow-color": "PRIMARY" });
    expect(byKey("edge.graph-in")).toMatchObject({ "line-color": "SUCCESS_FG", "target-arrow-color": "SUCCESS_FG" });
    expect(byKey(".graph-faded")).toMatchObject({ opacity: 0.2 });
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

  it("core has no tap indicator circle and nodes have no press overlay (pin 7)", () => {
    const style = buildGraphStyle({
      accent: "ACCENT",
      accentForeground: "ACCENT_FG",
      background: "BG",
      fontFamily: "FONT",
      foreground: "FG",
      mutedForeground: "MUTED_FG",
      primary: "PRIMARY",
      ring: "RING",
      successForeground: "SUCCESS_FG",
    });
    const core = style.find((s) => s.selector === "core")! as unknown as { css: Record<string, unknown> };
    expect(core.css["active-bg-opacity"]).toBe(0);
    const node = style.find((s) => s.selector === "node")! as unknown as { css: Record<string, unknown> };
    expect(node.css["overlay-opacity"]).toBe(0);
  });

  it("reads the theme CSS variables and converts them (var or fallback) to rgb()", () => {
    mockCanvas2d();
    const host = attachedHost();
    host.style.setProperty("--primary", "oklch(0.5 0.1 40)");
    const tokens = readGraphTokens(host);
    expect(tokens.primary).toBe("rgb(128, 64, 32)");
    expect(tokens.accent).toBe("rgb(245, 245, 240)");
  });

  it("outgoing highlight reads --primary in light and the lighter --sidebar-primary in dark", () => {
    mockCanvas2d();
    const light = attachedHost();
    light.style.setProperty("--primary", "oklch(0.5 0.1 40)");
    light.style.setProperty("--sidebar-primary", "oklch(0.553 0.195 27.5)");
    expect(readGraphTokens(light).outgoing).toBe("rgb(128, 64, 32)");
    const dark = attachedHost();
    dark.className = "dark";
    const host = document.createElement("div");
    dark.append(host);
    host.style.setProperty("--primary", "oklch(0.5 0.1 40)");
    host.style.setProperty("--sidebar-primary", "oklch(0.553 0.195 27.5)");
    const darkTokens = readGraphTokens(host);
    expect(darkTokens.outgoing).not.toBe("rgb(128, 64, 32)");
    const out = buildGraphStyle(darkTokens).find((s) => s.selector === "edge.graph-out") as unknown as {
      css: Record<string, unknown>;
    };
    expect(out.css["line-color"]).toBe(darkTokens.outgoing);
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

    const host = attachedHost();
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
  it("plain wheel zooms at the cursor and prevents the page scroll", () => {
    const host = document.createElement("div");
    const zoom = vi.fn(() => 1);
    const cy = { zoom } as unknown as Parameters<typeof onGraphWheel>[0];
    const up = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120, clientX: 30, clientY: 40 });
    Object.defineProperty(up, "currentTarget", { value: host });
    onGraphWheel(cy, up);
    expect(up.defaultPrevented).toBe(true);
    expect(zoom).toHaveBeenCalledWith({ level: Math.exp(0.18), renderedPosition: { x: 30, y: 40 } });
    const down = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 30, clientY: 40 });
    Object.defineProperty(down, "currentTarget", { value: host });
    onGraphWheel(cy, down);
    expect(zoom).toHaveBeenLastCalledWith({ level: Math.exp(-0.18), renderedPosition: { x: 30, y: 40 } });
  });

  // F2 da revisão: o fator é proporcional ao delta, não um passo fixo por
  // evento — um trackpad/pinça emite rajadas de `deltaY=-1` que, com o
  // passo fixo de 1,2, levavam o zoom ao clamp em poucos eventos.
  it("F2: wheel factor scales with delta magnitude and normalizes deltaMode", () => {
    expect(wheelZoomFactor(-1, 0)).toBeCloseTo(Math.exp(0.0015));
    expect(wheelZoomFactor(-1, 0)).toBeLessThan(1.05);
    expect(wheelZoomFactor(-120, 0)).toBeCloseTo(Math.exp(0.18));
    expect(wheelZoomFactor(-120, 0)).toBeGreaterThan(1.15);
    expect(wheelZoomFactor(-120, 0)).toBeLessThan(1.25);
    expect(wheelZoomFactor(120, 0)).toBeCloseTo(Math.exp(-0.18));
    // deltaMode 1 = linhas (1 linha ≈ 33px), 2 = páginas (≈400px).
    expect(wheelZoomFactor(-1, 1)).toBeCloseTo(Math.exp(33 * 0.0015));
    expect(wheelZoomFactor(-1, 2)).toBeCloseTo(Math.exp(400 * 0.0015));
  });

  it("F2: a -1 wheel event through onGraphWheel barely moves the zoom, and the clamp holds", () => {
    const host = document.createElement("div");
    const zoom = vi.fn((arg?: unknown) => (typeof arg === "object" && arg !== null ? (arg as { level: number }).level : 1));
    const cy = { zoom } as unknown as Parameters<typeof onGraphWheel>[0];
    const tiny = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -1, clientX: 30, clientY: 40 });
    Object.defineProperty(tiny, "currentTarget", { value: host });
    onGraphWheel(cy, tiny);
    const tinyLevel = (zoom.mock.calls.at(-1)![0] as { level: number }).level;
    expect(tinyLevel).toBeGreaterThan(1);
    expect(tinyLevel).toBeLessThan(1.05);

    const nearMax = vi.fn(() => 3.9);
    const cyMax = { zoom: nearMax } as unknown as Parameters<typeof onGraphWheel>[0];
    const upBig = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -120, clientX: 30, clientY: 40 });
    Object.defineProperty(upBig, "currentTarget", { value: host });
    onGraphWheel(cyMax, upBig);
    expect(nearMax).toHaveBeenCalledWith(expect.objectContaining({ level: MAX_ZOOM }));

    const nearMin = vi.fn(() => 0.26);
    const cyMin = { zoom: nearMin } as unknown as Parameters<typeof onGraphWheel>[0];
    const downBig = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 120, clientX: 30, clientY: 40 });
    Object.defineProperty(downBig, "currentTarget", { value: host });
    onGraphWheel(cyMin, downBig);
    expect(nearMin).toHaveBeenCalledWith(expect.objectContaining({ level: MIN_ZOOM }));
  });

  it("Ctrl/Cmd+wheel with deltaY === 0 only (horizontal scroll) does not zoom or preventDefault", () => {
    const host = document.createElement("div");
    const zoom = vi.fn(() => 1);
    const cy = { zoom } as unknown as Parameters<typeof onGraphWheel>[0];
    for (const init of [{ ctrlKey: true }, { metaKey: true }, {}]) {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 120, deltaY: 0, ...init });
      Object.defineProperty(event, "currentTarget", { value: host });
      onGraphWheel(cy, event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(zoom).not.toHaveBeenCalled();
  });
});

describe("graphStatsText", () => {
  it("agrees both nouns in number (en default locale)", () => {
    expect(graphStatsText(18, 21)).toBe("18 projects · 21 links");
    expect(graphStatsText(1, 2)).toBe("1 project · 2 links");
    expect(graphStatsText(2, 1)).toBe("2 projects · 1 link");
    expect(graphStatsText(1, 1)).toBe("1 project · 1 link");
  });
});

describe("nodeNeighbours (popover do nó)", () => {
  it("separa saídas e entradas, cada lado por peso desc. e chave asc. no empate", () => {
    const model = layout([
      edge("ws", "alpha", "ws", "beta"),
      edge("ws", "alpha", "ws", "beta"),
      edge("ws", "alpha", "ws", "gamma"),
      edge("ws", "delta", "ws", "alpha"),
      edge("ws", "delta", "ws", "alpha"),
      edge("ws", "delta", "ws", "alpha"),
      edge("ws", "gamma", "ws", "alpha"),
    ]);
    const { incoming, outgoing } = nodeNeighbours(model, "ws/alpha");
    expect(outgoing).toEqual([
      { from: "ws/alpha", to: "ws/beta", weight: 2 },
      { from: "ws/alpha", to: "ws/gamma", weight: 1 },
    ]);
    expect(incoming).toEqual([
      { from: "ws/delta", to: "ws/alpha", weight: 3 },
      { from: "ws/gamma", to: "ws/alpha", weight: 1 },
    ]);
    expect(GRAPH_POPOVER_LIMIT).toBe(8);
  });

  it("nó sem ligações devolve os dois lados vazios", () => {
    const model = layout([edge("ws", "alpha", "ws", "beta")]);
    expect(nodeNeighbours(model, "ws/isolated")).toEqual({ incoming: [], outgoing: [] });
  });
});

describe("minimap geometry", () => {
  const items = [
    { height: 50, width: 100, x: 0, y: 0 },
    { height: 50, width: 100, x: 200, y: 100 },
  ];

  it("bounds cover every node box", () => {
    expect(minimapBounds(items)).toEqual({ maxX: 250, maxY: 125, minX: -50, minY: -25 });
    expect(minimapBounds([])).toBeNull();
  });

  it("transform fits the bounds inside the minimap with padding and centres the slack", () => {
    const bounds = minimapBounds(items)!;
    const tr = minimapTransform(bounds, 160, 112, 10);
    expect(tr.scale).toBeCloseTo(140 / 300);
    // content 300x150 -> 140x70 px; slack vertical (92-70)/2 = 11 below the padding.
    expect(minimapToCanvas(tr, { x: -50, y: -25 }).x).toBeCloseTo(10);
    expect(minimapToCanvas(tr, { x: -50, y: -25 }).y).toBeCloseTo(21);
    expect(minimapToCanvas(tr, { x: 250, y: 125 }).x).toBeCloseTo(150);
    expect(minimapToCanvas(tr, { x: 250, y: 125 }).y).toBeCloseTo(91);
  });

  it("canvas -> model is the inverse of model -> canvas", () => {
    const tr = minimapTransform(minimapBounds(items)!, 160, 112, 10);
    const model = { x: 137, y: 42 };
    const back = minimapToModel(tr, minimapToCanvas(tr, model));
    expect(back.x).toBeCloseTo(model.x);
    expect(back.y).toBeCloseTo(model.y);
  });

  it("viewport rect maps the visible extent through the same transform", () => {
    const tr = minimapTransform(minimapBounds(items)!, 160, 112, 10);
    const rect = minimapViewportRect(tr, { x1: -50, x2: 250, y1: -25, y2: 125 });
    expect(rect.x).toBeCloseTo(10);
    expect(rect.y).toBeCloseTo(21);
    expect(rect.width).toBeCloseTo(140);
    expect(rect.height).toBeCloseTo(70);
  });

  it("a degenerate single-point bounds still yields a finite scale", () => {
    const tr = minimapTransform({ maxX: 5, maxY: 5, minX: 5, minY: 5 }, 160, 112, 10);
    expect(Number.isFinite(tr.scale)).toBe(true);
    expect(Number.isFinite(minimapToModel(tr, { x: 80, y: 56 }).x)).toBe(true);
  });
});


describe("neighbourhoodClasses", () => {
  it("marks out and in edges, the node and its neighbours, and leaves the rest out", () => {
    const model = layout([
      edge("ws", "a", "ws", "b"),
      edge("ws", "c", "ws", "a"),
      edge("ws", "d", "ws", "a"),
      edge("ws", "b", "ws", "c"),
    ]);
    const ids = new Map(toCytoscapeElements(model).filter((el) => el.data?.source).map((el) => [`${el.data!.source}>${el.data!.target}`, String(el.data!.id)]));
    const classes = neighbourhoodClasses(model, "ws/a");
    expect(classes.get(ids.get("ws/a>ws/b")!)).toBe("graph-out");
    expect(classes.get(ids.get("ws/c>ws/a")!)).toBe("graph-in");
    expect(classes.get(ids.get("ws/d>ws/a")!)).toBe("graph-in");
    expect(classes.has(ids.get("ws/b>ws/c")!)).toBe(false);
    for (const key of ["ws/a", "ws/b", "ws/c", "ws/d"]) expect(classes.get(key)).toBe("graph-near");
  });

  it("HIGHLIGHT_CLASSES lists every class the highlight can apply, so clearing removes them all", () => {
    expect(HIGHLIGHT_CLASSES.split(" ").sort()).toEqual(["graph-faded", "graph-in", "graph-near", "graph-out"]);
  });
});

// --- projectHref (issue #24) ---------------------------------------------------

// O href do popover vai cru ao navegador em Ctrl/⌘/clique do meio: workspace
// e project precisam ir por encodeURIComponent (podem conter #, ?, %, / e
// unicode). Função pura exportada de graph.tsx; o clique simples continua
// passando por onOpenProject e não muda.

const projectNameGen = gen.oneOf(
  gen.constantFrom(
    "",
    "#",
    "?",
    "%",
    "a#b",
    "p?q",
    "100%",
    "a/b",
    "a b",
    "gráfico",
    "ação",
    "+&=",
    "..",
    "ws#1",
    "proj?x=2",
    "%25",
    "中文",
    "a%2Fb",
    "x/y#z?w%v",
    "aspas \" e ' e \\",
  ),
  gen.string({ minLength: 0, maxLength: 8, charset: "ascii_printable" }),
);

describe("projectHref (issue #24)", () => {
  it("nomes simples: mesmo href de antes; basepath normalizado (só tira barra final)", () => {
    expect(projectHref("/", "ai-memory", "ui")).toBe("/s/ai-memory/ui");
    expect(projectHref("/web/", "ai-memory", "ui")).toBe("/web/s/ai-memory/ui");
    expect(projectHref("/web", "ai-memory", "ui")).toBe("/web/s/ai-memory/ui");
    expect(projectHref("/app", "ws", "p")).toBe("/app/s/ws/p");
  });

  it("encodeia workspace/project com #, ?, %, /, espaço e unicode", () => {
    expect(projectHref("/", "ws#1", "proj?x")).toBe("/s/ws%231/proj%3Fx");
    expect(projectHref("/", "ws%20", "50%")).toBe("/s/ws%2520/50%25");
    expect(projectHref("/", "a/b", "c d")).toBe("/s/a%2Fb/c%20d");
    expect(projectHref("/", "gráfico", "ação")).toBe("/s/gr%C3%A1fico/a%C3%A7%C3%A3o");
  });

  propTest(
    "projectHref: round-trip — decode devolve o nome original, sem # ou ? crus no href",
    { seed: 20261217 },
    property(projectNameGen, projectNameGen, (workspace, project) => {
      const href = projectHref("/web/", workspace, project);
      const [base, rest] = href.split("/s/");
      expect(base).toBe("/web");
      const segments = rest.split("/");
      expect(segments).toHaveLength(2);
      expect(rest).not.toMatch(/[?#]/);
      expect(decodeURIComponent(segments[0]!)).toBe(workspace);
      expect(decodeURIComponent(segments[1]!)).toBe(project);
    }),
  );
});
