import { describe, expect, it } from "vitest";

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
});
