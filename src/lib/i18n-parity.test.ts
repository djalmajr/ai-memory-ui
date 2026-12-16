import { describe, expect, it } from "vitest";

// Paridade de chaves entre os catálogos-fonte: o Paraglide compila fallback
// silencioso para o inglês quando falta uma chave num locale, então só a
// comparação das chaves dos três JSON pega a falta (F2 da revisão).
const catalogs = import.meta.glob("../../messages/*.json", {
  eager: true,
  import: "default",
}) as Record<string, Record<string, string>>;

function keysOf(file: string): string[] {
  const path = Object.keys(catalogs).find((key) => key.endsWith(`/${file}`));
  if (!path) throw new Error(`catálogo não encontrado: ${file}`);
  return Object.keys(catalogs[path]!).sort();
}

describe("paridade de chaves dos catálogos (en, pt-BR, es)", () => {
  it("pt-BR e es têm exatamente as chaves do en", () => {
    const en = keysOf("en.json");
    expect(en.length).toBeGreaterThan(0);
    expect(keysOf("pt-BR.json")).toEqual(en);
    expect(keysOf("es.json")).toEqual(en);
  });
});
