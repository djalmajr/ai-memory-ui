import type { Query, QueryClient } from "@tanstack/solid-query";

import { adminPendingWrites, adminProjects, type ScopeArgs } from "~/lib/admin-api";
import { ApiError } from "~/lib/api";
import { fanOut } from "~/lib/fan-out";
import { currentIdentityEpoch } from "~/lib/query-state";

// Dados do quadro "Requer atenção" da visão geral do servidor: uma requisição
// por projeto, porque o engine não agrega as propostas pendentes.

/** Linha do quadro: pendência de um projeto, ou falha ao consultar um projeto
 *  (404 não gera linha; 401/403/rede derrubam a consulta). */
export type AttentionRow =
  | { kind: "failed"; error: unknown; project: string; workspace: string }
  | { kind: "pending"; pending: number; project: string; workspace: string };

/** O engine devolve no máximo 200 propostas: uma fila desse tamanho pode ser maior. */
export const PENDING_LIMIT = 200;

export const ATTENTION_KEY = ["admin", "attention"] as const;

export async function loadAttention(signal: AbortSignal): Promise<AttentionRow[]> {
  const projects = await adminProjects({ signal });
  const rows = await fanOut(projects, signal, (project, run) =>
    pendingForProject({ project: project.project_name, workspace: project.workspace_name }, run),
  );
  return rows.filter((row): row is AttentionRow => row !== null);
}

async function pendingForProject(
  { project, workspace }: ScopeArgs,
  signal?: AbortSignal,
): Promise<AttentionRow | null> {
  try {
    // `status=pending` é o filtro documentado; sem ele o clamp 200 mistura aprovadas.
    const writes = await adminPendingWrites(
      { project, workspace },
      { limit: PENDING_LIMIT, status: "pending" },
      { signal },
    );
    if (writes.length === 0) return null;
    return { kind: "pending", pending: writes.length, project, workspace };
  } catch (error) {
    // Escopo que 404 é ignorado (projeto sumiu entre /projects e a fila).
    if (error instanceof ApiError && error.status === 404) return null;
    // 401/403 são estado global (sessão expirada, sem permissão) e erro que
    // não é `ApiError` é de rede: os dois rejeitam a consulta inteira.
    if (!(error instanceof ApiError) || error.status === 401 || error.status === 403) throw error;
    // Qualquer outra recusa de UM projeto (400 de escopo ambíguo, 5xx…) vira
    // linha própria no quadro, sem esconder as pendências dos outros projetos.
    return { kind: "failed", error, project, workspace };
  }
}

/** Última atualização pedida por projeto: a resposta de uma anterior é descartada. */
const latest = new Map<string, number>();
let sequence = 0;

/**
 * Refaz só a linha de um projeto, depois de aprovar ou rejeitar uma proposta
 * dele. Uma rodada completa em voo pode ter lido o projeto antes da decisão,
 * então a linha só é gravada com a consulta parada.
 */
export async function refreshAttentionRow(client: QueryClient, scope: ScopeArgs): Promise<void> {
  const cache = client.getQueryCache();
  const query = cache.find<AttentionRow[]>({ exact: true, queryKey: ATTENTION_KEY });
  if (!query) return;
  const key = JSON.stringify([scope.workspace, scope.project]);
  const turn = ++sequence;
  const epoch = currentIdentityEpoch();
  latest.set(key, turn);
  const current = () =>
    latest.get(key) === turn &&
    currentIdentityEpoch() === epoch &&
    cache.get(query.queryHash) === (query as unknown as Query);

  try {
    let row: AttentionRow | null;
    do {
      await idle(client, query);
      if (!current() || query.state.data === undefined) return;
      row = await pendingForProject(scope);
      if (!current()) return;
    } while (query.state.fetchStatus !== "idle");

    const rows = query.state.data;
    if (rows === undefined) return;
    const at = rows.findIndex(
      (item) => item.workspace === scope.workspace && item.project === scope.project,
    );
    const next = rows.slice();
    if (at === -1) {
      if (row) next.push(row);
    } else next.splice(at, 1, ...(row ? [row] : []));
    // `setState` e não `setQueryData`: as outras linhas continuam com a idade
    // que têm, e o aviso de uma atualização que falhou continua na tela.
    query.setState({ data: next });
  } catch {
    // Sem permissão ou sem rede: a contagem antiga não pode ficar como atual.
    // A consulta inteira responde, e o erro dela aparece no quadro.
    if (current()) void client.invalidateQueries({ exact: true, queryKey: ATTENTION_KEY });
  } finally {
    if (latest.get(key) === turn) latest.delete(key);
  }
}

/** Espera a consulta parar de buscar (ou sair do cache). */
function idle(client: QueryClient, query: Query<AttentionRow[]>): Promise<void> {
  if (query.state.fetchStatus === "idle") return Promise.resolve();
  return new Promise((resolve) => {
    const stop = client.getQueryCache().subscribe((event) => {
      if (event.query.queryHash !== query.queryHash) return;
      if (event.type !== "removed" && query.state.fetchStatus !== "idle") return;
      stop();
      resolve();
    });
  });
}
