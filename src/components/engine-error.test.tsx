import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { ApiError } from "~/lib/api";
import { switchLocale } from "~/lib/i18n";

import { EngineError } from "./engine-error";

// Fatia B2, grupo erros do engine (renderização): mensagem conhecida vira
// texto do catálogo no idioma ativo; mensagem desconhecida de `ApiError`
// mostra a recusa genérica e o texto original num `<details>` (a decisão da
// fatia); erro não-ApiError mantém o texto cru sem o rótulo genérico.

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mountError(error: unknown): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <EngineError error={error} />, host);
  await tick();
  return dispose;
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
    expect(document.querySelector("details")).toBeNull();
    dispose();
  });

  it("mensagem desconhecida de ApiError: recusa genérica + <details> com o original", async () => {
    switchLocale("pt-BR");
    const dispose = await mountError(new ApiError(500, "walrus exceeded capacity"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("O servidor recusou a operação.");
    const details = document.querySelector("details");
    expect(details).not.toBeNull();
    expect(details?.textContent).toContain("walrus exceeded capacity");
    expect(details?.querySelector("summary")?.textContent).toContain(
      "Mensagem original do servidor",
    );
    dispose();
  });

  it("erro não-ApiError mantém o texto original sem o rótulo de recusa", async () => {
    switchLocale("pt-BR");
    const dispose = await mountError(new TypeError("Failed to fetch"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Failed to fetch");
    expect(text).not.toContain("O servidor recusou a operação.");
    expect(document.querySelector("details")).toBeNull();
    dispose();
  });
});