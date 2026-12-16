import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { switchLocale } from "~/lib/i18n";
import { setTheme } from "~/lib/theme";
import type { CrossProjectEdge } from "~/lib/types";

import {
  GraphMapView,
  MINIMAP_HEIGHT,
  MINIMAP_PADDING,
  MINIMAP_WIDTH,
  layout,
  minimapBounds,
  minimapToModel,
  minimapTransform,
} from "./graph";

// jsdom não tem ResizeObserver, que a ScrollArea do Table usa.
globalThis.ResizeObserver ??= class {
  disconnect() {}
  observe() {}
  unobserve() {}
} as unknown as typeof ResizeObserver;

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
  center: ReturnType<typeof vi.fn>;
  dataWrites: Array<{ id: string; key: string; value: unknown }>;
  currentElements: Array<{ data: Record<string, unknown>; position?: { x: number; y: number } }>;
  destroy: ReturnType<typeof vi.fn>;
  edges: ReturnType<typeof vi.fn>;
  elements: ReturnType<typeof vi.fn>;
  extent: ReturnType<typeof vi.fn>;
  fit: ReturnType<typeof vi.fn>;
  getElementById: ReturnType<typeof vi.fn>;
  handlers: Map<string, (event: unknown) => void>;
  height: ReturnType<typeof vi.fn>;
  labelWrites: Array<{ id: string; label: string }>;
  layout: ReturnType<typeof vi.fn>;
  layoutStop: (() => void) | null;
  level: number;
  nodes: ReturnType<typeof vi.fn>;
  on: ReturnType<typeof vi.fn>;
  options: Record<string, unknown>;
  pan: ReturnType<typeof vi.fn>;
  resize: ReturnType<typeof vi.fn>;
  selectedId: string | null;
  style: ReturnType<typeof vi.fn>;
  width: ReturnType<typeof vi.fn>;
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
    const nodeLike = (el: { data: Record<string, unknown>; position?: { x: number; y: number } }) => {
      const like = {
        data: (key: string) => el.data[key],
        id: () => String(el.data.id),
        length: 1,
        position: () => el.position ?? { x: 0, y: 0 },
        select: vi.fn(() => {
          inst.selectedId = String(el.data.id);
          return like;
        }),
      };
      return like;
    };
    const nodeLikeById = (id: string) => {
      const el = inst.currentElements.find((candidate) => String(candidate.data.id) === id);
      return el ? nodeLike(el) : nodeLike({ data: { id } });
    };
    const inst: FakeCy = {
      add: vi.fn((els: Array<{ data: Record<string, unknown> }>) => {
        inst.currentElements.push(...els);
      }),
      center: vi.fn(),
      currentElements: [...((options.elements as Array<{ data: Record<string, unknown>; position?: { x: number; y: number } }>) ?? [])],
      dataWrites: [],
      destroy: vi.fn(),
      edges: vi.fn(() => {
        const likes = inst.currentElements
          .filter((el) => el.data.source)
          .map((el) => ({
            data: (key: string) => el.data[key],
            id: () => String(el.data.id),
            source: () => nodeLikeById(String(el.data.source)),
            target: () => nodeLikeById(String(el.data.target)),
          }));
        return { forEach: (cb: (edge: (typeof likes)[number]) => void) => likes.forEach(cb), toArray: () => likes };
      }),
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
          unselect: vi.fn(() => {
            const prev = inst.selectedId;
            inst.selectedId = null;
            if (prev) handlers.get("unselect:node")?.({ target: { id: () => prev } });
          }),
        };
      }),
      extent: vi.fn(() => ({ h: 300, w: 400, x1: -200, x2: 200, y1: -150, y2: 150 })),
      fit: vi.fn(),
      getElementById: vi.fn((id: string) => {
        const el = inst.currentElements.find((candidate) => String(candidate.data.id) === id);
        return el ? nodeLike(el) : { ...nodeLike({ data: { id } }), length: 0 };
      }),
      handlers,
      height: vi.fn(() => 400),
      labelWrites: [],
      layout: vi.fn(() => ({
        on: (_event: string, cb: () => void) => {
          inst.layoutStop = cb;
        },
        run: vi.fn(),
      })),
      layoutStop: null,
      level: 1,
      nodes: vi.fn(() => {
        const likes = inst.currentElements.filter((el) => !el.data.source).map((el) => nodeLike(el));
        return { forEach: (cb: (node: ReturnType<typeof nodeLike>) => void) => likes.forEach(cb), toArray: () => likes };
      }),
      on: vi.fn((event: string, selectorOrHandler: string | ((e: unknown) => void), maybeHandler?: (e: unknown) => void) => {
        const isBare = typeof selectorOrHandler === "function";
        const handler = (isBare ? selectorOrHandler : maybeHandler) as (e: unknown) => void;
        const selector = isBare ? "" : (selectorOrHandler as string);
        for (const name of event.split(/\s+/).filter(Boolean)) handlers.set(`${name}:${selector}`, handler);
      }),
      options,
      pan: vi.fn(),
      resize: vi.fn(),
      selectedId: null,
      style: vi.fn(() => ({ update: vi.fn() })),
      width: vi.fn(() => 800),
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

  it("icon buttons carry the pt-BR-card aria-labels (en: Zoom in/out/Fit to screen) and zoom/fit; keyboard on the frame does the same", async () => {
    const { dispose, inst } = await setup();

    for (const label of ["Zoom in", "Zoom out", "Fit to screen"]) {
      const btn = button(label);
      expect(btn, label).toBeDefined();
      expect(btn.querySelector("svg"), `${label} icon`).not.toBeNull();
      expect(btn.textContent?.trim(), `${label} icon-only`).toBe("");
    }

    button("Zoom in").click();
    await tick();
    expect(inst.zoom).toHaveBeenCalledWith(1.25);
    button("Zoom out").click();
    await tick();
    expect(inst.zoom).toHaveBeenCalledWith(1);

    button("Fit to screen").click();
    await tick();
    expect(inst.fit).toHaveBeenCalled();

    inst.zoom.mockClear();
    frame().dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    expect(inst.zoom).toHaveBeenCalled();
    frame().dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true }));
    dispose();
  });

  it("plain wheel zooms at the cursor (page does not scroll); Ctrl+wheel keeps zooming", async () => {
    const { dispose, inst } = await setup();

    const plain = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100, clientX: 10, clientY: 10 });
    canvasHost().dispatchEvent(plain);
    expect(plain.defaultPrevented).toBe(true);
    const plainArg = inst.zoom.mock.calls.at(-1)![0] as { level: number; renderedPosition: { x: number; y: number } };
    expect(plainArg.level).toBeCloseTo(Math.exp(-0.15));
    expect(plainArg.renderedPosition).toEqual({ x: 10, y: 10 });

    inst.zoom.mockClear();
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
    const ctrlArg = inst.zoom.mock.calls.at(-1)![0] as { level: number; renderedPosition: { x: number; y: number } };
    expect(ctrlArg.level).toBeCloseTo(1);
    expect(ctrlArg.renderedPosition).toEqual({ x: 10, y: 10 });

    // F2: rajada de eventos miúdos (trackpad/pinça) não vira notch inteiro:
    // dez eventos de -1 dão exp(0.015) ≈ 1,015×, nunca perto de ×2.
    const beforeTiny = inst.level;
    for (let i = 0; i < 10; i++) {
      canvasHost().dispatchEvent(
        new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -1, clientX: 10, clientY: 10 }),
      );
    }
    expect(inst.level).toBeGreaterThan(beforeTiny);
    expect(inst.level).toBeLessThan(beforeTiny * 1.05);
    expect(inst.level).toBeLessThan(beforeTiny * 2);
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

  it("project table: rows sorted by total links with right-aligned counts; click/Enter centres and highlights, canvas unselect clears", async () => {
    const { dispose, inst } = await setup();
    const rows = () => Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    expect(Array.from(document.querySelectorAll("thead th")).map((th) => th.textContent?.trim())).toEqual([
      "Project",
      "Out",
      "In",
    ]);
    expect(rows().map((row) => row.children[0]!.textContent?.trim())).toEqual([
      "ws/alpha",
      "ws/beta",
      "ws/gamma",
      "ws/delta",
    ]);
    // alpha: 2 out / 1 in — numeric cells right-aligned.
    const alphaCells = rows()[0]!.children;
    expect(alphaCells[1]!.textContent?.trim()).toBe("2");
    expect(alphaCells[2]!.textContent?.trim()).toBe("1");
    expect(alphaCells[1]!.className).toContain("text-right");
    expect(alphaCells[2]!.className).toContain("text-right");

    rows()[2]!.click();
    await tick();
    expect(inst.selectedId).toBe("ws/gamma");
    expect((inst.center.mock.calls.at(-1)![0] as { id: () => string }).id()).toBe("ws/gamma");
    expect(rows()[2]!.classList.contains("bg-muted")).toBe(true);

    // O <tr> não é mais focável: quem recebe Tab/Enter/Space é o botão real
    // da célula do projeto (ativação nativa do navegador = clique).
    const betaButton = rows()[1]!.querySelector("button")!;
    betaButton.focus();
    expect(document.activeElement).toBe(betaButton);
    betaButton.click();
    await tick();
    expect(inst.selectedId).toBe("ws/beta");
    expect((inst.center.mock.calls.at(-1)![0] as { id: () => string }).id()).toBe("ws/beta");

    // Clique em outro lugar do canvas: o unselect do Cytoscape apaga o destaque da linha.
    inst.handlers.get("unselect:node")!({ target: { id: () => "ws/beta" } });
    await tick();
    expect(rows()[1]!.classList.contains("bg-muted")).toBe(false);
    dispose();
  });

  // F1 da revisão: no fake, `elements().unselect()` dispara o handler
  // `unselect:node` com o id anterior (como no Cytoscape real) — sem a
  // guarda de `applyHighlight`, o segundo clique apagava o espelho.
  it("F1: second activation of the same row keeps row, button and node highlighted", async () => {
    const { dispose, inst } = await setup();
    const rows = () => Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    const gammaRow = rows()[2]!;
    const gammaButton = gammaRow.querySelector("button")!;
    gammaButton.click();
    await tick();
    expect(inst.selectedId).toBe("ws/gamma");
    expect(gammaRow.classList.contains("bg-muted")).toBe(true);
    expect(gammaButton.getAttribute("aria-pressed")).toBe("true");

    gammaButton.click();
    await tick();
    expect(inst.selectedId).toBe("ws/gamma");
    expect(gammaRow.classList.contains("bg-muted")).toBe(true);
    expect(gammaRow.getAttribute("data-state")).toBe("selected");
    expect(gammaButton.getAttribute("aria-pressed")).toBe("true");

    // Clique na linha (fora do botão) delega para o mesmo botão.
    gammaRow.click();
    await tick();
    expect(inst.selectedId).toBe("ws/gamma");
    expect(gammaRow.classList.contains("bg-muted")).toBe(true);
    expect(gammaButton.getAttribute("aria-pressed")).toBe("true");
    dispose();
  });

  it("F1: model change reapplies the highlight when the node still exists", async () => {
    const { dispose, inst, setM } = await setupReactive(modelA());
    const rowFor = (key: string) =>
      Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr")).find(
        (row) => row.querySelector("button")?.textContent?.trim() === key,
      )!;
    rowFor("ws/alpha").querySelector("button")!.click();
    await tick();
    expect(inst.selectedId).toBe("ws/alpha");

    setM(modelB());
    await ticks();
    // O fit do novo layout e o handler de pendentes rodam no mesmo layoutstop.
    inst.layoutStop!();
    inst.handlers.get("layoutstop:")!({});
    await ticks();
    expect(inst.selectedId).toBe("ws/alpha");
    const alphaRow = rowFor("ws/alpha");
    expect(alphaRow.classList.contains("bg-muted")).toBe(true);
    expect(alphaRow.querySelector("button")!.getAttribute("aria-pressed")).toBe("true");
    dispose();
  });

  it("F1: model change clears row and button highlight when the node disappears", async () => {
    const { dispose, inst, setM } = await setupReactive(modelA());
    const rowFor = (key: string) =>
      Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr")).find(
        (row) => row.querySelector("button")?.textContent?.trim() === key,
      )!;
    rowFor("ws/beta").querySelector("button")!.click();
    await tick();
    expect(inst.selectedId).toBe("ws/beta");

    setM(modelB());
    await ticks();
    inst.layoutStop!();
    inst.handlers.get("layoutstop:")!({});
    await ticks();
    // O fake guarda `selectedId` como string mesmo após a remoção do
    // elemento; o que prova o canvas é a ausência do nó no modelo novo.
    expect(inst.currentElements.some((el) => String(el.data.id) === "ws/beta")).toBe(false);
    for (const row of document.querySelectorAll<HTMLTableRowElement>("tbody tr")) {
      expect(row.classList.contains("bg-muted")).toBe(false);
      expect(row.querySelector("button")!.getAttribute("aria-pressed")).toBe("false");
    }
    dispose();
  });

  it("F3: minimap is hidden from AT and the project cell is a real button announcing its state", async () => {
    const { dispose } = await setup();
    const mini = document.querySelector<HTMLElement>('[data-testid="graph-minimap"]')!;
    expect(mini.getAttribute("aria-hidden")).toBe("true");
    expect(mini.getAttribute("role")).toBeNull();
    expect(mini.hasAttribute("aria-label")).toBe(false);

    const rows = Array.from(document.querySelectorAll<HTMLTableRowElement>("tbody tr"));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.getAttribute("tabindex")).toBeNull();
      const btn = row.children[0]!.querySelector("button")!;
      expect(btn).not.toBeNull();
      expect(btn.tagName).toBe("BUTTON");
      expect(btn.getAttribute("type")).toBe("button");
      // Nome acessível = chave (texto do botão, sem aria-label por cima).
      expect(btn.textContent?.trim()).toBe(row.children[0]!.textContent?.trim());
      expect(btn.hasAttribute("aria-label")).toBe(false);
      expect(btn.getAttribute("aria-pressed")).toBe("false");
    }
    rows[0]!.querySelector("button")!.click();
    await tick();
    expect(rows[0]!.querySelector("button")!.getAttribute("aria-pressed")).toBe("true");
    for (const row of rows.slice(1)) {
      expect(row.querySelector("button")!.getAttribute("aria-pressed")).toBe("false");
    }
    dispose();
  });

  it("minimap pointerdown moves the view to the clicked model point", async () => {
    const { dispose, inst } = await setup();
    const mini = document.querySelector<HTMLElement>('[data-testid="graph-minimap"]')!;
    expect(mini).not.toBeNull();
    const canvas = mini.querySelector("canvas")!;
    canvas.getBoundingClientRect = () =>
      ({
        bottom: MINIMAP_HEIGHT,
        height: MINIMAP_HEIGHT,
        left: 0,
        right: MINIMAP_WIDTH,
        top: 0,
        width: MINIMAP_WIDTH,
        x: 0,
        y: 0,
      }) as DOMRect;
    mini.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, clientX: 140, clientY: 56 }));
    await tick();
    expect(inst.pan).toHaveBeenCalled();
    const items = [
      { height: 52, width: 110, x: 0, y: 0 },
      { height: 52, width: 110, x: 400, y: 0 },
      { height: 52, width: 110, x: 800, y: 0 },
      { height: 52, width: 110, x: 1200, y: 0 },
    ];
    const expected = minimapToModel(
      minimapTransform(minimapBounds(items)!, MINIMAP_WIDTH, MINIMAP_HEIGHT, MINIMAP_PADDING),
      { x: 140, y: 56 },
    );
    // pan calculado para o ponto do modelo ir ao centro (800x400, zoom 1 no fake).
    const panned = inst.pan.mock.calls.at(-1)![0] as { x: number; y: number };
    expect(panned.x).toBeCloseTo(400 - expected.x);
    expect(panned.y).toBeCloseTo(200 - expected.y);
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
