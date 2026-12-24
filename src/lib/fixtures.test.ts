import { describe, expect, it } from "vitest";

import { fixtureNames } from "~/lib/fixtures";

// O modo de fixtures segue as regras de `GET /api/v1/names`.
const titles = (query: string, limit = 50) => fixtureNames(query, limit).pages.map((page) => page.title);
const projects = (query: string) => fixtureNames(query, 50).projects.map((one) => one.project);

describe("a busca por nome das fixtures", () => {
  it("cada palavra começa uma palavra do nome, sem contar acento nem maiúscula", () => {
    expect(titles("INGESTAO")).toEqual(["Pipeline de ingestão"]);
    expect(titles("gestão")).toEqual([]);
    expect(titles("oauth pk")).toEqual(["ADR-0012 — Auth OAuth PKCE"]);
  });

  it("as palavras podem casar em campos diferentes, e o conteúdo da página não entra", () => {
    expect(titles("ops deploy")).toEqual(["Runbook de deploy"]);
    expect(titles("helm")).toEqual([]);
  });

  it("título que começa com o texto, palavras no título, caminho e por fim o projeto", () => {
    expect(titles("front")).toEqual([
      "Front Manager",
      "Convenções de nomes",
      "ADR-0001 — Stack",
      "Componentes de UI",
      "Theming",
    ]);
    expect(titles("visao")).toEqual(["Smart City — visão geral", "Arquitetura — visão geral"]);
    expect(titles("etl")).toEqual(["Gotchas da ETL", "Pipeline de ingestão"]);
  });

  it("projeto pelo nome e pelo workspace: primeiro o que começa com o texto, depois o mais novo", () => {
    expect(projects("man")).toEqual(["front-manager"]);
    expect(projects("centralit")).toEqual(["smart-city", "front-manager", "ops"]);
    expect(projects("c")).toEqual(["smart-city", "front-manager", "ops"]);
  });

  it("respeita o limite e não acha nada sem letra nem número", () => {
    expect(titles("centralit", 3)).toHaveLength(3);
    expect(fixtureNames("-.", 8)).toEqual({ pages: [], projects: [] });
  });
});
