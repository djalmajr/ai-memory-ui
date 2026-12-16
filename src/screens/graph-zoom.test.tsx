import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { CrossProjectEdge } from "~/lib/types";

import { GraphMapView, layout } from "./graph";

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

function setup(onSelect = vi.fn()) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <GraphMapView model={model()} onSelect={onSelect} />, host);
  return { dispose, host, onSelect };
}

const svg = () => document.querySelector<SVGSVGElement>("svg")!;
const viewBox = () => svg().getAttribute("viewBox")!.split(/\s+/).map(Number) as [number, number, number, number];
const button = (label: string) => document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("GraphMapView zoom controls", () => {
  it("starts fitted and the buttons change the viewBox; Fit restores it", async () => {
    const { dispose } = setup();
    await tick();
    const [x, y, w, h] = viewBox();
    expect([x, y]).toEqual([0, 0]);
    expect(w).toBe(model().width);
    expect(h).toBe(model().height);

    // Rótulos em en (locale padrão dos testes): Zoom in / Zoom out / Fit.
    button("Zoom in").click();
    await tick();
    const zoomed = viewBox();
    expect(zoomed[2]).toBeLessThan(w);
    expect(zoomed[0]).toBeGreaterThan(0);

    button("Zoom out").click();
    await tick();
    expect(viewBox()[2]).toBeCloseTo(w);

    button("Zoom in").click();
    await tick();
    document.querySelector<HTMLButtonElement>("button")!;
    Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === "Fit")!.click();
    await tick();
    expect(viewBox()).toEqual([0, 0, w, h]);
    dispose();
  });

  it("keyboard on the frame: + zooms, - zooms out, 0 fits", async () => {
    const { dispose } = setup();
    await tick();
    const frame = document.querySelector<HTMLElement>('[role="group"]')!;
    const [, , w] = viewBox();

    frame.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    await tick();
    expect(viewBox()[2]).toBeLessThan(w);

    frame.dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true, cancelable: true }));
    await tick();
    expect(viewBox()[2]).toBeCloseTo(w);

    frame.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true, cancelable: true }));
    await tick();
    frame.dispatchEvent(new KeyboardEvent("keydown", { key: "0", bubbles: true, cancelable: true }));
    await tick();
    expect(viewBox()).toEqual([0, 0, w, model().height]);
    dispose();
  });

  it("Ctrl+wheel zooms; plain wheel does not", async () => {
    const { dispose } = setup();
    await tick();
    const [, , w] = viewBox();

    svg().dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 }));
    await tick();
    expect(viewBox()[2]).toBe(w);

    svg().dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, ctrlKey: true, deltaY: -100, clientX: 10, clientY: 10 }),
    );
    await tick();
    expect(viewBox()[2]).toBeLessThan(w);
    dispose();
  });
});

describe("GraphMapView drag", () => {
  it("a drag pans and does not navigate; a plain click on a node does", async () => {
    const onSelect = vi.fn();
    const { dispose } = setup(onSelect);
    await tick();
    const [x0, y0] = viewBox();

    // pointerId: MouseEvent em jsdom não expõe o campo; define via Object.defineProperty.
    const withPointerId = (type: string, clientX: number, clientY: number) => {
      const ev = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      Object.defineProperty(ev, "pointerId", { value: 7 });
      Object.defineProperty(ev, "pointerType", { value: "mouse" });
      return ev;
    };

    const node = document.querySelector<SVGGElement>('g[role="link"]')!;
    node.dispatchEvent(withPointerId("pointerdown", 100, 100));
    await tick();
    node.dispatchEvent(withPointerId("pointermove", 160, 140));
    await tick();
    node.dispatchEvent(withPointerId("pointerup", 160, 140));
    await tick();
    node.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(onSelect).not.toHaveBeenCalled();
    const [x1, y1] = viewBox();
    expect(x1).toBeLessThan(x0);
    expect(y1).toBeLessThan(y0);

    // Clique sem arrasto continua navegando.
    const node2 = document.querySelector<SVGGElement>('g[role="link"]')!;
    node2.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await tick();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toMatchObject({ project: expect.any(String) });
    dispose();
  });

  it("Enter on a node still navigates", async () => {
    const onSelect = vi.fn();
    const { dispose } = setup(onSelect);
    await tick();
    const node = document.querySelector<SVGGElement>('g[role="link"]')!;
    node.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await tick();
    expect(onSelect).toHaveBeenCalledTimes(1);
    dispose();
  });
});
