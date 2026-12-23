import { render } from "@solidjs/web";
import { Show, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { switchLocale } from "~/lib/i18n";
import { setTheme } from "~/lib/theme";
import type { CrossProjectEdge } from "~/lib/types";

import { Modal } from "~/components/modal";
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

if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}
Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
  configurable: true,
  value: () => true,
});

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
  batch: (fn: () => void) => void;
  /** Classes de destaque por id, como `addClass`/`removeClass` deixariam. */
  classes: Map<string, string>;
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
        data: (key: string | Record<string, unknown>) =>
          typeof key === "string" ? el.data[key] : Object.assign(el.data, key),
        id: () => String(el.data.id),
        length: 1,
        remove: () => {
          inst.currentElements = inst.currentElements.filter((item) => item !== el);
        },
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
      batch: (fn: () => void) => fn(),
      classes: new Map(),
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
            remove: () => {
              inst.currentElements = inst.currentElements.filter((item) => item !== el);
            },
            source: () => nodeLikeById(String(el.data.source)),
            target: () => nodeLikeById(String(el.data.target)),
          }));
        return { forEach: (cb: (edge: (typeof likes)[number]) => void) => likes.forEach(cb), toArray: () => likes };
      }),
      elements: vi.fn((selector?: string) => {
        const selected = () =>
          inst.currentElements.filter((el) => selector !== "node" || !el.data.source);
        return {
          forEach: (
            cb: (node: { addClass: (cls: string) => void; data: ReturnType<typeof vi.fn>; id: () => string }) => void,
          ) => {
            for (const el of selected()) {
              cb({
                addClass: (cls: string) => {
                  inst.classes.set(String(el.data.id), cls);
                },
                data: vi.fn((key: string, value: unknown) => {
                  inst.dataWrites.push({ id: String(el.data.id), key, value });
                  el.data[key] = value;
                  if (key === "label") inst.labelWrites.push({ id: String(el.data.id), label: String(value) });
                }),
                id: () => String(el.data.id),
              });
            }
          },
          // Respeita o argumento, como o Cytoscape: só tira as classes listadas.
          removeClass: (names: string) => {
            const drop = new Set(names.split(/\s+/).filter(Boolean));
            for (const el of selected()) {
              const id = String(el.data.id);
              if (drop.has(inst.classes.get(id) ?? "")) inst.classes.delete(id);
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
      nodes: vi.fn((selector?: string) => {
        const likes = inst.currentElements
          .filter((el) => !el.data.source)
          .filter((el) => selector !== ":selected" || String(el.data.id) === inst.selectedId)
          .map((el) => nodeLike(el));
        return {
          forEach: (cb: (node: ReturnType<typeof nodeLike>) => void) => likes.forEach(cb),
          length: likes.length,
          toArray: () => likes,
        };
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

// O Link real exige o RouterProvider; aqui ele vira uma âncora para a rota de
// projeto (aba Links) e `useRouter` dá o basepath que o `<a>` comum do
// popover leva no href (o mesmo que o Link geraria).
const routerMock = vi.hoisted(() => ({ basepath: "/" }));

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: {
    children?: unknown;
    onClick?: (event: MouseEvent) => void;
    params: { project: string; workspace: string };
  }) => (
    <a href={`/s/${props.params.workspace}/${props.params.project}`} onClick={props.onClick}>
      {props.children as never}
    </a>
  ),
  useNavigate: () => vi.fn(),
  useRouter: () => routerMock,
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
// O host é o primeiro filho da área do mapa (`graph-canvas-area`) (sem `absolute`: a posição
// dele é decidida pelo CSS do Cytoscape, não pela classe).
const canvasHost = () =>
  frame().querySelector<HTMLElement>('[data-testid="graph-canvas-area"] > div')!;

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
  routerMock.basepath = "/";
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

  // Pin 8: tap no nó abre o popover ancorado (sem navegar); navegar é o
  // link "Open project" dentro dele.
  it("tap on a node opens the popover with name, counts and neighbours, without navigating", async () => {
    const onSelect = vi.fn();
    const { dispose, inst } = await setup(onSelect);
    const tapNode = (id: string) =>
      inst.handlers.get("dbltap:node")!({
        target: { id: () => id, position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
      });

    tapNode("ws/alpha");
    await ticks();
    expect(onSelect).not.toHaveBeenCalled();
    expect(inst.selectedId).toBe("ws/alpha");

    const panel = document.querySelector('[role="dialog"]');
    expect(panel, "popover aberto").not.toBeNull();
    expect(panel!.getAttribute("aria-label")).toContain("ws/alpha");
    expect(panel!.textContent).toContain("ws/alpha");
    // O grau saiu do popover (pin do Djalma, 16/12).
    expect(panel!.textContent).not.toContain(" out · ");
    expect(panel!.textContent).toContain("Links to");
    expect(panel!.textContent).toContain("ws/beta");
    expect(panel!.textContent).toContain("ws/delta");
    expect(panel!.textContent).toContain("Links from");
    expect(panel!.textContent).toContain("ws/gamma");
    // Foco inicial no link de navegar.
    const link = panel!.querySelector("a")!;
    expect(document.activeElement).toBe(link);
    expect(link.getAttribute("href")).toBe("/s/ws/alpha");
    expect(link.textContent).toContain("Open project");

    link.click();
    await tick();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ key: "ws/alpha", project: "alpha", workspace: "ws" });
    dispose();
  });

  it("F1/F2: closing the popover by pan or zoom returns focus from the link to the map frame", async () => {
    const { dispose, inst } = await setup();
    const tapNode = (id: string) =>
      inst.handlers.get("dbltap:node")!({
        target: { id: () => id, position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
      });

    tapNode("ws/alpha");
    await ticks();
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] a'));
    inst.handlers.get("pan:")!({});
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(frame());

    tapNode("ws/alpha");
    await ticks();
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] a'));
    inst.handlers.get("zoom:")!({});
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(frame());
    dispose();
  });

  it("F1/F2: switching nodes closes the old popover through the frame and focuses the new link", async () => {
    const { dispose, inst } = await setup();
    const tapNode = (id: string) =>
      inst.handlers.get("dbltap:node")!({
        target: { id: () => id, position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
      });

    tapNode("ws/alpha");
    await ticks();
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] a'));
    // O fechamento do popover anterior (troca de nó) passa pelo quadro antes
    // de o novo painel montar e receber o foco no seu link.
    let focusedOldPanel = false;
    frame().addEventListener("focus", () => {
      focusedOldPanel = document.querySelector('[role="dialog"]') !== null;
    });
    tapNode("ws/beta");
    await ticks();
    const panel = document.querySelector('[role="dialog"]')!;
    expect(panel.textContent).toContain("ws/beta");
    expect(document.activeElement).toBe(panel.querySelector("a"));
    expect((document.activeElement as HTMLAnchorElement).getAttribute("href")).toBe("/s/ws/beta");
    expect(focusedOldPanel).toBe(true);
    dispose();
  });

  it("F2: clicking an outside focusable control closes the popover without stealing its focus", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] a'));

    const outside = document.createElement("button");
    outside.textContent = "Outside";
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);
    outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(outside);
    dispose();
  });

  it("registers no grab or dragfree handler (nodes are not draggable)", async () => {
    const { dispose, inst } = await setup();
    expect(inst.handlers.has("grab:node")).toBe(false);
    expect([...inst.handlers.keys()].some((key) => key.includes("dragfree"))).toBe(false);
    dispose();
  });

  it("Esc closes the popover and returns focus to the map frame; tap on background and pan also close", async () => {
    const { dispose, inst } = await setup();
    const tapNode = (id: string) =>
      inst.handlers.get("dbltap:node")!({
        target: { id: () => id, position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
      });

    tapNode("ws/alpha");
    await ticks();
    const link = document.querySelector<HTMLElement>('[role="dialog"] a')!;
    link.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(frame());

    tapNode("ws/beta");
    await ticks();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    inst.handlers.get("tap:")!({ target: inst });
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    tapNode("ws/gamma");
    await ticks();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    inst.handlers.get("pan:")!({});
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });

  // F1 (rev2): o "Abrir projeto" do popover é um `<a>` comum, não o `Link` do
  // router — o Link focado que desmonta na navegação lê `preload()` num effect
  // (`STRICT_READ_UNTRACKED`). Clique simples: preventDefault, foco de volta
  // ao quadro, fecha e navega por onSelect; Ctrl/⌘/Shift/botão do meio ficam
  // com o navegador (outra aba/janela), sem navegação do app.
  it("F1(rev2): plain anchor click navigates via onSelect and refocuses the frame; Ctrl/⌘/Shift/middle click leave it to the browser", async () => {
    const onSelect = vi.fn();
    const { dispose, inst } = await setup(onSelect);
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    const link = document.querySelector<HTMLAnchorElement>('[role="dialog"] a')!;
    expect(link.tagName).toBe("A");
    expect(link.getAttribute("href")).toBe("/s/ws/alpha");

    for (const init of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }]) {
      const ev = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
      link.dispatchEvent(ev);
      expect(ev.defaultPrevented, JSON.stringify(init)).toBe(false);
    }
    expect(onSelect).not.toHaveBeenCalled();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    const plain = new MouseEvent("click", { bubbles: true, cancelable: true });
    link.dispatchEvent(plain);
    await ticks();
    expect(plain.defaultPrevented).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ key: "ws/alpha", project: "alpha", workspace: "ws" });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(frame());
    dispose();
  });

  // O href é o mesmo que o Link do router geraria: basepath (o engine injeta
  // `<base href>` sob slug/caminho web) + a rota do projeto.
  it("F1(rev2): the anchor href carries the router basepath under an engine subpath mount", async () => {
    routerMock.basepath = "/wiki/web";
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    const link = document.querySelector<HTMLAnchorElement>('[role="dialog"] a')!;
    expect(link.getAttribute("href")).toBe("/wiki/web/s/ws/alpha");
    dispose();
  });

  // F2 (rev2): o Esc é ouvido no document enquanto o painel vive — clicar no
  // texto do painel joga o foco para o quadro (Chrome) e o Tab leva-o para
  // fora do diálogo; um handler só no `role="dialog"` perderia esses casos.
  it("F2(rev2): Esc closes after a panel-text click or after Tab moved focus out of the dialog", async () => {
    const { dispose, inst } = await setup();
    const tapNode = (id: string) =>
      inst.handlers.get("dbltap:node")!({
        target: { id: () => id, position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
      });

    tapNode("ws/alpha");
    await ticks();
    const panel = document.querySelector('[role="dialog"]')!;
    // Clique no texto do painel: o pointerdown interno sai cedo (o painel
    // vive) e não fecha. O Chrome joga o foco para o quadro nesse mousedown
    // não-focável; simule o foco fora do diálogo.
    panel.querySelector("p")!.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);

    // Tecla que não é Esc não fecha.
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(frame());

    // Tab para fora do diálogo (botão externo com o foco) e Esc fecha também.
    tapNode("ws/beta");
    await ticks();
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.focus();
    outside.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(frame());
    dispose();
  });

  // F2 (rev2): Esc já tratado por outro componente (`defaultPrevented`) não
  // fecha o popover — dono único sem sequestrar o teclado alheio.
  it("F2(rev2): an Escape already handled elsewhere (defaultPrevented) does not close the popover", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    // Um listener em captura no document dispara antes do listener de bolha
    // do componente: outro componente tratou o Esc primeiro.
    const intercept = (event: Event) => event.preventDefault();
    document.addEventListener("keydown", intercept, true);
    try {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    } finally {
      document.removeEventListener("keydown", intercept, true);
    }
    await ticks();
    expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    // Sem a interceptação, o mesmo Esc fecha.
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });

  it("rev3 F1: Escape with a modal dialog open over the map leaves the node popover open", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    const [open, setOpen] = createSignal(true);
    const modalHost = document.createElement("div");
    document.body.appendChild(modalHost);
    const disposeModal = render(
      () => (
        <Show when={open()}>
          <Modal title="Graph test modal" onClose={() => setOpen(false)}>
            <p>Modal content</p>
          </Modal>
        </Show>
      ),
      modalHost,
    );
    await ticks();
    const modal = document.querySelector<HTMLElement>('[aria-modal="true"]')!;
    expect(modal).not.toBeNull();
    modal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(modal.isConnected).toBe(false);
    expect(document.querySelector('[role="dialog"]:not([aria-modal])')).not.toBeNull();
    disposeModal();
    // Sem o modal, o mesmo Esc fecha o popover.
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });

  it("rev3 F2: once the popover is closed, Escape no longer moves focus from a page control to the map", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await ticks();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const input = document.createElement("input");
    document.body.appendChild(input);
    try {
      input.focus();
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await ticks();
      expect(document.activeElement).toBe(input);
    } finally {
      input.remove();
    }
    dispose();
  });

  // F3 (rev2): o ramo do `setTimeout(0)` do clique fora em alvo não-focável
  // (canvas/header): o mousedown joga o foco do quadro para o body depois do
  // pointerdown; o timeout devolve o foco ao quadro.
  it("F3(rev2): pointerdown outside on a non-focusable target returns focus to the frame after the timeout", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] a'));
    const outside = document.createElement("div"); // alvo não-focável, como o canvas
    document.body.appendChild(outside);
    outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    // O closePopover já devolveu o foco ao quadro; o mousedown do Chrome num
    // alvo não-focável joga o foco para o body depois (jsdom não simula) — o
    // timeout encontra o body e devolve o foco ao quadro.
    expect(document.activeElement).toBe(frame());
    frame().blur();
    expect(document.activeElement).toBe(document.body);
    await tick();
    expect(document.activeElement).toBe(frame());
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });

  // F3 (rev2): complemento — alvo focável externo com o foco ainda no painel
  // no pointerdown (`hadFocusInPanel=true`): o timeout não pode roubar o foco
  // do controle focável que o tomou.
  it("F3(rev2): an outside focusable control keeps its focus when the panel still had it at pointerdown", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("dbltap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    expect(document.activeElement).toBe(document.querySelector('[role="dialog"] a'));
    const outside = document.createElement("button");
    document.body.appendChild(outside);
    outside.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(frame()); // closePopover repôs o foco
    outside.focus(); // o mousedown no controle focável leva o foco para ele
    await tick();
    expect(document.activeElement).toBe(outside); // o timeout não pode roubar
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

  it("pin 3: the map tab has no projects table", async () => {
    const { dispose } = await setup();
    await ticks();
    expect(document.querySelector("table")).toBeNull();
    expect(document.body.textContent).not.toContain("Projects in the map");
    dispose();
  });

  it("minimap is hidden from AT (decorative)", async () => {
    const { dispose } = await setup();
    const mini = document.querySelector<HTMLElement>('[data-testid="graph-minimap"]')!;
    expect(mini.getAttribute("aria-hidden")).toBe("true");
    expect(mini.getAttribute("role")).toBeNull();
    expect(mini.hasAttribute("aria-label")).toBe(false);
    dispose();
  });

  it("minimap pointerdown moves the view to the clicked model point", async () => {
    const { dispose, inst } = await setup();
    // jsdom 31 implementa `setPointerCapture` e lança para eventos sintéticos
    // (não há ponteiro ativo registrado); no navegador a chamada dentro do
    // pointerdown sempre funciona. O stub mantém o handler vivo e prova que o
    // minimapa captura o ponteiro (o arrasto continua fora dele).
    const capture = vi
      .spyOn(Element.prototype, "setPointerCapture")
      .mockImplementation(() => {});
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
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.contexts[0]).toBe(mini);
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

  it("waits for the web fonts before creating the instance (labels are measured once)", async () => {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    Object.defineProperty(document, "fonts", { configurable: true, value: { ready } });
    const before = instances.length;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <GraphMapView model={model()} onSelect={vi.fn()} />, host);
    await ticks();
    expect(instances.length, "sem fontes, nada de instância").toBe(before);
    release();
    await ticks();
    expect(instances.length).toBe(before + 1);
    dispose();
    delete (document as { fonts?: unknown }).fonts;
  });

  it("clears the highlight when the node is deselected by something other than the background (an edge click)", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("tap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    expect(inst.classes.size).toBeGreaterThan(0);
    // O Cytoscape desseleciona o nó ao selecionar a aresta clicada.
    (inst.elements as unknown as () => { unselect: () => void })().unselect();
    await ticks();
    expect(inst.classes.size).toBe(0);
    dispose();
  });

  it("a single tap selects and highlights the node without opening the popover", async () => {
    const { dispose, inst } = await setup();
    inst.handlers.get("tap:node")!({
      target: { id: () => "ws/alpha", position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
    });
    await ticks();
    expect(inst.selectedId).toBe("ws/alpha");
    expect(inst.classes.get("ws/alpha")).toBe("graph-near");
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });

  it("double tapping a node colours its outgoing and incoming edges, fades the rest and opens the popover; background tap clears", async () => {
    const { dispose, inst } = await setup();
    const tapNode = (id: string) =>
      inst.handlers.get("dbltap:node")!({
        target: { id: () => id, position: () => ({ x: 0, y: 0 }), renderedPosition: () => ({ x: 10, y: 10 }) },
      });
    // Modelo do fake: alpha→beta, beta→gamma, gamma→alpha, alpha→delta.
    tapNode("ws/alpha");
    await ticks();
    const sep = (from: string, to: string) =>
      [...inst.classes.keys()].find((id) => id.startsWith(from) && id.endsWith(to) && id !== from && id !== to)!;
    expect(inst.classes.get(sep("ws/alpha", "ws/beta"))).toBe("graph-out");
    expect(inst.classes.get(sep("ws/alpha", "ws/delta"))).toBe("graph-out");
    expect(inst.classes.get(sep("ws/gamma", "ws/alpha"))).toBe("graph-in");
    expect(inst.classes.get(sep("ws/beta", "ws/gamma"))).toBe("graph-faded");
    expect(inst.classes.get("ws/alpha")).toBe("graph-near");
    expect(inst.classes.get("ws/gamma")).toBe("graph-near");
    // Legenda do popover: cada título leva a cor das suas setas.
    const dotOf = (title: string) =>
      [...document.querySelectorAll('[role="dialog"] p')]
        .find((p) => p.textContent?.trim() === title)
        ?.querySelector('span[aria-hidden="true"]')?.className ?? "";
    expect(dotOf("Links to")).toContain("bg-primary");
    expect(dotOf("Links to")).toContain("dark:bg-sidebar-primary");
    expect(dotOf("Links from")).toContain("bg-success-foreground");
    expect(dotOf("Links from")).not.toContain("bg-primary");
    inst.handlers.get("tap:")!({ target: inst });
    await ticks();
    expect(inst.classes.size).toBe(0);
    dispose();
  });

  // F7: a chave longa entra no rótulo já quebrada em linhas explícitas ≤44
  // e a caixa acompanha; sem a linha de grau, o idioma não reescreve rótulos.
  it("F7: a long key is broken into explicit lines and locale changes do not rewrite labels", async () => {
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
    ]);
    expect(initial.data.nodeWidth).toBe(310);
    expect(initial.data.nodeHeight).toBe(52);
    inst.labelWrites.length = 0;
    switchLocale("pt-BR");
    await ticks();
    expect(inst.labelWrites).toEqual([]);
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

  it("[F3] new data after the person moved the view does not lay the map out again", async () => {
    const { dispose, inst, setM } = await setupReactive(modelA());
    button("Zoom in").click();
    inst.layout.mockClear();
    inst.fit.mockClear();
    inst.pan.mockClear();
    inst.zoom.mockClear();
    const kept = inst.currentElements[0]!;
    setM(layout([edge("alpha", "beta"), edge("beta", "gamma"), edge("alpha", "brand-new")]));
    await ticks();
    expect(inst.currentElements).toContain(kept);
    expect(inst.currentElements.map((el) => el.data.id)).toContain("ws/brand-new");
    expect(inst.layout).not.toHaveBeenCalled();
    expect(inst.fit).not.toHaveBeenCalled();
    expect(inst.pan.mock.calls.filter((call) => call.length > 0)).toEqual([]);
    expect(inst.zoom.mock.calls.filter((call) => call.length > 0)).toEqual([]);

    button("Fit to screen").click();
    setM(modelA());
    await ticks();
    expect(inst.layout, "back to the whole map, new data is laid out again").toHaveBeenCalledTimes(1);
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

    // A coluna estreitou (painel do assistente): o mapa volta a caber…
    rect = { height: 400, width: 500 };
    fire();
    expect(inst.fit).toHaveBeenCalledTimes(2);
    // …a menos que a pessoa já tenha escolhido o enquadramento.
    document.querySelector<HTMLButtonElement>('button[aria-label="Zoom in"]')!.click();
    rect = { height: 400, width: 700 };
    fire();
    expect(inst.resize).toHaveBeenCalledTimes(4);
    expect(inst.fit).toHaveBeenCalledTimes(2);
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
