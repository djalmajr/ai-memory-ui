import { describe, expect, it } from "vitest";

// Grupo 9 da fatia B1 (r9-F8, r9-F12, r9-F3): as subtelas legadas caíam na
// Wiki e os segmentos extras se perdiam. A tabela cobre o mapeamento completo
// de `/projects/...` (decisão B1-10, atualizada pela decisão B-F8 do
// orquestrador: `ops` entra na tabela; um único segmento desconhecido vai
// para a Wiki; dois segmentos ou mais abrem o leitor) — inclusive os casos
// recusados (r9-F2/r9-F4, maiúsculas não são normalizadas: o engine é
// case-sensitive).

import { legacyProjectTarget } from "~/routes/projects.$.tsx";

const WS = "e2e-ws";
const PROJ = "e2e-proj";
const SCOPE = { project: PROJ, workspace: WS };

describe("legacy-project-url-cutover: o mapeamento das URLs antigas (tabela de casos)", () => {
  it("/projects sem segmentos → lista de workspaces", () => {
    expect(legacyProjectTarget([])).toEqual({ to: "/workspaces", replace: true });
  });

  it("/projects/{ws} → detalhe do workspace", () => {
    expect(legacyProjectTarget([WS])).toEqual({
      params: { workspace: WS },
      replace: true,
      to: "/workspaces/$workspace",
    });
  });

  it("/projects/{ws}/{proj} → Wiki do escopo", () => {
    expect(legacyProjectTarget([WS, PROJ])).toEqual({ params: SCOPE, replace: true, to: "/s/$workspace/$project" });
  });

  // r9-F8/r9-F12: subtelas legadas perdiam o segmento e caíam na Wiki.
  // B-F8: a tabela cobre todas as subtelas que existem hoje em
  // `src/routes/s.$workspace.$project.*`, incluindo `ops`.
  it.each(["handoffs", "messages", "ops", "overview", "pending", "sessions"])(
    "/projects/{ws}/{proj}/%s → subtela equivalente em /s/",
    (sub) => {
      expect(legacyProjectTarget([WS, PROJ, sub])).toEqual({
        params: SCOPE,
        replace: true,
        to: `/s/$workspace/$project/${sub}`,
      });
    },
  );

  it("/projects/{ws}/{proj}/graph → rota global /graph (não tem variante de escopo)", () => {
    expect(legacyProjectTarget([WS, PROJ, "graph"])).toEqual({ to: "/graph", replace: true });
  });

  it("/projects/{ws}/{proj}/pages/{caminho} preserva o caminho do documento", () => {
    expect(legacyProjectTarget([WS, PROJ, "pages", "notes", "e2e-seed.md"])).toEqual({
      params: { _splat: "notes/e2e-seed.md", ...SCOPE },
      replace: true,
      to: "/s/$workspace/$project/pages/$",
    });
  });

  it("/projects/{ws}/{proj}/pages sem caminho → Wiki do escopo", () => {
    expect(legacyProjectTarget([WS, PROJ, "pages"])).toEqual({
      params: SCOPE,
      replace: true,
      to: "/s/$workspace/$project",
    });
  });

  // B-F8: um único segmento desconhecido não é caminho de página — vai para
  // a Wiki do escopo (a regra anterior, r9-F3, mandava para o leitor, que
  // devolvia "Página não encontrada" para um bookmark antigo).
  it("/projects/{ws}/{proj}/{segmento-único-desconhecido} → Wiki do escopo", () => {
    expect(legacyProjectTarget([WS, PROJ, "e2e-proj"])).toEqual({
      params: SCOPE,
      replace: true,
      to: "/s/$workspace/$project",
    });
  });

  it("caminho de vários segmentos vira o splat do leitor", () => {
    expect(legacyProjectTarget([WS, PROJ, "notes", "a", "b.md"])).toEqual({
      params: { _splat: "notes/a/b.md", ...SCOPE },
      replace: true,
      to: "/s/$workspace/$project/pages/$",
    });
  });

  it("segmento extra após subtela mapeada (dois segmentos) também é preservado no leitor", () => {
    expect(legacyProjectTarget([WS, PROJ, "sessions", "xyz"])).toEqual({
      params: { _splat: "sessions/xyz", ...SCOPE },
      replace: true,
      to: "/s/$workspace/$project/pages/$",
    });
  });

  // Decisão B1-11 (recusado): maiúsculas não são normalizadas — o router
  // case-sensitive segue caindo no not-found; a rota só repassa os segmentos.
  it("segmentos com maiúsculas são repassados como vieram (sem normalização)", () => {
    expect(legacyProjectTarget(["E2E-WS", "E2E-PROJ", "sessions"])).toEqual({
      params: { project: "E2E-PROJ", workspace: "E2E-WS" },
      replace: true,
      to: "/s/$workspace/$project/sessions",
    });
  });
});