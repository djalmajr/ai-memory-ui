import { render } from "@solidjs/web";
import { createComponent } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// A-F1 + A-F4 (revisão A) + F1 (rodada 2): a cola das rotas com a URL.
//
// A-F1: URL digitada, colada ou de favorito não pode descartar o valor. O
// parser próprio do roteador (`parseSearch` de `~/lib/search-params`, usado
// pelo `createAppRouter`) só interpreta JSON quando o valor começa por `{`
// ou `[`; todo o resto fica string — `?period=30`, `?q=123` e `?q=true`
// chegam ao `validateSearch` como texto, e a normalização `searchText`
// continua a defesa compartilhada (string vazia sai). Os testes abaixo
// percorrem o parser REAL do roteador com esses valores e afirmam a
// normalização.
// F1 (rodada 2): a escrita (`searchSerializer`) e a volta têm de ser a
// identidade para texto que parece número (`2.0`, `1e3`, `null`…) — a sonda
// da revisão virou teste.
// A-F4: a ligação de cada rota — `validateSearch` (leitura) + `navigate`
// (escrita com `replace`, omissão do valor padrão, remoção do parâmetro ao
// limpar) — num teste por rota. O componente da rota é executado com o
// roteador mockado (busca/params/navegação sob controle do teste) e as telas
// são mockadas para capturar as props: os callbacks capturados são os do
// código de produção da rota.

const h = vi.hoisted(() => ({
  captured: {} as Record<string, Record<string, unknown>>,
  routerState: {
    navigate: [] as Array<Record<string, unknown>>,
    params: {} as Record<string, string>,
    search: {} as Record<string, unknown>,
  },
}));

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    // O `createFileRoute` capturado devolve o objeto com `options` (por onde
    // o teste lê o `validateSearch` declarado) e os hooks da rota sob
    // controle: `useSearch`/`useParams` leem o estado do teste e
    // `useNavigate` grava as chamadas de escrita.
    createFileRoute:
      (path: string) =>
      (options: Record<string, unknown>) => ({
        options: { ...options, id: path },
        useParams: () => () => h.routerState.params,
        useSearch: () => () => h.routerState.search,
        useNavigate: () => (nav: Record<string, unknown>) => {
          h.routerState.navigate.push(nav);
        },
      }),
  };
});

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: true,
    isError: false,
    isFetching: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
  useInvalidate: () => vi.fn(),
}));

// As telas capturam as props (o teste afirma a leitura) e não montam nada.
vi.mock("~/screens/sessions-by-agent", () => ({
  SessionsByAgentScreen: (props: Record<string, unknown>) => {
    h.captured.sessionsByAgent = props;
    return null;
  },
}));
vi.mock("~/screens/activity", () => ({
  ActivityScreen: (props: Record<string, unknown>) => {
    h.captured.activity = props;
    return null;
  },
}));
vi.mock("~/screens/backups", () => ({
  BackupsScreen: (props: Record<string, unknown>) => {
    h.captured.backups = props;
    return null;
  },
}));
vi.mock("~/screens/my-sessions", () => ({
  MySessionsScreen: (props: Record<string, unknown>) => {
    h.captured.mySessions = props;
    return null;
  },
}));
vi.mock("~/screens/users", () => ({
  UsersScreen: (props: Record<string, unknown>) => {
    h.captured.users = props;
    return null;
  },
}));
vi.mock("~/screens/workspaces", () => ({
  WorkspacesScreen: (props: Record<string, unknown>) => {
    h.captured.workspaces = props;
    return null;
  },
}));
vi.mock("~/screens/config", () => ({
  ConfigScreen: (props: Record<string, unknown>) => {
    h.captured.config = props;
    return null;
  },
}));
vi.mock("~/screens/server-overview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("~/screens/server-overview")>()),
  ServerOverviewScreen: (props: Record<string, unknown>) => {
    h.captured.overview = props;
    return null;
  },
}));
vi.mock("~/screens/scope-wiki", () => ({
  ScopeWikiScreen: (props: Record<string, unknown>) => {
    h.captured.scopeWiki = props;
    return null;
  },
}));
vi.mock("~/screens/scope-messages", () => ({
  ScopeMessagesScreen: (props: Record<string, unknown>) => {
    h.captured.scopeMessages = props;
    return null;
  },
}));
vi.mock("~/screens/scope-sessions", () => ({
  ScopeSessionsScreen: (props: Record<string, unknown>) => {
    h.captured.scopeSessions = props;
    return null;
  },
}));
vi.mock("~/screens/scope-handoffs", () => ({
  ScopeHandoffsScreen: (props: Record<string, unknown>) => {
    h.captured.scopeHandoffs = props;
    return null;
  },
}));
vi.mock("~/screens/scope-pending", () => ({
  ScopePendingScreen: (props: Record<string, unknown>) => {
    h.captured.scopePending = props;
    return null;
  },
}));
vi.mock("~/screens/workspace-detail", () => ({
  WorkspaceDetailScreen: (props: Record<string, unknown>) => {
    h.captured.workspaceDetail = props;
    return null;
  },
}));
vi.mock("~/screens/scope-page", () => ({
  ScopePageScreen: (props: Record<string, unknown>) => {
    h.captured.scopePage = props;
    return null;
  },
}));

import { searchSerializer, parseSearch, searchText } from "~/lib/search-params";

// o parser real é o do `createAppRouter` (`src/router.ts`) — o mesmo módulo
// que o roteador de produção usa.

import { Route as ActivityRoute } from "~/routes/activity";
import { Route as BackupsRoute } from "~/routes/backups";
import { Route as ConfigRoute } from "~/routes/config";
import { Route as OverviewRoute } from "~/routes/index";
import { Route as MySessionsRoute } from "~/routes/my-sessions";
import { Route as UsersRoute } from "~/routes/users";
import { Route as WorkspacesIndexRoute } from "~/routes/workspaces.index";
import { Route as WorkspaceRoute } from "~/routes/workspaces.$workspace";
import { Route as PagesRoute } from "~/routes/s.$workspace.$project.pages.$";
import { Route as WikiRoute } from "~/routes/s.$workspace.$project.index";
import { Route as MessagesRoute } from "~/routes/s.$workspace.$project.messages";
import { Route as ScopeSessionsRoute } from "~/routes/s.$workspace.$project.sessions";
import { Route as HandoffsRoute } from "~/routes/s.$workspace.$project.handoffs";
import { Route as PendingRoute } from "~/routes/s.$workspace.$project.pending";
import { Route as SessionsRoute } from "~/routes/sessions";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** O parser real do roteador (`parseSearch` do `createAppRouter`) sobre uma query string. */
function parse(query: string): Record<string, unknown> {
  return parseSearch(query) as Record<string, unknown>;
}

/** O `validateSearch` declarado na rota (o tipo do roteador é uma união de
 *  validadores; as rotas deste app declaram a forma de função). */
function validate(route: { options: { validateSearch?: unknown } }, search: Record<string, unknown>): unknown {
  return (route.options.validateSearch as (s: Record<string, unknown>) => unknown)(search);
}

const SCOPE_PARAMS = { project: "projA", workspace: "wsA" };

async function mountRoute(component: unknown): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(() => createComponent(component as never, {} as never), host);
  await tick();
}

type RouteModule = {
  options: { component: unknown; validateSearch?: (s: Record<string, unknown>) => unknown };
};

/** Aplica o updater de `search` capturado no navigate a um prev dado. */
function appliedSearch(nav: Record<string, unknown>, prev: Record<string, unknown>): unknown {
  const updater = nav.search as (p: Record<string, unknown>) => unknown;
  return updater(prev);
}

afterEach(() => {
  document.body.innerHTML = "";
  h.captured = {};
  h.routerState.navigate = [];
  h.routerState.params = {};
  h.routerState.search = {};
  vi.clearAllMocks();
});

describe("F1 (rodada 2): o parser próprio do roteador mantém texto como string", () => {
  it("parseSearch não faz JSON.parse em escalares — o valor volta string", () => {
    // O parser próprio (createAppRouter): só `{`/`[` viram JSON; o resto fica
    // string — `?period=30` e `?q=123` chegam ao `validateSearch` como texto.
    const parsedPeriod = parse("?period=30");
    expect(parsedPeriod.period).toBe("30");
    expect(parse("?q=123").q).toBe("123");
    expect(parse("?q=true").q).toBe("true");
    expect(parse("?q=abc").q).toBe("abc");

    // Os parâmetros lidos como número antes (`period`) continuam aceitando a
    // string — o conjunto de períodos é o mesmo.
    expect(validate(SessionsRoute, parsedPeriod)).toEqual({ period: "30" });
    expect(validate(ActivityRoute, parsedPeriod)).toEqual({ period: "30" });
    expect(validate(SessionsRoute, parse("?period=0"))).toEqual({
      period: "0",
    });
    // Fora do conjunto de períodos: descartado (comportamento antigo mantido).
    expect(validate(SessionsRoute, parse("?period=14"))).toEqual({});

    // As rotas de busca: `?q=123` e `?q=true` voltam como texto.
    expect(validate(UsersRoute, parse("?q=123"))).toEqual({
      q: "123",
    });
    expect(validate(BackupsRoute, parse("?q=true"))).toEqual({
      q: "true",
    });
    // `?q=abc` já passava como string — continua passando.
    expect(validate(WikiRoute, parse("?q=abc"))).toEqual({
      q: "abc",
    });
    // Objeto/array no parâmetro: não é texto — descartado.
    expect(validate(MySessionsRoute, { q: { a: 1 } })).toEqual({});
    expect(validate(MySessionsRoute, parse("?q="))).toEqual({});
  });

  it("searchText é a normalização compartilhada (string vazia e primitivos)", () => {
    expect(searchText("abc")).toBe("abc");
    expect(searchText("")).toBeUndefined();
    expect(searchText(30)).toBe("30");
    expect(searchText(true)).toBe("true");
    expect(searchText(false)).toBe("false");
    expect(searchText(null)).toBeUndefined();
    expect(searchText(undefined)).toBeUndefined();
    expect(searchText({})).toBeUndefined();
    expect(searchText([1])).toBeUndefined();
  });

  it("a URL escrita sem aspas volta pelo parser real e o validateSearch devolve o texto", () => {
    // Escrita (searchSerializer do createAppRouter): strings sem aspas.
    expect(searchSerializer({ period: "30", q: "abc" })).toBe("?period=30&q=abc");
    expect(searchSerializer({ q: "123" })).toBe("?q=123");
    expect(searchSerializer({})).toBe("");
    expect(searchSerializer({ q: undefined })).toBe("");

    // Simetria: o parser próprio lê `?q=123` como a string "123" — a ida e
    // volta é a identidade (com o parser padrão o valor voltava number e o
    // `validateSearch` normalizava; texto como `2.0` se perdia — F1r2).
    const reparsed = parse(searchSerializer({ q: "123" }));
    expect(reparsed.q).toBe("123");
    expect(validate(UsersRoute, reparsed)).toEqual({ q: "123" });

    // Objetos continuam JSON na ESCRITA (o serializer só troca o
    // comportamento das strings); na volta o parse string-only devolve o
    // texto — ninguém passa objeto/vetor como search (F4 rodada 3).
    expect(searchSerializer({ filter: { a: 1 } })).toBe("?filter=%7B%22a%22%3A1%7D");
    expect(parse(searchSerializer({ filter: { a: 1 } }))).toEqual({
      filter: '{"a":1}',
    });
  });

  it("F1 (rodada 2): a sonda da revisão dá identidade em todos os casos", () => {
    // A sonda da revisão da rodada 2: texto que parece número não pode se
    // perder na ida e volta (escrita sem aspas → parse próprio →
    // `validateSearch`). Antes do parser próprio: `1.0`→`1`, `1.10`→`1.1`,
    // `2.0`→`2`, `1e3`→`1000`, `null`→undefined, o id longo arredondava.
    const PROBES = [
      "1.0",
      "1.10",
      "2.0",
      "1e3",
      "null",
      "12345678901234567890",
      "007",
      "1.",
      "-0",
      "0.50",
      "true",
      "abc",
    ];
    for (const typed of PROBES) {
      const url = searchSerializer({ q: typed });
      const reparsed = parse(url);
      expect(reparsed.q, `parse de ${JSON.stringify(typed)}`).toBe(typed);
      const validated = validate(UsersRoute, reparsed) as { q?: string };
      expect(validated, `validate de ${JSON.stringify(typed)}`).toEqual({ q: typed });
      // Identidade completa: serialize → parse → validate devolve o texto.
      expect(validated.q).toBe(typed);
    }
  });

  it("texto que fecha como JSON volta string — sem JSON.parse (F4 rodada 3)", () => {
    // Entrada hostil: o parse nunca quebra e nunca muda o tipo.
    expect(parse("?q=%7Babc").q).toBe("{abc");
    expect(parse("?q=%5B1%2C").q).toBe("[1,");
    // JSON válido também permanece string: o valor não vira array/objeto e
    // o `searchText` da rota não o descarta (ida e volta exata).
    expect(parse("?q=%5B%5D").q).toBe("[]");
    expect(parse("?q=%5B1%5D").q).toBe("[1]");
    expect(parse("?q=%7B%7D").q).toBe("{}");
    expect(parse("?q=%7B%22a%22%3A1%7D").q).toBe('{"a":1}');
    expect(validate(UsersRoute, parse("?q=%5B%5D"))).toEqual({ q: "[]" });
    expect(validate(UsersRoute, parse("?q=%7B%22a%22%3A1%7D"))).toEqual({
      q: '{"a":1}',
    });
  });
});

describe("A-F4: a ligação das rotas com a URL (validateSearch + navigate)", () => {
  it("/sessions: lê ?period=/?q= e escreve com replace, omite o padrão e remove o vazio", async () => {
    h.routerState.search = { period: "30", q: "abc" };
    await mountRoute(SessionsRoute.options.component);
    expect(h.captured.sessionsByAgent?.period).toBe("30");
    expect(h.captured.sessionsByAgent?.query).toBe("abc");

    const onPeriodChange = h.captured.sessionsByAgent?.onPeriodChange as (p: string) => void;
    const onQueryChange = h.captured.sessionsByAgent?.onQueryChange as (q: string) => void;

    onPeriodChange("30");
    expect(h.routerState.navigate).toHaveLength(1);
    // `replace: true` — sem entrada no histórico.
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ period: "30" });

    // O padrão (7) não vai para a URL.
    onPeriodChange("7");
    expect(appliedSearch(h.routerState.navigate[1]!, {})).toEqual({});

    onQueryChange("abc");
    expect(appliedSearch(h.routerState.navigate[2]!, {})).toEqual({ q: "abc" });

    // Limpar remove o parâmetro (não deixa `?q=` vazio).
    onQueryChange("");
    expect(appliedSearch(h.routerState.navigate[3]!, {})).toEqual({});

    // A escrita preserva o que já estava na URL (prev).
    onQueryChange("x");
    expect(appliedSearch(h.routerState.navigate[4]!, { period: "30" })).toEqual({
      period: "30",
      q: "x",
    });
  });

  it("/activity: lê ?period=/?q= e escreve com replace (o mesmo contrato de /sessions)", async () => {
    h.routerState.search = { period: "0", q: "123" };
    await mountRoute(ActivityRoute.options.component);
    expect(h.captured.activity?.period).toBe("0");
    expect(h.captured.activity?.query).toBe("123");

    const onPeriodChange = h.captured.activity?.onPeriodChange as (p: string) => void;
    const onQueryChange = h.captured.activity?.onQueryChange as (q: string) => void;
    onPeriodChange("30");
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ period: "30" });
    onQueryChange("zzz");
    expect(appliedSearch(h.routerState.navigate[1]!, {})).toEqual({ q: "zzz" });
    onQueryChange("");
    expect(appliedSearch(h.routerState.navigate[2]!, {})).toEqual({});
  });

  it("/config: lê ?tab= e escreve com replace, omitindo o padrão (general)", async () => {
    h.routerState.search = { tab: "derived" };
    await mountRoute(ConfigRoute.options.component);
    expect(h.captured.config?.tab).toBe("derived");
    const onTabChange = h.captured.config?.onTabChange as (t: string) => void;
    onTabChange("derived");
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ tab: "derived" });
    onTabChange("general");
    expect(appliedSearch(h.routerState.navigate[1]!, {})).toEqual({});
  });

  it("/ (visão geral): lê ?tab=, recusa aba desconhecida e omite o resumo", async () => {
    h.routerState.search = { tab: "attention" };
    await mountRoute(OverviewRoute.options.component);
    expect(h.captured.overview?.tab).toBe("attention");
    const onTabChange = h.captured.overview?.onTabChange as (t: string) => void;
    onTabChange("activity");
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ tab: "activity" });
    onTabChange("summary");
    expect(appliedSearch(h.routerState.navigate[1]!, { tab: "activity" })).toEqual({ tab: undefined });
    expect(validate(OverviewRoute, { tab: "attention" })).toEqual({ tab: "attention" });
    expect(validate(OverviewRoute, { tab: "summary" })).toEqual({});
    expect(validate(OverviewRoute, { tab: "outra" })).toEqual({});
  });

  it("/messages do escopo: lê ?q=/?tab= e escreve os dois com replace", async () => {
    h.routerState.params = SCOPE_PARAMS;
    h.routerState.search = { q: "abc", tab: "outbox" };
    await mountRoute(MessagesRoute.options.component);
    expect(h.captured.scopeMessages?.query).toBe("abc");
    expect(h.captured.scopeMessages?.tab).toBe("outbox");
    const onTabChange = h.captured.scopeMessages?.onTabChange as (t: string) => void;
    const onQueryChange = h.captured.scopeMessages?.onQueryChange as (q: string) => void;
    onTabChange("outbox");
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ tab: "outbox" });
    onTabChange("inbox");
    expect(appliedSearch(h.routerState.navigate[1]!, {})).toEqual({});
    onQueryChange("x");
    expect(appliedSearch(h.routerState.navigate[2]!, {})).toEqual({ q: "x" });
    onQueryChange("");
    expect(appliedSearch(h.routerState.navigate[3]!, {})).toEqual({});
  });

  it("/workspaces/$workspace: lê ?tab= (overview/danger) e escreve com replace, omitindo projects", async () => {
    h.routerState.params = { workspace: "wsA" };
    h.routerState.search = { tab: "danger" };
    await mountRoute(WorkspaceRoute.options.component);
    // O componente da rota passa o tab ao guard, que o repassa à tela.
    expect(h.captured.workspaceDetail?.tab).toBe("danger");
    const onTabChange = h.captured.workspaceDetail?.onTabChange as (t: string) => void;
    onTabChange("overview");
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ tab: "overview" });
    onTabChange("projects");
    expect(appliedSearch(h.routerState.navigate[1]!, {})).toEqual({});
  });

  it("/pages/$ do escopo: lê ?mode=edit (normalizado) para editing", async () => {
    h.routerState.params = { ...SCOPE_PARAMS, _splat: "notes/a.md" };
    h.routerState.search = { mode: "edit" };
    await mountRoute(PagesRoute.options.component);
    expect(h.captured.scopePage?.editing).toBe(true);
    expect(h.captured.scopePage?.path).toBe("notes/a.md");
    // `?mode=` numérico não é "edit": editing falso (sem escrita de mode).
    h.captured = {};
    h.routerState.search = { mode: 0 };
    await mountRoute(PagesRoute.options.component);
    expect(h.captured.scopePage?.editing).toBe(false);
  });

  // As rotas de ?q= seguem o mesmo contrato de escrita (replace + remoção do
  // vazio) — uma por rota, com o validateSearch percorrendo o parser real.
  const Q_ROUTES: Array<{ name: string; route: unknown; screen: string }> = [
    { name: "/backups", route: BackupsRoute, screen: "backups" },
    { name: "/my-sessions", route: MySessionsRoute, screen: "mySessions" },
    { name: "/users", route: UsersRoute, screen: "users" },
    { name: "/workspaces/", route: WorkspacesIndexRoute, screen: "workspaces" },
    { name: "/s/$ws/$proj/ (wiki)", route: WikiRoute, screen: "scopeWiki" },
    { name: "/s/$ws/$proj/sessions", route: ScopeSessionsRoute, screen: "scopeSessions" },
    { name: "/s/$ws/$proj/handoffs", route: HandoffsRoute, screen: "scopeHandoffs" },
    { name: "/s/$ws/$proj/pending", route: PendingRoute, screen: "scopePending" },
  ];

  it.each(Q_ROUTES)("$name: lê ?q= normalizado e escreve com replace removendo o vazio", async ({ route, screen }) => {
    const routeModule = route as unknown as RouteModule;
    // A-F1: o parser real com número/booleano normaliza.
    expect(validate(routeModule, parse("?q=123"))).toEqual({
      q: "123",
    });
    expect(validate(routeModule, parse("?q=abc"))).toEqual({
      q: "abc",
    });
    h.routerState.params = SCOPE_PARAMS;
    h.routerState.search = { q: "abc" };
    await mountRoute(routeModule.options.component);
    expect(h.captured[screen]?.query).toBe("abc");
    const onQueryChange = h.captured[screen]?.onQueryChange as (q: string) => void;
    onQueryChange("xyz");
    expect(h.routerState.navigate[0]?.replace).toBe(true);
    expect(appliedSearch(h.routerState.navigate[0]!, {})).toEqual({ q: "xyz" });
    onQueryChange("");
    expect(appliedSearch(h.routerState.navigate[1]!, {})).toEqual({});
  });
});