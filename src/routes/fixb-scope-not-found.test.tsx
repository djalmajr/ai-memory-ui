import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 10 da fatia B1 (r9-F1, r8-F6): escopo/workspace que o engine diz não
// existir viravam detalhe fake vazio (breadcrumb e tudo montado a partir dos
// params da rota). Os guards das rotas de workspace e escopo reagem ao 404 do
// engine e mostram o estado de não encontrado — sem breadcrumb nem detalhe.

const h = vi.hoisted(() => {
  // A classe vive no hoisted: as fábricas de `vi.mock` rodam antes das
  // declarações de módulo (hoisting) e não podem tocar uma classe em TDZ.
  class ApiErrorStub extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
      this.name = "ApiError";
    }
  }
  return {
    // Estado por chave de consulta: "error404" | "pages" | "missing" | "exists" | "pending" | "error"
    ApiErrorStub,
    existsState: "exists" as string,
    guardCfgs: [] as Array<Record<string, unknown>>,
    pagesState: "pages" as string,
  };
});

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory() as Record<string, unknown>;
    // B-F7: o teste da chamada leve do guard lê a config gravada (retry).
    h.guardCfgs.push(cfg);
    const queryKey = cfg.queryKey as unknown[];
    const key = JSON.stringify(queryKey);
    const refetch = vi.fn(async () => undefined);
    const base = { error: null, isError: false, refetch };
    if (queryKey[0] === "recent") {
      if (h.pagesState === "error404") {
        return { ...base, data: undefined, error: new h.ApiErrorStub(404, "workspace not found"), isError: true, isPending: false };
      }
      if (h.pagesState === "pending") {
        return { ...base, data: undefined, isError: false, isPending: true };
      }
      if (h.pagesState === "error") {
        return { ...base, data: undefined, error: new h.ApiErrorStub(500, "boom"), isError: true, isPending: false };
      }
      return { ...base, data: [], isError: false, isPending: false };
    }
    if (queryKey[0] === "workspace-exists") {
      if (h.existsState === "pending") {
        return { ...base, data: undefined, isError: false, isFetching: true, isPending: true };
      }
      if (h.existsState === "error") {
        return { ...base, data: undefined, error: new h.ApiErrorStub(500, "boom"), isError: true, isFetching: false, isPending: false };
      }
      if (h.existsState === "stale-missing") {
        // `false` em cache sendo atualizado (logo após um rename): não decide.
        return { ...base, data: false, isError: false, isFetching: true, isPending: false };
      }
      return {
        ...base,
        data: h.existsState === "missing" ? false : true,
        isError: false,
        isFetching: false,
        isPending: false,
      };
    }
    void key;
    return { ...base, data: undefined, isError: false, isFetching: false, isPending: false };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/api", () => ({
  ApiError: h.ApiErrorStub,
  listPages: vi.fn(async () => []),
  listWorkspaces: vi.fn(async () => []),
  recentPages: vi.fn(async () => []),
}));

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  // `createFileRoute` e afins vêm do módulo real (registrarem a rota é
  // inerte fora do router); só o `Outlet` vira marcador.
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Outlet: () => <div data-testid="outlet-marker" />,
  };
});

vi.mock("~/screens/not-found", () => ({
  // O estado de não encontrado em si é o `NotFoundScreen` do router
  // (notFoundComponent); aqui basta provar QUE o guard o escolhe.
  NotFoundScreen: () => <div data-testid="not-found-marker" />,
}));

vi.mock("~/screens/workspace-detail", () => ({
  WorkspaceDetailScreen: () => <div data-testid="workspace-detail-marker" />,
}));

import { ScopeExistsGuard } from "~/routes/s.$workspace.$project.route";
import { WorkspaceExistsGuard } from "~/routes/workspaces.$workspace";
import { listPages, recentPages } from "~/lib/api";

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mount(factory: () => JSX.Element): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(factory, host);
  await tick();
  await tick();
}

const marker = (id: string) => document.querySelector(`[data-testid="${id}"]`);

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  h.guardCfgs = [];
  h.pagesState = "pages";
  h.existsState = "exists";
});

describe("legacy-project-url-cutover: o escopo inexistente mostra o não encontrado", () => {
  it("escopo: 404 do engine → não encontrado, sem Outlet (breadcrumb/detalhe)", async () => {
    h.pagesState = "error404";
    await mount(() => <ScopeExistsGuard project="e2e-proj" workspace="nao-existe" />);
    expect(marker("not-found-marker")).not.toBeNull();
    expect(marker("outlet-marker")).toBeNull();
  });

  it("escopo: existente → a tela do escopo monta (controle)", async () => {
    h.pagesState = "pages";
    await mount(() => <ScopeExistsGuard project="e2e-proj" workspace="e2e-ws" />);
    expect(marker("outlet-marker")).not.toBeNull();
    expect(marker("not-found-marker")).toBeNull();
  });

  it("escopo: pendente → nem tela nem not-found (espera o engine)", async () => {
    h.pagesState = "pending";
    await mount(() => <ScopeExistsGuard project="e2e-proj" workspace="e2e-ws" />);
    expect(marker("outlet-marker")).toBeNull();
    expect(marker("not-found-marker")).toBeNull();
  });

  it("escopo: erro transitório (não 404) não bloqueia — a tela cuida do erro", async () => {
    h.pagesState = "error";
    await mount(() => <ScopeExistsGuard project="e2e-proj" workspace="e2e-ws" />);
    expect(marker("outlet-marker")).not.toBeNull();
    expect(marker("not-found-marker")).toBeNull();
  });

  it("escopo: a existência é checada pela chamada leve (recent, limit 1) e sem retry (B-F7)", async () => {
    h.pagesState = "pages";
    await mount(() => <ScopeExistsGuard project="e2e-proj" workspace="e2e-ws" />);
    const guardCfg = h.guardCfgs.find((cfg) => (cfg.queryKey as unknown[])[0] === "recent");
    expect(guardCfg, "o guard consulta a chamada leve").toBeDefined();
    // O não encontrado não espera o retry do client (QueryClient retry: 1).
    expect(guardCfg?.retry).toBe(false);
    // A chamada leve é `recent` com limit 1 — não a lista completa de páginas.
    await (guardCfg?.queryFn as () => Promise<unknown>)();
    expect(recentPages).toHaveBeenCalledWith({ project: "e2e-proj", workspace: "e2e-ws" }, 1);
    expect(listPages).not.toHaveBeenCalled();
  });

  it("workspace: ausente da lista → não encontrado (r9-F1: sem detalhe fake vazio)", async () => {
    h.existsState = "missing";
    await mount(() => <WorkspaceExistsGuard workspace="nao-existe" />);
    expect(marker("not-found-marker")).not.toBeNull();
    expect(marker("workspace-detail-marker")).toBeNull();
  });

  it("workspace: presente na lista → detalhe monta (controle)", async () => {
    h.existsState = "exists";
    await mount(() => <WorkspaceExistsGuard workspace="e2e-ws" />);
    expect(marker("workspace-detail-marker")).not.toBeNull();
    expect(marker("not-found-marker")).toBeNull();
  });

  it("workspace: `false` em cache sendo atualizado (pós-rename) não decide not-found", async () => {
    h.existsState = "stale-missing";
    await mount(() => <WorkspaceExistsGuard workspace="e2e-ws-renomeado" />);
    expect(marker("not-found-marker")).toBeNull();
    expect(marker("workspace-detail-marker")).toBeNull();
  });

  it("workspace: erro de consulta não bloqueia", async () => {
    h.existsState = "error";
    await mount(() => <WorkspaceExistsGuard workspace="e2e-ws" />);
    expect(marker("workspace-detail-marker")).not.toBeNull();
    expect(marker("not-found-marker")).toBeNull();
  });
});