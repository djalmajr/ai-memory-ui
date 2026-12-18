import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import type {
  EmbeddingTripleCount,
  ProviderRoleHealthSnapshot,
  StatusReport,
} from "~/lib/admin-types";

import { ConfigBody, tripleSituation } from "./config";

// jsdom não tem ResizeObserver, que primitivos da tela usam.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const READONLY_NOTE =
  "Read-only — the engine does not expose effective configuration and never serves its own secrets. Bind, providers and decay change in the server's compose/env.";

function statusFixture(): StatusReport {
  return {
    version: "test",
    bind: "127.0.0.1:1",
    data_dir: "/tmp/data",
    db_path: "/tmp/data/db",
    counts: { pages_latest: 1, pages_all: 2, sessions: 3, observations: 4 },
    derived: {},
    providers: { llm: {}, embedding: {} },
    storage: null,
  } as unknown as StatusReport;
}

afterEach(() => {
  document.body.innerHTML = "";
});

const embedding: ProviderRoleHealthSnapshot = {
  provider: "openai",
  model: "m1",
  dim: 3,
} as ProviderRoleHealthSnapshot;

function triple(over: Partial<EmbeddingTripleCount> = {}): EmbeddingTripleCount {
  return { provider: "openai", model: "m1", dim: 3, count: 5, ...over } as EmbeddingTripleCount;
}

describe("config: situação explícita da tripla de embedding", () => {
  it("tripla igual à atual é current (Em dia)", () => {
    expect(tripleSituation(triple(), embedding)).toBe("current");
  });

  it("provider/modelo/dim diferente é stale (Obsoleto)", () => {
    expect(tripleSituation(triple({ provider: "other" }), embedding)).toBe("stale");
    expect(tripleSituation(triple({ model: "m0" }), embedding)).toBe("stale");
    expect(tripleSituation(triple({ dim: 2 }), embedding)).toBe("stale");
  });

  it("sem embedding atual (provider/modelo/dim todos nulos) é unknown, nunca Em dia", () => {
    const none = { provider: null, model: null, dim: null } as unknown as ProviderRoleHealthSnapshot;
    expect(tripleSituation(triple({ provider: "x" }), none)).toBe("unknown");
  });

  it("a nota somente-leitura não está no corpo da aba; vira popover do botão 'Sobre esta configuração' ao lado de Provedores", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <ConfigBody status={statusFixture()} />, host);
    await new Promise((r) => setTimeout(r, 0));

    // Nenhum parágrafo do corpo carrega a nota (ela só existe no popover fechado).
    const paragraphs = Array.from(host.querySelectorAll("p")).map((p) => p.textContent?.trim());
    expect(paragraphs).not.toContain(READONLY_NOTE);
    expect(host.textContent).not.toContain(READONLY_NOTE);

    const about = host.querySelector<HTMLButtonElement>('button[aria-label="About this configuration"]');
    expect(about, "botão Sobre ao lado de Provedores").not.toBeNull();
    const headingRow = about!.closest("div");
    expect(headingRow?.querySelector("h2")?.textContent).toBe("Providers");

    // B2 (r7-F10/J1-F9): o tooltip de hover/focus saiu; o botão é um popover
    // que abre por clique (e por Enter no browser) e fecha com Esc.
    about!.click();
    await new Promise((r) => setTimeout(r, 0));
    const popover = document.querySelector('[data-slot="popover-content"]');
    expect(popover?.textContent).toContain(READONLY_NOTE);
    dispose();
  });

  it("provider nulo com modelo/dim presentes compara o que há", () => {
    const partial = { provider: null, model: "m1", dim: 3 } as unknown as ProviderRoleHealthSnapshot;
    expect(tripleSituation(triple(), partial)).toBe("current");
    expect(tripleSituation(triple({ model: "m0" }), partial)).toBe("stale");
    expect(tripleSituation(triple({ dim: 2 }), partial)).toBe("stale");
  });
});
