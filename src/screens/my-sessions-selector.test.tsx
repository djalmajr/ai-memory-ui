import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { MyProject } from "~/lib/management-api";
import { ProjectSelector } from "./my-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea da lista usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function project(i: number): MyProject {
  return {
    workspace_id: `ws-${i}`,
    workspace_name: "centralit",
    project_id: `p-${i}`,
    project_name: `projeto-${String(i).padStart(2, "0")}`,
    page_count: 0,
    session_count: 0,
    observation_count: 0,
    open_session_count: 0,
    last_updated: "",
    last_activity: "",
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("ProjectSelector: destaque por teclado", () => {
  it("rola o item destacado para dentro da lista ao descer com a seta", async () => {
    // jsdom não implementa scrollIntoView: registra quem foi rolado.
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.id);
    });
    const projects = Array.from({ length: 20 }, (_, i) => project(i));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <ProjectSelector projects={projects} value={null} onChange={() => {}} />,
      host,
    );
    await tick();
    document.querySelector<HTMLElement>("#my-sessions-project")!.click();
    await tick();
    const input = document.querySelector<HTMLInputElement>('[role="listbox"] input')!;
    expect(input).not.toBeNull();
    for (let i = 0; i < 12; i++) {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    }
    await tick();
    expect(scrolled.at(-1)).toBe("my-sessions-project-option-12");
    dispose();
  });
});
