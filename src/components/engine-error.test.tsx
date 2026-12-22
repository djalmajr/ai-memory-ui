import { render } from "@solidjs/web";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { EngineError } from "./engine-error";

// Fatia B2, grupo erros do engine (renderização): mensagem conhecida vira
// texto do catálogo no idioma ativo; mensagem desconhecida de `ApiError`
// mostra a recusa genérica e o texto original num quadro recolhido (a decisão da
// fatia); erro não-ApiError mantém o texto cru sem o rótulo genérico.

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mountError(error: unknown): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <EngineError error={error} />, host);
  await tick();
  return dispose;
}

function collapsibleByText(text: string) {
  const trigger = Array.from(document.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(text),
  );
  return { trigger, root: trigger?.closest('[data-slot="collapsible"]') };
}

afterEach(() => {
  document.body.innerHTML = "";
  switchLocale("en");
});

describe("scope-page-reader: o EngineError traduz o conhecido e esconde o original do desconhecido num detalhe", () => {
  it("mensagem conhecida vira texto do catálogo (pt-BR)", async () => {
    switchLocale("pt-BR");
    const dispose = await mountError(new ApiError(404, "page not found"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Página não encontrada.");
    expect(text).not.toContain("page not found");
    expect(document.querySelector('[data-slot="collapsible"]')).toBeNull();
    dispose();
  });

  it("mensagem desconhecida de ApiError: recusa genérica + quadro recolhido com o original", async () => {
    switchLocale("pt-BR");
    const dispose = await mountError(new ApiError(500, "walrus exceeded capacity"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("O servidor recusou a operação.");
    const { trigger, root: details } = collapsibleByText("Mensagem original do servidor");
    expect(trigger).toBeDefined();
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain("walrus exceeded capacity");
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(details?.querySelector("pre")?.textContent).toContain(
      "walrus exceeded capacity",
    );
    dispose();
  });

  it("erro não-ApiError mantém o texto original sem o rótulo de recusa", async () => {
    switchLocale("pt-BR");
    const dispose = await mountError(new TypeError("Failed to fetch"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Failed to fetch");
    expect(text).not.toContain("O servidor recusou a operação.");
    expect(document.querySelector('[data-slot="collapsible"]')).toBeNull();
    dispose();
  });

  it("B-F5: o componente acompanha a troca do error (retry com classe diferente)", async () => {
    // A sonda da revisão B: com `error` num signal, 404 "page not found" →
    // troca para 403 root-only e para 500 "walrus…". O mapeamento é derivado
    // (memo lido nos bindings): antes ele era lido uma vez no corpo do
    // componente e o texto do primeiro erro ficava (regressão do B2 — o JSX
    // antigo lia `{errorText(page$.error)}` de forma reativa).
    switchLocale("pt-BR");
    const [error, setError] = createSignal<unknown>(new ApiError(404, "page not found"));
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(() => <EngineError error={error()} />, host);
    await tick();
    expect(document.body.textContent).toContain("Página não encontrada.");

    setError(new ApiError(403, "admin operation is root-only in multi-user mode"));
    await tick();
    expect(document.body.textContent).toContain(
      "Operação administrativa somente para root no modo multiusuário.",
    );
    expect(document.body.textContent).not.toContain("Página não encontrada.");

    // Desconhecida de ApiError: recusa genérica + original no detalhe.
    setError(new ApiError(500, "walrus exceeded capacity"));
    await tick();
    expect(document.body.textContent).toContain("O servidor recusou a operação.");
    expect(document.body.textContent).toContain("walrus exceeded capacity");
    const { trigger, root: details } = collapsibleByText("Mensagem original do servidor");
    expect(trigger).toBeDefined();
    expect(
      details?.textContent,
      "o original vai para o detalhe",
    ).toContain("walrus exceeded capacity");
    trigger?.click();
    await tick();
    expect(trigger?.getAttribute("aria-expanded")).toBe("true");
    expect(details?.querySelector("pre")?.hasAttribute("hidden")).toBe(false);

    // Fora do mapa de ApiError: texto original, sem o rótulo de recusa.
    setError(new TypeError("Failed to fetch"));
    await tick();
    expect(document.body.textContent).toContain("Failed to fetch");
    expect(document.body.textContent).not.toContain("O servidor recusou a operação.");
    expect(document.querySelector('[data-slot="collapsible"]')).toBeNull();
  });
});