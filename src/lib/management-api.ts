import { ApiError } from "~/lib/api";
import type { AssistantProposal } from "~/lib/assistant-api";
import { csrfHeaders } from "~/lib/auth";
import { BASE_PATH } from "~/lib/base-path";
import type { ObservationRecord } from "~/lib/scope-api";

// Cliente de `/management/v1/*` (autoatendimento): só sessão humana por
// cookie — qualquer `Authorization: Bearer` é recusado pelo engine. Mesmo
// esqueleto de `admin-api.ts`: `credentials:"include"`, CSRF só em mutação,
// `ApiError{status,message}` lendo `payload.error`.

export interface MyCredential {
  id: string;
  user_id: string;
  label: string;
  preview?: string | null;
  created_at: number;
  last_used_at?: number | null;
  expires_at?: number | null;
  revoked_at?: number | null;
}

/** `POST /management/v1/credentials`: segredo (`aim_…`) uma única vez. */
export interface CreatedMyCredential {
  id: string;
  token: string;
}

export interface MyProject {
  workspace_id: string;
  workspace_name: string;
  project_id: string;
  project_name: string;
  page_count: number;
  session_count: number;
  observation_count: number;
  open_session_count: number;
  last_updated: string | number;
  last_activity: string | number;
}

export interface MySessionSummary {
  session_id: string;
  cwd: string | null;
  agent_kind: string;
  started_at: string;
  ended_at: string | null;
  observation_count: number;
  actor_user: string | null;
  consolidation?: unknown;
  usage?: unknown;
}

export interface MySessionsResponse {
  sessions: MySessionSummary[];
  page_size: number;
}

export interface MySessionObservationsResponse {
  records: ObservationRecord[];
  total: number;
  elided_other_scope: number;
  page_size: number;
}

export interface PurgeMySessionReport {
  dry_run: boolean;
  observations_deleted: number;
  handoffs_deleted: number;
  pages_deleted: number;
  auto_improve_runs_deleted: number;
  removed_paths: string[];
  collateral_observations_deleted: number;
  collateral_handoffs_denulled: number;
  files_deleted: number;
  files_failed: number;
}

/**
 * "Recurso desligado" só quando a rota não existe: um 404 com `error` de
 * escopo ou de página é um erro comum com a mensagem do engine — a rota
 * existe e respondeu. Os códigos `code`/`detail` são anexados pelo cliente
 * abaixo para não confundir `not_found` com uma rota ausente.
 */
const SCOPE_NOT_FOUND_MESSAGES = new Set([
  "project not found",
  "session not found",
  "credential not found",
]);

type ManagementError = ApiError & { code?: string; detail?: string };

export function isManagementRouteMissing(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.status === 405) return true;
  if (error.status !== 404) return false;
  const managementError = error as ManagementError;
  // Só o code JSON do engine distingue "recurso inexistente" de rota
  // ausente. Texto livre de proxy não deve mudar o comportamento antigo.
  if (managementError.code === "not_found") return false;
  if (SCOPE_NOT_FOUND_MESSAGES.has(error.message)) return false;
  return true;
}

async function managementFetch(path: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const isMutation = ["POST", "PUT", "PATCH", "DELETE"].includes(method);
  const response = await fetch(`${BASE_PATH}/management/v1${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...(isMutation ? csrfHeaders() : {}),
      ...init?.headers,
    },
  });
  // Com a interface na raiz, a rota desligada no engine cai na página da SPA:
  // 200 com HTML. Para quem chama, é a mesma rota ausente do 404.
  if (response.ok && response.headers.get("Content-Type")?.includes("text/html")) {
    return new Response(null, { status: 404, statusText: "Not Found" });
  }
  return response;
}

async function managementError(response: Response): Promise<ApiError> {
  const fallback = `${response.status} ${response.statusText}`;
  let message = fallback;
  let code: string | undefined;
  let detail: string | undefined;
  try {
    const text = await response.text();
    if (text) {
      try {
        const payload = JSON.parse(text) as { error?: unknown; message?: unknown } | null;
        if (typeof payload?.error === "string") {
          code = payload.error;
          message = payload.error;
        } else {
          message = text;
        }
        if (typeof payload?.message === "string") detail = payload.message;
      } catch {
        // 401 do host e 400 do extractor chegam como texto puro.
        message = text.trim() || fallback;
      }
    }
  } catch {
    // Keep the HTTP status fallback when the body cannot be read.
  }
  const error = new ApiError(response.status, message) as ManagementError;
  if (code !== undefined) error.code = code;
  if (detail !== undefined) error.detail = detail;
  return error;
}

async function managementRequest<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await managementFetch(path, init);
  if (!response.ok) throw await managementError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function json(body: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

const PAGE_PROPOSAL_ROUTES = {
  write_page: "/pages/write",
  patch_page: "/pages/patch",
  delete_page: "/pages/delete",
} as const;

/** Confirma uma proposta pela rota fixa da sua ação. O caminho, o escopo e o
 * corpo nunca são usados para montar a URL; o `body` vai intacto. */
export async function confirmPageProposal(proposal: AssistantProposal): Promise<unknown> {
  const route = PAGE_PROPOSAL_ROUTES[proposal.action];
  if (!route) throw new Error("invalid page proposal action");
  return managementRequest<unknown>(route, json(proposal.body));
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const encoded = search.toString();
  return encoded ? `?${encoded}` : "";
}

/* ---------- chaves próprias ---------- */

export function myCredentials(): Promise<MyCredential[]> {
  return managementRequest<{ credentials: MyCredential[] }>("/credentials").then(
    (r) => r.credentials ?? [],
  );
}

export function createMyCredential(label: string): Promise<CreatedMyCredential> {
  return managementRequest<CreatedMyCredential>("/credentials", json({ label }));
}

export function renameMyCredential(
  id: string,
  label: string,
): Promise<{ id: string; label: string }> {
  return managementRequest<{ id: string; label: string }>(
    `/credentials/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label }),
    },
  );
}

/** 404 = chave de outro usuário, desconhecida ou já revogada (não vaza existência). */
export function revokeMyCredential(id: string): Promise<void> {
  return managementRequest<void>(`/credentials/${encodeURIComponent(id)}/revoke`, {
    method: "POST",
  });
}

/* ---------- sessões próprias ---------- */

export function myProjects(): Promise<MyProject[]> {
  return managementRequest<{ projects: MyProject[] }>("/projects").then((r) => r.projects ?? []);
}

export function mySessions(
  workspace: string,
  project: string,
  offset = 0,
): Promise<MySessionsResponse> {
  return managementRequest<MySessionsResponse>(
    `/sessions${query({ workspace, project, offset })}`,
  );
}

export function mySessionObservations(
  id: string,
  workspace: string,
  project: string,
  offset = 0,
): Promise<MySessionObservationsResponse> {
  return managementRequest<MySessionObservationsResponse>(
    `/sessions/${encodeURIComponent(id)}/observations${query({ workspace, project, offset })}`,
  );
}

export function purgeMySession(
  id: string,
  input: { workspace: string; project: string; dry_run?: boolean; confirm?: boolean },
): Promise<PurgeMySessionReport> {
  return managementRequest<PurgeMySessionReport>(
    `/sessions/${encodeURIComponent(id)}/purge`,
    json(input),
  );
}
