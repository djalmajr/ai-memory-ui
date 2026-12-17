import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { ConfigBody } from "~/screens/config";
import type { ProviderRoleHealthSnapshot, StatusReport } from "~/lib/admin-types";
import { switchLocale } from "~/lib/i18n";

// Fatia B2, grupo telas de servidor (J3-F6, J4-F2): os cartões LLM e
// Embedding de /config ficavam vazios quando o engine não tem provedor
// configurado (provider/modelo nulos no `GET /admin/status`) — o bloco trazia
// só os rótulos. Agora o cartão mostra o provedor/modelo que a API devolve ou
// "Não configurado".

const tick = () => new Promise((r) => setTimeout(r, 0));

const UNSET: ProviderRoleHealthSnapshot = { dim: null, model: null, provider: null, status: "ok" };

function statusWith(llm: ProviderRoleHealthSnapshot, embedding: ProviderRoleHealthSnapshot): StatusReport {
  return {
    bind: "127.0.0.1:0",
    counts: { observations: 0, pages_all: 0, pages_latest: 0, sessions: 0 },
    data_dir: "/data",
    db_path: "/data/db.sqlite",
    derived: {
      embedding_rows: 0,
      embedding_triples: [],
      links_from_latest_pages: 0,
      latest_pages_missing_embeddings: 0,
      observations_fts_rows: 0,
      observations_rows: 0,
      pages_fts_rows: 0,
      pages_rows: 0,
      stale_links_from_latest_pages: 0,
      unresolved_links_from_latest_pages: 0,
    },
    ingest: {},
    providers: { embedding, llm },
    version: "1.32.2",
  };
}

async function mountStatus(status: StatusReport): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <ConfigBody status={status} />, host);
  await tick();
  await tick();
  return dispose;
}

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(() => {
  document.body.innerHTML = "";
  switchLocale("en");
});

describe("backups-checkpoints: os cartões de provedor mostram o que a API devolve ou 'Não configurado'", () => {
  it("sem provedor configurado: LLM e Embedding dizem 'Não configurado' (pt-BR)", async () => {
    switchLocale("pt-BR");
    const dispose = await mountStatus(statusWith(UNSET, UNSET));
    const unset = document.querySelectorAll('[data-testid="provider-unset"]');
    expect(unset.length).toBe(2);
    for (const el of Array.from(unset)) {
      expect(el.textContent).toBe("Não configurado");
    }
    dispose();
  });

  it("com provedores configurados: os cartões mostram o provedor e o modelo da API", async () => {
    const dispose = await mountStatus(
      statusWith(
        { dim: 1536, model: "text-embedding-x", provider: "openai", status: "ok" },
        { dim: 1, model: "embed-m", provider: "embed-p", status: "ok" },
      ),
    );
    expect(document.querySelector('[data-testid="provider-unset"]')).toBeNull();
    const text = document.body.textContent ?? "";
    expect(text).toContain("openai");
    expect(text).toContain("text-embedding-x");
    expect(text).toContain("1536");
    expect(text).toContain("embed-p");
    expect(text).toContain("embed-m");
    dispose();
  });

  it("cartão configurado mostra provider/dim; o não configurado segue rotulado", async () => {
    const dispose = await mountStatus(
      statusWith({ dim: 768, model: null, provider: "local", status: "ok" }, UNSET),
    );
    const text = document.body.textContent ?? "";
    expect(text).toContain("local");
    expect(text).toContain("768");
    // Só o cartão Embedding fica como "Not configured" (locale base EN).
    const unset = document.querySelectorAll('[data-testid="provider-unset"]');
    expect(unset.length).toBe(1);
    expect(unset[0]?.textContent).toBe("Not configured");
    dispose();
  });
});