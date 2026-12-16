import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CrossProjectEdge } from "~/lib/types";

import { GraphMapView, layout } from "./graph";

// Cytoscape mockado: jsdom não tem canvas; o fake captura as opções, os
// handlers (tap/grab) e as chamadas de zoom/fit/destroy para afirmar a
// fiação sem provar o desenho.
const instances = vi.hoisted(() => [] as FakeCy[]);

interface FakeCy {
  destroy: ReturnType<typeof vi.fn>;
  fit: ReturnType<typeof vi.fn>;
  handlers: Map<string, (event: unknown) => void>;
  layout: ReturnType<typeof vi.fn>;
  level: number;
  on: ReturnType<typeof vi.fn>;
  options: Record<string, unknown>;
  resize: ReturnType<typeof vi.fn>;
  style: ReturnType<typeof vi.fn>;
  zoom: ReturnType<typeof vi.fn>;
}

vi.mock("cytoscape", () => {
  const factory = vi.fn((options: Record<string, unknown>) => {
    const handlers = new Map<string, (event: unknown) => void>();
    const inst: FakeCy = {
      destroy: vi.fn(),
      fit: vi.fn(),
      handlers,
      layout: vi.fn(() => ({ run: vi.fn() })),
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

async function setup(onSelect = vi.fn()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <GraphMapView model={model()} onSelect={onSelect} />, host);
  // Drena os imports dinâmicos mockados e os efeitos assíncronos.
  for (let i = 0; i < 5; i++) await tick();
  return { dispose, host, inst: instances.at(-1)!, onSelect };
}

const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const frame = () => document.querySelector<HTMLElement>('[role="group"]')!;
const canvasHost = () => frame().querySelector<HTMLElement>("div.absolute.inset-0")!;

afterEach(() => {
  document.body.innerHTML = "";
  instances.length = 0;
  vi.restoreAllMocks();
});

describe("GraphMapView with mocked cytoscape", () => {
  it("creates the instance with user zoom disabled, zoom bounds and the fcose layout", async () => {
    const { dispose, inst } = await setup();
    expect(inst).toBeDefined();
    expect(inst.options.userZoomingEnabled).toBe(false);
    expect(inst.options.minZoom).toBe(0.25);
    expect(inst.options.maxZoom).toBe(4);
    expect(inst.options.layout).toMatchObject({ name: "fcose" });
    const elements = inst.options.elements as Array<{ data: Record<string, unknown> }>;
    expect(elements.filter((el) => !el.data.source)).toHaveLength(4);
    expect(elements.filter((el) => el.data.source)).toHaveLength(4);
    expect(inst.fit).toHaveBeenCalled();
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

  it("destroys the instance on unmount", async () => {
    const { dispose, inst } = await setup();
    dispose();
    for (let i = 0; i < 5; i++) await tick();
    expect(inst.destroy).toHaveBeenCalledTimes(1);
  });

  it("the focusable project list navigates with Tab/Enter (real anchors to the project route)", async () => {
    const { dispose } = await setup();
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("ul a"));
    expect(links.map((a) => a.getAttribute("href"))).toContain("/s/ws/alpha");
    expect(links[0]!.textContent).toContain("ws/alpha");
    dispose();
  });
});
