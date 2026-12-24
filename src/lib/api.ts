import {
  fixtureBriefing,
  fixtureListPages,
  fixtureNames,
  fixtureProjectOverview,
  fixtureProjects,
  fixtureReadPage,
  fixtureRecent,
  fixtureSearch,
  fixtureWorkspaceOverview,
  fixtureWorkspaces,
} from "~/lib/fixtures";
import type {
  ApiPage,
  BriefingSnapshot,
  CrossProjectEdge,
  GraphResponse,
  NameMatches,
  PageSummary,
  ProjectKey,
  ProjectSummary,
  SearchScope,
  SearchHit,
  WorkspaceOverview,
  WorkspaceSummary,
} from "~/lib/types";

import { csrfHeaders } from "~/lib/auth";
import { API_ROOT } from "~/lib/base-path";

// Modo de preview offline: `VITE_FIXTURES=1 npm run dev` serve dados de exemplo
// (lib/fixtures.ts) sem precisar de um ai-memory rodando. Inerte em produção.
const USE_FIXTURES = import.meta.env.DEV && import.meta.env.VITE_FIXTURES === "1";

export class ApiError extends Error {
  status: number;
  /** O código que algumas recusas do engine trazem junto da mensagem. */
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  const response = await fetch(`${API_ROOT}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(isMutation ? csrfHeaders() : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) {
        message = payload.error;
      }
    } catch {
      // Keep the HTTP status fallback when the body is not JSON.
    }
    throw new ApiError(response.status, message);
  }

  return (await response.json()) as T;
}

function segment(value: string): string {
  return encodeURIComponent(value);
}

export function listProjects(): Promise<ProjectSummary[]> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureProjects);
  }
  return requestJson<ProjectSummary[]>("/projects");
}

// GET /api/v1/graph — resolved cross-project dependency edges (page→page,
// each carrying both endpoints' workspace/project). The graph view
// aggregates these into a project-level dependency graph.
const FIXTURE_GRAPH_EDGES: CrossProjectEdge[] = [
  {
    from_workspace: "default",
    from_project: "app",
    from_path: "concepts/dep.md",
    to_workspace: "default",
    to_project: "infra",
    to_path: "runbooks/02.md",
  },
];

export function graph(): Promise<GraphResponse> {
  if (USE_FIXTURES) {
    return Promise.resolve({ edges: FIXTURE_GRAPH_EDGES });
  }
  return requestJson<GraphResponse>("/graph");
}

export function listProjectsForWorkspace(workspace: string): Promise<ProjectSummary[]> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureProjects.filter((project) => project.workspace_name === workspace));
  }
  const params = new URLSearchParams({ workspace });
  return requestJson<ProjectSummary[]>(`/projects?${params.toString()}`);
}

export function listWorkspaces(): Promise<WorkspaceSummary[]> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureWorkspaces);
  }
  return requestJson<WorkspaceSummary[]>("/workspaces");
}

/** `null` esconde a seção. Com `keep` a tela já tem o dado, e só a rota ausente
 * o apaga: outra falha é da atualização, e a tela fica com o que tinha. */
function overviewFallback(keep = false): (error: unknown) => null {
  return (error) => {
    if (keep && !(error instanceof ApiError && error.status === 404)) throw error;
    return null;
  };
}

// Handoff + briefing de workspace + saúde da memória, via
// GET /api/v1/workspaces/{workspace}/overview (fork ai-memory). Em um backend
// sem esse endpoint, degrada p/ null (as seções do overview somem).
export function workspaceOverview(
  workspace: string,
  options: { keep?: boolean } = {},
): Promise<WorkspaceOverview | null> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureWorkspaceOverview(workspace));
  }
  return requestJson<WorkspaceOverview>(`/workspaces/${segment(workspace)}/overview`).catch(
    overviewFallback(options.keep),
  );
}

// Handoff + briefing + saúde escopados a um projeto, via
// GET /api/v1/workspaces/{ws}/projects/{proj}/overview (fork ai-memory). Em um
// backend sem esse endpoint, degrada p/ null (handoff/saúde do projeto somem).
export function projectOverview(
  key: ProjectKey,
  limit = 8,
  options: { keep?: boolean } = {},
): Promise<WorkspaceOverview | null> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureProjectOverview(key));
  }
  return requestJson<WorkspaceOverview>(
    `/workspaces/${segment(key.workspace)}/projects/${segment(key.project)}/overview?limit=${limit}`,
  ).catch(overviewFallback(options.keep));
}

export function listPages(key: ProjectKey): Promise<PageSummary[]> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureListPages(key));
  }
  return requestJson<PageSummary[]>(
    `/workspaces/${segment(key.workspace)}/projects/${segment(key.project)}/pages`,
  );
}

export function readPage(key: ProjectKey, path: string): Promise<ApiPage> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureReadPage(key, path));
  }
  return requestJson<ApiPage>(
    `/workspaces/${segment(key.workspace)}/projects/${segment(key.project)}/pages/${path
      .split("/")
      .map(segment)
      .join("/")}`,
  );
}

export function recentPages(key: ProjectKey, limit = 8): Promise<PageSummary[]> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureRecent(key, limit));
  }
  return requestJson<PageSummary[]>(
    `/workspaces/${segment(key.workspace)}/projects/${segment(key.project)}/recent?limit=${limit}`,
  );
}

export function briefing(key: ProjectKey, limit = 8): Promise<BriefingSnapshot> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureBriefing(key));
  }
  return requestJson<BriefingSnapshot>(
    `/workspaces/${segment(key.workspace)}/projects/${segment(key.project)}/briefing?limit=${limit}`,
  );
}

export function searchPages(
  query: string,
  options: SearchOptions = {},
  limit = 12,
): Promise<SearchHit[]> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureSearch(query, options.scopes?.[0] ?? options.key ?? null));
  }
  if (options.scopes?.length) {
    return requestJson<SearchHit[]>("/search", {
      body: JSON.stringify({
        limit,
        q: query,
        scopes: options.scopes.map((scope) => ({
          project: scope.project,
          workspace: scope.workspace,
        })),
      }),
      headers: { "Content-Type": "application/json" },
      method: "POST",
    });
  }
  const params = new URLSearchParams({ q: query, limit: String(limit) });
  if (options.key) {
    params.set("workspace", options.key.workspace);
    params.set("project", options.key.project);
  }
  return requestJson<SearchHit[]>(`/search?${params.toString()}`);
}

// GET /api/v1/names — projetos e páginas pelo nome, enquanto a pessoa digita. Um
// engine sem a rota responde 404 (`ApiError`), e quem chama decide o que fazer.
export function findNames(query: string, limit = 8, signal?: AbortSignal): Promise<NameMatches> {
  if (USE_FIXTURES) {
    return Promise.resolve(fixtureNames(query, limit));
  }
  return requestJson<NameMatches>(`/names?${new URLSearchParams({ q: query, limit: String(limit) }).toString()}`, { signal });
}

interface SearchOptions {
  key?: ProjectKey | null;
  scopes?: SearchScope[];
}
