import { describe, expect, it } from "vitest";

import { gen, property } from "@anomaly/tear/pbt";
import { propTest } from "@anomaly/tear/pbt/vitest";

import { stripLegacyWebPrefix } from "~/lib/web-prefix";

// F1: com o engine servindo o app na raiz da origem (`<base href="/">`), as
// URLs legadas/externas `/web…` precisam abrir as mesmas telas das da raiz. A
// normalização (tirar o prefixo `/web` antes de criar o router) é pura e
// testável aqui; o caso com `<base href="/web">` (engine com base path) não
// normaliza — coberto pelo guard `basepath === undefined` em `src/index.tsx` e
// pela suíte e2e (as entradas `/web/...` do catálogo passam a funcionar).
describe("stripLegacyWebPrefix — normalização da URL /web", () => {
  it("raiz sozinha não é tocada", () => {
    expect(stripLegacyWebPrefix("/", "", "")).toBeNull();
    expect(stripLegacyWebPrefix("/", "?x=1", "#h")).toBeNull();
  });

  it("/web e /web/ caem em /", () => {
    expect(stripLegacyWebPrefix("/web", "", "")).toBe("/");
    expect(stripLegacyWebPrefix("/web/", "", "")).toBe("/");
  });

  it("/web/<rota> vira /<rota>, preservando query e hash", () => {
    expect(stripLegacyWebPrefix("/web/users", "?x=1", "#h")).toBe("/users?x=1#h");
    expect(stripLegacyWebPrefix("/web/my-sessions", "", "")).toBe("/my-sessions");
    expect(stripLegacyWebPrefix("/web/workspaces/e2e-ws", "", "#frag")).toBe("/workspaces/e2e-ws#frag");
  });

  it("/webhooks NÃO é tratado como /web (prefixo é segmento inteiro)", () => {
    expect(stripLegacyWebPrefix("/webhooks", "", "")).toBeNull();
    expect(stripLegacyWebPrefix("/webhooks/x", "", "")).toBeNull();
    expect(stripLegacyWebPrefix("/webhook", "", "")).toBeNull();
  });

  it("query/hash sobrevivem ao /web puro", () => {
    expect(stripLegacyWebPrefix("/web", "?q=1", "")).toBe("/?q=1");
    expect(stripLegacyWebPrefix("/web", "", "#topo")).toBe("/#topo");
  });

  it("barras iniciais repetidas colapsam (sem URL protocolo-relativo)", () => {
    expect(stripLegacyWebPrefix("/web//x", "", "")).toBe("/x");
    expect(stripLegacyWebPrefix("/web//evil.example/y", "", "")).toBe("/evil.example/y");
    expect(stripLegacyWebPrefix("/web///", "", "")).toBe("/");
  });

  it("prefixo duplo: comportamento atual tira um por chamada (pergunta aberta no relatório C5)", () => {
    expect(stripLegacyWebPrefix("/web/web", "", "")).toBe("/web");
    expect(stripLegacyWebPrefix("/web//web/x", "", "")).toBe("/web/x");
    expect(stripLegacyWebPrefix("/web/web/x", "", "")).toBe("/web/x");
  });
});

// --- Propriedades Tear (/pbt) ------------------------------------------------

// Classes hostis de path (o pathname vem da location — não confiável): barras
// repetidas, quase-prefixos (/webhooks, /webx, /WEB), unicode e o prefixo
// duplo. search/hash só bem-formados ("" ou iniciando em ? / #), como a
// location garante.
const webPathGen = gen.constantFrom(
  "/",
  "/web",
  "/web/",
  "/web//x",
  "/web///",
  "/web//web",
  "/web/web/x",
  "//",
  "///",
  "/webhooks",
  "/webhook",
  "/webx",
  "/WEB",
  "/we",
  "/web1",
  "/users",
  "/users/x",
  "/web /x",
  "/gráfico",
  "/web/a//b",
);
const webSearchGen = gen.constantFrom("", "?q=1", "?a=1&b=2", "?%20");
const webHashGen = gen.constantFrom("", "#h", "#topo", "#%20");

propTest(
  "stripLegacyWebPrefix: resultado nunca começa com // nem perde a / inicial",
  { seed: 20261217 },
  property(webPathGen, webSearchGen, webHashGen, (pathname, search, hash) => {
    const out = stripLegacyWebPrefix(pathname, search, hash);
    if (out === null) return;
    expect(out.startsWith("//"), `out=${out}`).toBe(false);
    expect(out.startsWith("/"), `out=${out}`).toBe(true);
  }),
);

propTest(
  "stripLegacyWebPrefix: null exatamente quando o path não carrega o segmento /web",
  { seed: 20261217 },
  property(webPathGen, webSearchGen, webHashGen, (pathname, search, hash) => {
    // Contrato do docstring: o prefixo precisa ser um segmento inteiro do path.
    const carries = pathname === "/web" || pathname.startsWith("/web/");
    expect(stripLegacyWebPrefix(pathname, search, hash) !== null).toBe(carries);
  }),
);

propTest(
  "stripLegacyWebPrefix: normalização converge — iterar no próprio resultado chega a null",
  { seed: 20261217 },
  property(webPathGen, (pathname) => {
    let current: string | null = pathname;
    for (let i = 0; i < 5; i += 1) {
      const next = stripLegacyWebPrefix(current ?? "", "", "");
      if (next === null) {
        current = null;
        break;
      }
      current = next;
    }
    // Cada aplicação encurta o path (tira um segmento /web), então o laço
    // sempre converge; o prefixo duplo convergiria em duas aplicações.
    expect(current, `path=${pathname}`).toBeNull();
  }),
);
