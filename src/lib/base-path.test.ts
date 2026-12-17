import { afterEach, describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { readBasePath } from "~/lib/base-path";

// readBasePath lê o <meta name="ai-memory-base-path"> que o engine injeta
// (vazio na raiz do host) e devolve o prefixo sem barras no fim. O contrato
// do arquivo: o resultado nunca termina em `/`, exceto quando é vazio.
// jsdom dá um document por arquivo de teste; o meta é refeito a cada execução
// da propriedade e o head é limpo no afterEach.

function setMetaContent(content: string | null): void {
  document.head.replaceChildren();
  const meta = document.createElement("meta");
  meta.setAttribute("name", "ai-memory-base-path");
  if (content !== null) meta.setAttribute("content", content);
  document.head.appendChild(meta);
}

afterEach(() => {
  document.head.replaceChildren();
});

describe("readBasePath: casos determinísticos", () => {
  it("sem meta devolve string vazia", () => {
    document.head.replaceChildren();
    expect(readBasePath()).toBe("");
  });

  it("meta sem atributo content devolve string vazia", () => {
    setMetaContent(null);
    expect(readBasePath()).toBe("");
  });

  it("content vazio continua vazio (não inventa barra)", () => {
    setMetaContent("");
    expect(readBasePath()).toBe("");
  });
});

// --- Propriedade Tear (/pbt) --------------------------------------------------

// Classes hostis: barras repetidas, prefixos reais (/web), unicode, espaço e
// string arbitrária (o conteúdo do meta vem do engine — tratar como não
// confiável).
const contentGen = gen.oneOf(
  gen.constantFrom(
    "",
    "/",
    "//",
    "///",
    "/web",
    "/web/",
    "/web///",
    "/a//b//",
    "/a/",
    "  /x  ",
    "%2F",
    "/gráfico/",
    "https://exemplo/",
  ),
  gen.string({ minLength: 0, maxLength: 12, charset: "ascii_printable" }),
);

propTest(
  "readBasePath: nunca termina em / (exceto vazio) e remove só as barras finais",
  { seed: 20261217 },
  property(contentGen, (content) => {
    setMetaContent(content);
    const out = readBasePath();
    expect(out, `content=${JSON.stringify(content)}`).toBe(content.replace(/\/+$/, ""));
    expect(out === "" || !out.endsWith("/")).toBe(true);
  }),
);