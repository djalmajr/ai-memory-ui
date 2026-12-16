import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { switchLocale } from "~/lib/i18n";
import { setTheme } from "~/lib/theme";
import type { CrossProjectEdge } from "~/lib/types";

import { GraphMapView, layout } from "./graph";

// Cytoscape mockado: jsdom não tem canvas; o fake captura as opções, os
// handlers (tap/grab) e as chamadas de zoom/fit/destroy para afirmar a
// fiação sem provar o desenho.
const instances = vi.hoisted(() => [] as FakeCy[]);

// Portão do import do chunk: o primeiro import() só resolve quando o teste
// libera, para provar a guarda pós-unmount com o chunk pendente. `failCreate`
// simula a falha de carga e `onCreate` desmonta a tela durante o create().
const chunkGate = vi.hoisted(() => {
  let release: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    armed: true,
    createCalls: 0,
    failCreate: false,
    onCreate: null as null | (() => void),
    promise,
    release: () => release(),
  };
});

interface FakeCy {
  add: ReturnType<typeof vi.fn>;
  dataWrites: Array<{ id: string; key: string; value: unknown }>;
  currentElements: Array<{ data: Record<string, unknown> }>;
  destroy: ReturnType<typeof vi.fn>;
  elements: ReturnType<typeof vi.fn>;
  fit: ReturnType<typeof vi.fn>;
  handlers: Map<string, (event: unknown) => void>;
  labelWrites: Array<{ id: string; label: string }>;
  layout: ReturnType<typeof vi.fn>;
  layoutStop: (() => void) | null;
  level: number;
  on: ReturnType<typeof vi.fn>;
  options: Record<string, unknown>;
  resize: ReturnType<typeof vi.fn>;
  style: ReturnType<typeof vi.fn>;
  zoom: ReturnType<typeof vi.fn>;
}

vi.mock("cytoscape", async () => {
  if (chunkGate.armed) {
    chunkGate.armed = false;
    await chunkGate.promise;
  }
  const factory = vi.fn((options: Record<string, unknown>) => {
    chunkGate.createCalls += 1;
    if (chunkGate.failCreate) throw new Error("chunk load failed");
    chunkGate.onCreate?.();
    const handlers = new Map<string, (event: unknown) => void>();
    const inst: FakeCy = {
      add: vi.fn((els: Array<{ data: Record<string, unknown> }>) => {
        inst.currentElements.push(...els);
      }),
      currentElements: [...((options.elements as Array<{ data: Record<string, unknown> }>) ?? [])],
      dataWrites: [],
      destroy: vi.fn(),
      elements: vi.fn((selector?: string) => {
        const selected = () =>
          inst.currentElements.filter((el) => selector !== "node" || !el.data.source);
        return {
          forEach: (cb: (node: { data: ReturnType<typeof vi.fn>; id: () => string }) => void) => {
            for (const el of selected()) {
              cb({
                data: vi.fn((key: string, value: unknown) => {
                  inst.dataWrites.push({ id: String(el.data.id), key, value });
                  el.data[key] = value;
                  if (key === "label") inst.labelWrites.push({ id: String(el.data.id), label: String(value) });
                }),
                id: () => String(el.data.id),
              });
            }
          },
          remove: vi.fn(() => {
            const gone = new Set(selected());
            inst.currentElements = inst.currentElements.filter((el) => !gone.has(el));
          }),
        };
      }),
      fit: vi.fn(),
      handlers,
      labelWrites: [],
      layout: vi.fn(() => ({
        on: (_event: string, cb: () => void) => {
          inst.layoutStop = cb;
        },
        run: vi.fn(),
      })),
      layoutStop: null,
      level: 1,
      on: vi.fn((event: string, selector: string, handler: (e: unknown) => void) => {
        handlers.set(`${event}:${selector}`, handler);
      }),
      options,
      resize: vi.fn(),
      style: vi.fn(() => ({ update: vi.fn() })),
      zoom: vi.fn((arg?: number | { level: number }) => {
        if (typeof arg === "number") inst.level = arg;
        else if (arg) inst.level = arg.level;
        return inst.level;
      }),
    };
    instances.push(inst);
    return inst;
  });
  (factory as unknown as { use: ReturnType<typeof vi.fn> }).use = vi.fn();
  return { default: factory };
});

vi.mock("cytoscape-fcose", () => ({ default: vi.fn() }));

// O Link real exige o RouterProvider; aqui ele vira uma âncora para a rota
// de projeto, que é o comportamento que a lista focável precisa provar.
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: unknown; params: { project: string; workspace: string } }) => (
    <a href={`/s/${props.params.workspace}/${props.params.project}`}>{props.children as never}</a>
  ),
  useNavigate: () => vi.fn(),
}));

const tick = () => new Promise((r) => setTimeout(r, 0));
const ticks = async (n = 5) => {
  for (let i = 0; i < n; i++) await tick();
};

function edge(fromProj: string, toProj: string): CrossProjectEdge {
  return {
    from_path: "notes/a.md",
    from_project: fromProj,
    from_workspace: "ws",
    to_path: "notes/b.md",
    to_project: toProj,
    to_workspace: "ws",
  };
}

const model = () =>
  layout([edge("alpha", "beta"), edge("beta", "gamma"), edge("gamma", "alpha"), edge("alpha", "delta")]);
const modelA = () => layout([edge("alpha", "beta"), edge("beta", "gamma")]);
const modelB = () => layout([edge("alpha", "delta"), edge("delta", "gamma")]);

async function setup(onSelect = vi.fn()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  // Objeto fixo: o getter da prop reavalia a expressão a cada leitura, então
  // `model={model()}` trocaria a identidade a cada acesso e o ramo de
  // modelo do efeito entraria em toda rodada, mascarando tema/idioma.
  const fixed = model();
  const dispose = render(() => <GraphMapView model={fixed} onSelect={onSelect} />, host);
  // Drena os imports dinâmicos mockados e os efeitos assíncronos.
  await ticks();
  return { dispose, host, inst: instances.at(-1)!, onSelect };
}

async function setupReactive(initial: ReturnType<typeof modelA>) {
  const [m, setM] = createSignal(initial);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <GraphMapView model={m()} onSelect={vi.fn()} />, host);
  await ticks();
  return { dispose, host, inst: instances.at(-1)!, setM };
}

const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const frame = () => document.querySelector<HTMLElement>('[role="group"]')!;
// O host é o primeiro filho do quadro `h-96` (sem `absolute`: a posição
// dele é decidida pelo CSS do Cytoscape, não pela classe).
const canvasHost = () => frame().querySelector<HTMLElement>("div.h-96 > div")!;

// Canvas 2D falso (como em graph.test.ts): o pixel devolvido é o da cor
// pintada; cor fora do mapa é ignorada e a conversão devolve a original.
function mockCanvas2d() {
  const painted: Record<string, [number, number, number, number]> = {
    "oklch(0.5 0.1 40)": [128, 64, 32, 255],
    "rgba(1, 2, 3, 0.5)": [1, 2, 3, 128],
  };
  let current = "";
  const ctx = {
    set fillStyle(value: string) {
      if (value in painted) current = value;
    },
    get fillStyle() {
      return current;
    },
    fillRect() {},
    getImageData() {
      return { data: new Uint8ClampedArray(painted[current] ?? [0, 0, 0, 255]) };
    },
  };
  return vi
    .spyOn(HTMLCanvasElement.prototype, "getContext")
    .mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
}

afterEach(() => {
  document.body.innerHTML = "";
  instances.length = 0;
  chunkGate.failCreate = false;
  chunkGate.onCreate = null;
  setTheme("light");
  switchLocale("en");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GraphMapView with mocked cytoscape", () => {
  // Primeiro teste do arquivo: é ele que dispara o primeiro import() do
  // chunk, ainda preso no portão — o destino chega depois do unmount.
  it("chunk arriving after unmount creates no instance (post-unmount guard)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <GraphMapView model={model()} onSelect={vi.fn()} />, host);
    await ticks(3);
    expect(chunkGate.createCalls).toBe(0);
    dispose();
    chunkGate.release();
    await ticks();
    expect(chunkGate.createCalls).toBe(0);
    expect(instances).toHaveLength(0);
  });

  it("unmount during create destroys the just-created instance and never fits it", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let dispose: () => void = () => {};
    chunkGate.onCreate = () => dispose();
    dispose = render(() => <GraphMapView model={model()} onSelect={vi.fn()} />, host);
    await ticks();
    chunkGate.onCreate = null;
    const created = instances.at(-1)!;
    expect(created).toBeDefined();
    expect(created.destroy).toHaveBeenCalledTimes(1);
    expect(created.fit).not.toHaveBeenCalled();
    dispose();
  });

  it("creates the instance with user zoom disabled, zoom bounds and the fcose layout", async () => {
    const { dispose, inst } = await setup();
    expect(inst).toBeDefined();
    expect(inst.options.userZoomingEnabled).toBe(false);
    expect(inst.options.minZoom).toBe(0.25);
    expect(inst.options.maxZoom).toBe(4);
    // F6: `preset` impede o grid síncrono do construtor no primeiro frame.
    expect(inst.options.layout).toEqual({ name: "preset" });
    expect(inst.layout).toHaveBeenCalledWith(expect.objectContaining({ name: "fcose" }));
    const elements = inst.options.elements as Array<{ data: Record<string, unknown> }>;
    expect(elements.filter((el) => !el.data.source)).toHaveLength(4);
    expect(elements.filter((el) => el.data.source)).toHaveLength(4);
    // O fit só acontece quando o layout termina — antes disso as posições
    // ainda são as iniciais e o enquadramento sairia errado.
    expect(inst.fit).not.toHaveBeenCalled();
    inst.layoutStop!();
    expect(inst.fit).toHaveBeenCalledWith(undefined, 24);
    dispose();
  });

  it("a tap on a node navigates; a tap after dragging the node does not", async () => {
    const onSelect = vi.fn();
    const { dispose, inst } = await setup(onSelect);
    const target = (id: string, x: number, y: number) => ({
      target: { id: () => id, position: () => ({ x, y }) },
    });

    inst.handlers.get("tap:node")!(target("ws/alpha", 0, 0));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ key: "ws/alpha", project: "alpha", workspace: "ws" });

    inst.handlers.get("grab:node")!(target("ws/beta", 0, 0));
    inst.handlers.get("tap:node")!(target("ws/beta", 120, 0));
    expect(onSelect).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("buttons zoom and fit; keyboard on the frame does the same", async () => {
    const { dispose, inst } = await setup();

    button("Zoom in").click();
    await tick();
    expect(inst.zoom).toHaveBeenCalledWith(1.25);
    button("Zoom out").click();
    await tick();
    expect(inst.zoom).toHaveBeenCalledWith(1);

    Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Fit")!.click();
    await tick();
    expect(inst.fit).toHaveBeenCalled();

    inst.zoom.mockClear();
    frame().dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    expect(inst.zoom).toHaveBeenCalled();
    frame().dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true }));
    dispose();
  });

  it("plain wheel does not zoom (page scrolls); Ctrl+wheel zooms at the cursor", async () => {
    const { dispose, inst } = await setup();

    const plain = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100, clientX: 10, clientY: 10 });
    canvasHost().dispatchEvent(plain);
    expect(inst.zoom).not.toHaveBeenCalled();
    expect(plain.defaultPrevented).toBe(false);

    const ctrl = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -100,
      clientX: 10,
      clientY: 10,
    });
    canvasHost().dispatchEvent(ctrl);
    expect(ctrl.defaultPrevented).toBe(true);
    expect(inst.zoom).toHaveBeenCalledWith({ level: 1.2, renderedPosition: { x: 10, y: 10 } });
    dispose();
  });

  it("Ctrl+wheel with deltaY === 0 (horizontal only) does not zoom or preventDefault", async () => {
    const { dispose, inst } = await setup();
    const horizontal = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaX: 120,
      deltaY: 0,
      clientX: 10,
      clientY: 10,
    });
    canvasHost().dispatchEvent(horizontal);
    expect(inst.zoom).not.toHaveBeenCalled();
    expect(horizontal.defaultPrevented).toBe(false);
    dispose();
  });

  it("destroys the instance on unmount", async () => {
    const { dispose, inst } = await setup();
    dispose();
    await ticks();
    expect(inst.destroy).toHaveBeenCalledTimes(1);
  });

  it("the focusable project list navigates with Tab/Enter (real anchors to the project route)", async () => {
    const { dispose } = await setup();
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("ul a"));
    expect(links.map((a) => a.getAttribute("href"))).toContain("/s/ws/alpha");
    expect(links[0]!.textContent).toContain("ws/alpha");
    dispose();
  });

  it("theme change reapplies the style with freshly read tokens on the live instance", async () => {
    mockCanvas2d();
    const { dispose, inst } = await setup();
    inst.style.mockClear();
    canvasHost().style.setProperty("--primary", "oklch(0.5 0.1 40)");
    setTheme("dark");
    await ticks();
    expect(instances).toHaveLength(1);
    expect(inst.style).toHaveBeenCalledTimes(1);
    const styled = inst.style.mock.calls[0]![0] as Array<{ css: Record<string, unknown>; selector: string }>;
    // O token oklch sai convertido para rgb() antes de ir para o Cytoscape.
    expect(styled.find((s) => s.selector === "node")!.css["border-color"]).toBe("rgb(128, 64, 32)");
    dispose();
  });

  it("locale change rewrites the node degree labels in the new language", async () => {
    const { dispose, inst } = await setup();
    inst.labelWrites.length = 0;
    switchLocale("pt-BR");
    await ticks();
    expect(inst.labelWrites.length).toBeGreaterThan(0);
    expect(inst.labelWrites.some((w) => w.label.includes("de saída"))).toBe(true);
    expect(inst.labelWrites.every((w) => !w.label.includes(" out · "))).toBe(true);
    dispose();
  });

  it("F2: locale change recomputes nodeWidth/nodeHeight from the new label", async () => {
    const { dispose, inst } = await setup();
    // ws/alpha nasce em EN com caixa mínima (110×52: "2 out · 1 in").
    const initial = inst.currentElements.find((el) => el.data.id === "ws/alpha")!;
    expect(initial.data.nodeWidth).toBe(110);
    inst.dataWrites.length = 0;
    switchLocale("pt-BR");
    await ticks();
    const widthPt = inst.dataWrites.find((w) => w.id === "ws/alpha" && w.key === "nodeWidth");
    const heightPt = inst.dataWrites.find((w) => w.id === "ws/alpha" && w.key === "nodeHeight");
    // "2 de saída · 1 de entrada" (25 chars) exige 187px — a caixa EN (110) extravasaria.
    expect(widthPt?.value).toBe(187);
    expect(heightPt?.value).toBe(52);
    inst.dataWrites.length = 0;
    switchLocale("es");
    await ticks();
    const widthEs = inst.dataWrites.find((w) => w.id === "ws/alpha" && w.key === "nodeWidth");
    // Variante vizinha PT→ES: "2 de salida · 1 de entrada" (26 chars) exige 193px.
    expect(widthEs?.value).toBe(193);
    dispose();
  });

  // F7 no caminho de troca de idioma: o laço regrava rótulo E caixa a partir
  // do mesmo `nodeLabel`/`wrapNodeKey` da criação — uma chave longa não pode
  // voltar a uma linha só estourando a caixa quando o locale troca.
  it("F7: locale change keeps a long key broken into explicit lines", async () => {
    const longKey =
      "a-very-long-workspace-name-that-keeps-going/and-a-very-long-project-name-too-for-the-map";
    const longModel = layout([
      {
        from_path: "notes/a.md",
        from_project: "and-a-very-long-project-name-too-for-the-map",
        from_workspace: "a-very-long-workspace-name-that-keeps-going",
        to_path: "notes/b.md",
        to_project: "short",
        to_workspace: "ws",
      } satisfies CrossProjectEdge,
    ]);
    const { dispose, inst } = await setupReactive(longModel);
    const initial = inst.currentElements.find((el) => el.data.id === longKey)!;
    expect(String(initial.data.label).split("\n")).toEqual([
      "a-very-long-workspace-name-that-keeps-going/",
      "and-a-very-long-project-name-too-for-the-map",
      "1 out · 0 in",
    ]);
    expect(initial.data.nodeWidth).toBe(310);
    expect(initial.data.nodeHeight).toBe(68);
    inst.labelWrites.length = 0;
    inst.dataWrites.length = 0;
    switchLocale("pt-BR");
    await ticks();
    const writes = inst.labelWrites.filter((w) => w.id === longKey);
    expect(writes.length).toBeGreaterThan(0);
    for (const write of writes) {
      expect(write.label.split("\n").every((line) => line.length <= 44)).toBe(true);
      expect(write.label.split("\n")[2]).toBe("1 de saída · 0 de entrada");
    }
    expect(inst.dataWrites.find((w) => w.id === longKey && w.key === "nodeWidth")?.value).toBe(310);
    expect(inst.dataWrites.find((w) => w.id === longKey && w.key === "nodeHeight")?.value).toBe(68);
    dispose();
  });

  it("model and theme changing in the same round reapplies elements and style", async () => {
    const { dispose, inst, setM } = await setupReactive(modelA());
    inst.style.mockClear();
    inst.add.mockClear();
    inst.layout.mockClear();
    setTheme("dark");
    setM(modelB());
    await ticks();
    expect(inst.add).toHaveBeenCalled();
    expect(inst.layout).toHaveBeenCalled();
    expect(inst.style).toHaveBeenCalled();
    dispose();
  });

  it("returning to the tab (ResizeObserver 0 -> size) resizes and fits; a steady size only resizes", async () => {
    const callbacks: Array<() => void> = [];
    class FakeResizeObserver {
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    const { dispose, inst } = await setup();
    let rect = { height: 0, width: 0 };
    canvasHost().getBoundingClientRect = () =>
      ({ bottom: rect.height, height: rect.height, left: 0, right: rect.width, top: 0, width: rect.width, x: 0, y: 0 }) as DOMRect;
    const fire = () => {
      for (const cb of callbacks) cb();
    };

    inst.resize.mockClear();
    inst.fit.mockClear();
    fire();
    expect(inst.resize).not.toHaveBeenCalled();
    expect(inst.fit).not.toHaveBeenCalled();

    rect = { height: 400, width: 800 };
    fire();
    expect(inst.resize).toHaveBeenCalledTimes(1);
    expect(inst.fit).toHaveBeenCalledTimes(1);

    fire();
    expect(inst.resize).toHaveBeenCalledTimes(2);
    expect(inst.fit).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("chunk load error shows the alert and the retry reloads the page", async () => {
    chunkGate.failCreate = true;
    const reload = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { href: originalLocation.href, reload },
    });
    try {
      const { dispose } = await setup();
      const alert = document.querySelector('[role="alert"]');
      expect(alert?.textContent).toContain("Could not load");
      const retry = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
        (b) => b.textContent?.trim() === "Try again",
      )!;
      expect(retry).toBeDefined();
      retry.click();
      expect(reload).toHaveBeenCalledTimes(1);
      dispose();
    } finally {
      chunkGate.failCreate = false;
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    }
  });
});
