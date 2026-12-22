import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buttonVariants } from "~/components/ui/button";
import { cn } from "~/lib/utils";

import { FindingsTable, ReportRun, ScopeFilter } from "./audit";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const outlineSet = () => new Set(cn(buttonVariants({ variant: "outline" }), "font-normal").split(/\s+/));

describe("Auditoria: gatilho Escopo segue o padrão da grade", () => {
  it("usa as classes do botão outline, como o Restaurar", async () => {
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
    // `cn` resolve os conflitos do tailwind-merge, como no próprio `Button`.
    for (const cls of cn(buttonVariants({ variant: "outline" }), "font-normal").split(/\s+/)) {
      expect(tokens).toContain(cls);
    }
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

describe("Auditoria: gatilho Relatórios segue o outline do Restaurar", () => {
  it("tem exatamente as classes do outline + font-normal", async () => {
    // O catálogo de projetos não importa aqui: a consulta fica pendente.
    vi.stubGlobal("fetch", () => new Promise(() => {}));
    const host = document.createElement("div");
    document.body.appendChild(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <ReportRun
            curatorPending={false}
            lintPending={false}
            project=""
            workspace=""
            onCurator={() => {}}
            onLint={() => {}}
            onProject={() => {}}
            onWorkspace={() => {}}
          />
        </QueryClientProvider>
      ),
      host,
    );
    await tick();
    const btn = host.querySelector("button");
    expect(btn).not.toBeNull();
    const classes = new Set(btn!.className.split(/\s+/));
    expect([...classes].sort()).toEqual([...outlineSet()].sort());
    dispose();
  });
});
