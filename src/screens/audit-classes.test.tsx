import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { FindingsTable, ScopeFilter } from "./audit";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("Auditoria: gatilho Escopo segue o padrão da grade", () => {
  it("sem fundo fixo: só hover/open (hover:bg-background + aria-expanded:bg-background)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <ScopeFilter
          applied={undefined}
          partial={false}
          project=""
          workspace=""
          onApply={() => true}
          onClear={() => {}}
          onProject={() => {}}
          onWorkspace={() => {}}
        />
      ),
      host,
    );
    await tick();

    const trigger = document.querySelector<HTMLElement>("[aria-haspopup], button");
    // O primeiro botão da árvore é o gatilho do popover.
    const btn = Array.from(document.querySelectorAll("button")).find((b) =>
      b.className.includes("rounded-lg"),
    );
    expect(btn).not.toBeUndefined();
    const tokens = btn!.className.split(/\s+/);
    expect(tokens).not.toContain("bg-background");
    expect(tokens).toContain("hover:bg-background");
    expect(tokens).toContain("aria-expanded:bg-background");
    expect(trigger).not.toBeNull();
    dispose();
  });
});

describe("Auditoria Relatórios: cabeçalhos com a mesma fonte", () => {
  it("nenhum th da tabela de achados tem text-xs (Páginas igualado às demais)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <FindingsTable
          empty="vazio"
          rows={[
            { kind: "dup", severity: "warning", message: "msg", pages: ["a.md", "b.md"], detail: null },
          ]}
        />
      ),
      host,
    );
    await tick();

    const heads = Array.from(document.querySelectorAll("th"));
    expect(heads.length).toBeGreaterThanOrEqual(4);
    for (const th of heads) {
      expect(th.className.split(/\s+/)).not.toContain("text-xs");
    }
    expect(document.body.textContent).toContain("a.md");
    dispose();
  });
});
