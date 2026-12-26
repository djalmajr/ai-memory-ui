// "São projetos diferentes" (`/assistant/notices/distinct-projects`): quem administra
// encerra, para todos, o aviso de projetos com o mesmo nome, e pode voltar atrás.

import type { QueryClient } from "@tanstack/solid-query";
import { createSignal, flush, onCleanup } from "solid-js";

import { ApiError, listProjectsForWorkspace } from "~/lib/api";
import { apiErrorFrom, isRecord } from "~/lib/assistant-api";
import { dropNotice, rereadNotices, type AssistantNotice } from "~/lib/assistant-notices";
import { applyServerIdentity, authMe, csrfHeaders, fetchAuthMe, identityKey, onIdentityChange } from "~/lib/auth";
import { API_ROOT } from "~/lib/base-path";
import { fromRfc3339 } from "~/lib/datetime";
import { exclusiveBy } from "~/lib/exclusive";
import { currentIdentityEpoch } from "~/lib/query-state";

/** Quantos projetos o servidor aceita numa decisão. */
const MIN_PROJECTS = 2;
const MAX_PROJECTS = 10;
/** Sem resposta até aqui, a pessoa pode tentar de novo: repetir não muda nada. */
const ANSWER_MS = 30_000;

/** Uma decisão: sempre um par, com os nomes de agora. */
export interface DistinctDecision {
  workspaceId: string;
  workspace: string;
  ids: [string, string];
  names: [string, string];
  /** `null`: o servidor não sabe quem foi, ou o usuário não existe mais. */
  by: string | null;
  at: Date;
}

/** Os projetos de um aviso que dá para declarar diferentes. */
export interface Namesakes {
  ids: string[];
  names: string[];
  workspace: string;
}

type Pair = readonly [string, string];

const isText = (value: unknown): value is string => typeof value === "string" && value !== "";
const isPair = (value: unknown): value is [string, string] => Array.isArray(value) && value.length === 2 && value.every(isText);
const pairKey = (ids: readonly string[]) => [...ids].sort().join(" ");
export const decisionKey = ({ ids }: DistinctDecision) => pairKey(ids);
const pairsOf = (ids: readonly string[]): Pair[] => ids.flatMap((one, at) => ids.slice(at + 1).map((other): Pair => [one, other]));

/** `null` quando não há o que decidir: outro aviso, ou um engine que não manda os ids. */
export function namesakesOf({ kind, params, workspace }: AssistantNotice): Namesakes | null {
  const { project_ids: ids, projects: names } = params;
  if (kind !== "shared_project_name" || workspace === null) return null;
  if (!Array.isArray(ids) || !ids.every(isText) || !Array.isArray(names) || !names.every(isText)) return null;
  if (ids.length < MIN_PROJECTS || ids.length > MAX_PROJECTS || new Set(ids).size < ids.length) return null;
  return names.length === ids.length ? { ids, names, workspace } : null;
}

/** Fora do contrato, nada da resposta vale. */
export function parseDecisions(value: unknown): DistinctDecision[] {
  if (!isRecord(value) || !Array.isArray(value.decisions)) throw new Error("decisions out of contract");
  return value.decisions.map((one: unknown): DistinctDecision => {
    const from = isRecord(one) ? one : {};
    const { decided_at, decided_by, project_ids, projects, workspace, workspace_id } = from;
    const at = isText(decided_at) ? fromRfc3339(decided_at) : null;
    const known = decided_by === null || isText(decided_by);
    if (at === null || !known || !isPair(project_ids) || !isPair(projects) || !isText(workspace) || !isText(workspace_id)) {
      throw new Error("decision out of contract");
    }
    return { at, by: decided_by, ids: project_ids, names: projects, workspace, workspaceId: workspace_id };
  });
}

async function request(method: "DELETE" | "GET" | "POST", body?: { project_ids: readonly string[]; workspace_id: string }) {
  const response = await fetch(`${API_ROOT}/assistant/notices/distinct-projects`, {
    credentials: "include",
    headers: { Accept: "application/json", ...(body && { "Content-Type": "application/json", ...csrfHeaders() }) },
    method,
    signal: AbortSignal.timeout(ANSWER_MS),
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw await apiErrorFrom(response);
  // Um engine sem a rota, com a tela na raiz, responde a página da tela no lugar de um 404.
  if (response.headers.get("Content-Type")?.includes("text/html")) throw new ApiError(404, "no route");
  return response;
}

/** A gravação pode ter acontecido, e a tela não ficou sabendo. */
class AnswerLost extends Error {}

async function send(method: "DELETE" | "POST", workspaceId: string, ids: readonly string[]): Promise<void> {
  const response = await request(method, { project_ids: ids, workspace_id: workspaceId });
  const answer: unknown = await response.json().catch(() => null);
  if (!isRecord(answer) || typeof answer.changed !== "number") throw new AnswerLost();
}

/** O aviso traz o nome do workspace; o pedido leva o id. */
async function workspaceIdOf({ ids, workspace }: Namesakes): Promise<string> {
  const rows: unknown = await listProjectsForWorkspace(workspace);
  for (const row of Array.isArray(rows) ? rows : []) {
    if (isRecord(row) && ids.includes(String(row.project_id)) && isText(row.workspace_id)) return row.workspace_id;
  }
  throw new ApiError(404, "project not found");
}

export type DistinctProblem = "failed" | "forbidden" | "full" | "lost" | "missing" | "session" | "unavailable";

const BY_STATUS = new Map<number, DistinctProblem>([
  [401, "session"],
  [403, "forbidden"],
  [404, "missing"],
  [409, "full"],
  [503, "unavailable"],
]);

export function distinctProblem(error: unknown): DistinctProblem {
  if (error instanceof ApiError) return BY_STATUS.get(error.status) ?? "failed";
  // Sem resposta, o `fetch` rejeita com `TypeError`; no prazo, com `TimeoutError`.
  const lost = error instanceof AnswerLost || error instanceof TypeError || (error instanceof DOMException && error.name === "TimeoutError");
  return lost ? "lost" : "failed";
}

/** O que a pessoa fez com um aviso nesta abertura do painel. */
export interface DistinctEntry {
  notice: AssistantNotice;
  namesakes: Namesakes;
  busy: boolean;
  /** Gravado: a linha fica no lugar do aviso. */
  done: boolean;
  /** A lista de avisos ainda pode ser a de antes: a linha vale mais do que ela. */
  holds: boolean;
  problem: DistinctProblem | null;
  /** Os avisos que vinham antes, do mais perto ao mais longe: é onde a linha fica. */
  after: readonly string[];
}

interface Kept extends DistinctEntry {
  workspaceId: string | null;
  /** Os pares que já estavam decididos: desfazer não mexe neles. */
  before: ReadonlySet<string>;
  /** A resposta chegou com o painel fechado, e ninguém a viu. */
  unseen: boolean;
}

/** `null`: já é outra pessoa, e ninguém deve ouvir o resultado. */
export type DistinctResult = DistinctProblem | "ok" | null;

export function createDistinctProjects(client: QueryClient, isOpen: () => boolean) {
  // O valor fora do sinal: a escrita de um sinal só é lida depois do flush.
  let kept: ReadonlyMap<string, Kept> = new Map();
  let known: readonly DistinctDecision[] = [];
  const [entries, setEntries] = createSignal<ReadonlyMap<string, DistinctEntry>>(kept);
  const [decisions, setDecisions] = createSignal<readonly DistinctDecision[]>(known);
  const [undoing, setUndoing] = createSignal<ReadonlyMap<string, DistinctProblem | "busy">>(new Map());
  let pairs: ReadonlyMap<string, DistinctProblem | "busy"> = new Map();
  let asked = 0;
  let loading: Promise<void> = Promise.resolve();
  /** Um engine sem a rota: não se pergunta de novo a cada abertura. */
  let missing = false;

  const putAll = (next: ReadonlyMap<string, Kept>) => {
    kept = next;
    setEntries(next);
  };
  const put = (id: string, change: Partial<Kept> | null) => {
    const next = new Map(kept);
    const entry = next.get(id);
    if (change === null) next.delete(id);
    else if (entry) next.set(id, { ...entry, ...change });
    putAll(next);
  };
  const putPair = (key: string, state: DistinctProblem | "busy" | null) => {
    const next = new Map(pairs);
    if (state === null) next.delete(key);
    else next.set(key, state);
    pairs = next;
    setUndoing(next);
  };
  const putDecisions = (next: readonly DistinctDecision[]) => {
    asked += 1;
    known = next;
    setDecisions(next);
  };

  onCleanup(
    onIdentityChange(() => {
      missing = false;
      putAll(new Map());
      putDecisions([]);
      pairs = new Map();
      setUndoing(pairs);
    }),
  );

  /** Uma falha deixa a lista como estava: ela só acompanha o que se fez. */
  const read = async (): Promise<void> => {
    if (missing) return;
    asked += 1;
    const turn = asked;
    try {
      const next = parseDecisions(await (await request("GET")).json());
      if (turn === asked) putDecisions(next);
    } catch (error) {
      if (turn === asked && error instanceof ApiError && error.status === 404) {
        missing = true;
        putDecisions([]);
      }
    }
  };

  const load = (): Promise<void> => (loading = read());

  /** Outra conta pode ter entrado em outra aba: a decisão seria dela. */
  const confirmPerson = async (): Promise<void> => {
    const epoch = currentIdentityEpoch();
    const me = await fetchAuthMe();
    if (epoch !== currentIdentityEpoch()) return;
    if (me === null) throw new ApiError(401, "session ended");
    if (identityKey(me) !== identityKey(authMe())) applyServerIdentity(me);
  };

  /** Os passos em ordem; para no primeiro que falha, ou quando a pessoa já é outra. */
  const run = async (...steps: ReadonlyArray<() => Promise<void>>): Promise<DistinctResult> => {
    const epoch = currentIdentityEpoch();
    try {
      for (const step of [confirmPerson, ...steps]) {
        await step();
        if (epoch !== currentIdentityEpoch()) return null;
      }
      return "ok";
    } catch (error) {
      return epoch === currentIdentityEpoch() ? distinctProblem(error) : null;
    }
  };
  // A trava é de quem pediu: a próxima pessoa não espera por ela.
  const lockKey = (id: string) => `${currentIdentityEpoch()} ${id}`;

  const mark = exclusiveBy(
    async (notice: AssistantNotice, after: readonly string[]): Promise<DistinctResult> => {
      const namesakes = namesakesOf(notice);
      if (namesakes === null) return null;
      let workspaceId = "";
      putAll(
        new Map(kept).set(notice.id, {
          after,
          before: new Set(),
          busy: true,
          done: false,
          holds: true,
          namesakes,
          notice,
          problem: null,
          unseen: false,
          workspaceId: null,
        }),
      );
      const result = await run(
        async () => {
          await loading;
          put(notice.id, { before: new Set(known.map(decisionKey)) });
        },
        async () => void (workspaceId = await workspaceIdOf(namesakes)),
        () => send("POST", workspaceId, namesakes.ids),
      );
      if (result === null) return null;
      if (result !== "ok") {
        put(notice.id, { busy: false, problem: result, unseen: !isOpen() });
        return result;
      }
      // Fechado, não há mais lugar para a linha: a lista das decisões tem o desfazer.
      if (isOpen()) put(notice.id, { busy: false, done: true, workspaceId });
      else put(notice.id, null);
      // A linha entra antes de a lista mudar: o que se escreve durante uma leitura do cache
      // só aparece quando ela termina, e o foco ficaria sem lugar.
      flush();
      void load();
      void dropNotice(client, notice.id)
        .then(() => rereadNotices(client))
        .then(() => {
          if (!kept.get(notice.id)?.busy) put(notice.id, { holds: false });
        });
      return "ok";
    },
    ({ id }) => lockKey(id),
  );

  const undo = exclusiveBy(
    async (id: string): Promise<DistinctResult> => {
      const entry = kept.get(id);
      if (!entry?.done || entry.workspaceId === null) return null;
      const { before, namesakes, workspaceId } = entry;
      const all = pairsOf(namesakes.ids);
      const own = all.filter((pair) => !before.has(pairKey(pair)));
      // Sem nenhum par próprio, já estava tudo decidido, por outra aba ou por uma tentativa
      // sem resposta: o que se desfaz é a decisão toda.
      const asks = own.length === all.length || own.length === 0 ? [namesakes.ids] : own;
      put(id, { busy: true, holds: true, problem: null });
      const result = await run(
        ...asks.map((ids) => () => send("DELETE", workspaceId, ids)),
        // A linha só sai quando o aviso já pode estar de volta.
        () => rereadNotices(client),
      );
      if (result === null) return null;
      if (result === "ok") put(id, null);
      else put(id, { busy: false, holds: false, problem: result, unseen: !isOpen() });
      void load();
      return result;
    },
    (id) => lockKey(id),
  );

  const undoDecision = exclusiveBy(
    async (decision: DistinctDecision): Promise<DistinctResult> => {
      const key = decisionKey(decision);
      putPair(key, "busy");
      const result = await run(() => send("DELETE", decision.workspaceId, decision.ids));
      if (result === null) return null;
      putPair(key, result === "ok" ? null : result);
      if (result !== "ok") return result;
      putDecisions(known.filter((one) => decisionKey(one) !== key));
      // A linha que dizia o contrário deixa de valer.
      const stale = ([, { done, namesakes }]: [string, Kept]) => done && decision.ids.every((id) => namesakes.ids.includes(id));
      putAll(new Map([...kept].filter((one) => !stale(one))));
      // O par sai antes da releitura, pelo mesmo motivo de `mark`.
      flush();
      void load();
      void rereadNotices(client);
      return "ok";
    },
    (decision) => lockKey(decisionKey(decision)),
  );

  /** Uma abertura nova: fica só o que ainda corre e a falha que ninguém viu. */
  const reopen = () => {
    putAll(new Map([...kept].filter(([, { busy, unseen }]) => busy || unseen).map(([id, one]) => [id, { ...one, unseen: false }])));
    pairs = new Map([...pairs].filter(([, state]) => state === "busy"));
    setUndoing(pairs);
  };

  return { decisions, entries, load, mark, reopen, undo, undoDecision, undoing };
}

export type DistinctProjects = ReturnType<typeof createDistinctProjects>;
