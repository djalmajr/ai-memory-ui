import { describe, expect, it } from "vitest";

import { crumbItems, pageCopyText, scopeCopyText, scopeGroups, serverGroups } from "~/components/shell";
import type { NavGroup } from "~/components/shell";
import type { Tier } from "~/lib/auth";
import { shouldLoadAdminOverview } from "~/screens/server-overview";

// A sidebar é a fronteira visível de capability: oferecer um item que o engine
// vai recusar é mentira de UI. Por isso as asserções são a lista COMPLETA por
// tier — verificar só ausência de um item deixaria links errados passarem.
function targets(groups: NavGroup[]): string[] {
  return groups.flatMap((group) => group.items.map((item) => item.to));
}

const SCOPE = { workspace: "default", project: "scratch" };

const SERVER_PUBLIC = ["/", "/workspaces", "/help", "/graph"];
const SERVER_MONITORING = ["/sessions", "/activity", "/audit"];
const SERVER_ADMIN = ["/ops", "/backups", "/config"];
const SERVER_SELF_SERVICE = ["/access", "/my-sessions"];

describe("sidebar de servidor", () => {
  it("root vê tudo, com Usuários", () => {
    expect(targets(serverGroups("root"))).toEqual([
      "/",
      "/workspaces",
      "/help",
      ...SERVER_MONITORING,
      "/graph",
      ...SERVER_SELF_SERVICE,
      "/users",
      "/ops",
      "/backups",
      "/config",
    ]);
  });
  // `Capability::UserManagement` é root-only inclusive no modo anônimo:
  // credenciais nativas e usuários não podem ser oferecidos sem root humano.
  it("anonymous-admin não vê Acesso nem Usuários", () => {
    expect(targets(serverGroups("anonymous-admin"))).toEqual([
      "/",
      "/workspaces",
      "/help",
      ...SERVER_MONITORING,
      "/graph",
      ...SERVER_ADMIN,
    ]);
  });

  // Um item só: em Monitoramento para quem administra, em Conta para as outras pessoas.
  it("os casos do assistente aparecem uma vez, no grupo de cada pessoa, e só quando o servidor os guarda", () => {
    const groupsWithCases = (tier: Tier, cases: boolean) =>
      serverGroups(tier, { cases })
        .filter((group) => targets([group]).includes("/assistant-cases"))
        .map((group) => targets([group]));
    expect(groupsWithCases("root", true)).toEqual([[...SERVER_MONITORING, "/assistant-cases", "/graph"]]);
    expect(groupsWithCases("anonymous-admin", true)).toEqual([[...SERVER_MONITORING, "/assistant-cases", "/graph"]]);
    expect(groupsWithCases("user", true)).toEqual([[...SERVER_SELF_SERVICE, "/assistant-cases"]]);
    expect(groupsWithCases("anonymous", true)).toEqual([]);
    expect(groupsWithCases("root", false)).toEqual([]);
    expect(groupsWithCases("user", false)).toEqual([]);
  });

  // Sessões/Atividade/Auditoria e o grupo Administração são `/admin/*`: para
  // estes degraus o engine responde 401, então nada disso pode ser oferecido.
  it("user vê o autoatendimento, sem monitoramento administrativo nem Administração", () => {
    expect(targets(serverGroups("user"))).toEqual([
      "/",
      "/workspaces",
      "/help",
      "/graph",
      ...SERVER_SELF_SERVICE,
    ]);
  });

  const readOnly: Tier[] = ["anonymous", "must-change-password", "unauthenticated", "unreachable"];
  for (const current of readOnly) {
    it(`${current} só vê leitura pública`, () => {
      expect(targets(serverGroups(current))).toEqual(SERVER_PUBLIC);
    });
  }

  it("mantém o grupo de monitoramento titulado mesmo só com o grafo", () => {
    const groups = serverGroups("user");
    expect(groups).toHaveLength(3);
    expect(groups[1].title?.()).toBeTruthy();
    expect(targets([groups[1]])).toEqual(["/graph"]);
  });
});

describe("sidebar de escopo", () => {
  it("root vê wiki, sessões, handoffs, pending e operações", () => {
    expect(targets(scopeGroups(SCOPE, "root"))).toEqual([
      "/s/$workspace/$project",
      "/s/$workspace/$project/sessions",
      "/s/$workspace/$project/handoffs",
      "/s/$workspace/$project/messages",
      "/s/$workspace/$project/pending",
      "/s/$workspace/$project/ops",
    ]);
  });

  it("anonymous-admin tem a mesma sidebar de escopo do root", () => {
    expect(targets(scopeGroups(SCOPE, "anonymous-admin"))).toEqual(
      targets(scopeGroups(SCOPE, "root")),
    );
  });

  // Modo usuário do protótipo: sem pending/operações, com visão geral do
  // projeto e grafo — ambos leitura de `/api/v1`.
  const readOnly: Tier[] = ["user", "anonymous"];
  for (const current of readOnly) {
    it(`${current} vê visão geral e grafo, sem rotas administrativas`, () => {
      expect(targets(scopeGroups(SCOPE, current))).toEqual([
        "/s/$workspace/$project/overview",
        "/s/$workspace/$project",
        "/s/$workspace/$project/sessions",
        "/s/$workspace/$project/handoffs",
        "/graph",
      ]);
    });
  }

  it("não monta grupo de manutenção fora do admin", () => {
    expect(scopeGroups(SCOPE, "user")).toHaveLength(1);
    expect(scopeGroups(SCOPE, "root")).toHaveLength(2);
  });

  it("carrega os params do escopo em cada item do escopo", () => {
    for (const group of scopeGroups(SCOPE, "root")) {
      for (const item of group.items) {
        if (item.to.includes("$workspace")) {
          expect(item.params).toEqual(SCOPE);
        }
      }
    }
  });

  // O grafo é global (o endpoint não filtra por projeto), então não leva params.
  it("o grafo do modo usuário não leva params de escopo", () => {
    const graph = scopeGroups(SCOPE, "user")[0].items.find((item) => item.to === "/graph");
    expect(graph?.params).toBeUndefined();
  });

  it("mostra a contagem da fila só quando informada", () => {
    const find = (groups: NavGroup[]) =>
      groups[0].items.find((item) => item.to === "/s/$workspace/$project/pending");
    expect(find(scopeGroups(SCOPE, "root", 3))?.badge?.()).toBe(3);
    expect(find(scopeGroups(SCOPE, "root"))?.badge?.()).toBeUndefined();
  });
});

describe("visão geral: chama /admin ou não, por tier", () => {
  it("user não chama /admin (tela própria, sem os blocos 403)", () => {
    expect(shouldLoadAdminOverview("user")).toBe(false);
  });

  it("root e anonymous-admin mantêm a tela administrativa", () => {
    expect(shouldLoadAdminOverview("root")).toBe(true);
    expect(shouldLoadAdminOverview("anonymous-admin")).toBe(true);
  });
});

describe("breadcrumb: só escopo e detalhe de workspace têm faixa", () => {
  type ShellArg = Parameters<typeof crumbItems>[0];
  const server = (extra: Partial<ShellArg>): ShellArg =>
    ({ children: "", heading: "", level: "server", ...extra }) as ShellArg;

  it("tela de servidor não tem breadcrumb", () => {
    expect(crumbItems(server({ screen: "Workspaces" }))).toEqual([]);
    expect(crumbItems(server({ screen: "Acesso" }))).toEqual([]);
    expect(crumbItems(server({}))).toEqual([]);
  });

  it("trilho de um item só (Visão geral) não vira faixa", () => {
    expect(crumbItems(server({ crumb: [{ label: "Visão geral" }], screen: "Visão geral" }))).toEqual([]);
  });

  it("detalhe de workspace tem Workspaces / <workspace> (trilho explícito da tela)", () => {
    const items = crumbItems(
      server({
        crumb: [{ label: "Workspaces", to: "/workspaces" }, { label: "centralit" }],
      }),
    );
    expect(items).toHaveLength(2);
    expect(items[0].to).toBe("/workspaces");
    expect(items[1].label).toBe("centralit");
  });

  it("escopo tem Workspaces / workspace / projeto / tela", () => {
    const items = crumbItems({
      children: "",
      heading: "",
      level: "scope",
      scope: { workspace: "centralit", project: "agility-v2" },
      screen: "Wiki",
    } as ShellArg);
    expect(items).toHaveLength(4);
    expect(items[0].to).toBe("/workspaces");
    expect(items[1]).toMatchObject({ label: "centralit", to: "/workspaces/$workspace" });
    expect(items[2]).toMatchObject({ label: "agility-v2", to: "/s/$workspace/$project" });
    expect(items[3].label).toBe("Wiki");
  });
});

describe("texto copiado pelo botão de copiar caminho", () => {
  it("escopo copia workspace/project (nomes reais, sem o rótulo da tela)", () => {
    expect(scopeCopyText({ workspace: "default", project: "scratch" })).toBe("default/scratch");
  });

  it("página copia o path da página na wiki, sem prefixo de escopo", () => {
    expect(pageCopyText("notes/foo.md")).toBe("notes/foo.md");
  });
});
