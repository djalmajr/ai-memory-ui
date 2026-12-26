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
/** Sem resposta até aqui, contando todos os pedidos de um clique, a pessoa pode tentar de
 * novo: repetir não muda nada. */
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

/** `work` até o prazo. O que não aceita `signal` continua sozinho, e a resposta dele não é
 * usada: quem tem mais de um passo confere `signal` entre eles. */
async function inTime<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const deadline = new AbortController();
  const { signal } = deadline;
  const timer = setTimeout(() => deadline.abort(new DOMException("no answer in time", "TimeoutError")), ANSWER_MS);
  try {
    const late = new Promise<never>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason as Error)));
    return await Promise.race([work(signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function request(signal: AbortSignal, method: "DELETE" | "GET" | "POST", body?: { project_ids: readonly string[]; workspace_id: string }) {
  const response = await fetch(`${API_ROOT}/assistant/notices/distinct-projects`, {
    credentials: "include",
    headers: { Accept: "application/json", ...(body && { "Content-Type": "application/json", ...csrfHeaders() }) },
    method,
    signal,
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw await apiErrorFrom(response);
  // Um engine sem a rota, com a tela na raiz, responde a página da tela no lugar de um 404.
  if (response.headers.get("Content-Type")?.includes("text/html")) throw new ApiError(404, "no route");
  return response;
}

/** A gravação pode ter acontecido, e a tela não ficou sabendo. */
class AnswerLost extends Error {}

/** Quantos pares não eram assim antes. */
async function send(signal: AbortSignal, method: "DELETE" | "POST", workspaceId: string, ids: readonly string[]): Promise<number> {
  const response = await request(signal, method, { project_ids: ids, workspace_id: workspaceId });
  const answer: unknown = await response.json().catch(() => null);
  if (!isRecord(answer) || typeof answer.changed !== "number") throw new AnswerLost();
  return answer.changed;
}

const fetchDecisions = async (signal: AbortSignal): Promise<DistinctDecision[]> =>
  parseDecisions(await (await request(signal, "GET")).json());

/** De quem está na sessão. Sem usuários no servidor, todos são a mesma pessoa. */
function isMine({ by }: DistinctDecision): boolean {
  const username = authMe()?.username ?? null;
  return username === null || by === username;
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
  /** Os pares que este clique criou, os únicos que "Desfazer" tira. Vazio: outra pessoa já
   * tinha marcado todos. `null`: não dá para saber quais são. */
  own: readonly Pair[] | null;
}

interface Kept extends DistinctEntry {
  workspaceId: string | null;
  /** A resposta chegou com o painel fechado, e ninguém a viu. */
  unseen: boolean;
}

/** `already`: os pares são de outra pessoa, e nada mudou. `null`: já é outra conta, e
 * ninguém deve ouvir o resultado. */
export type DistinctResult = DistinctProblem | "already" | "ok" | null;

/** `showing`: o que o painel mostra, ou `null` com ele fechado. */
export function createDistinctProjects(client: QueryClient, showing: () => "decisions" | "notices" | null) {
  // O valor fora do sinal: a escrita de um sinal só é lida depois do flush.
  let kept: ReadonlyMap<string, Kept> = new Map();
  let known: readonly DistinctDecision[] = [];
  const [entries, setEntries] = createSignal<ReadonlyMap<string, DistinctEntry>>(kept);
  const [decisions, setDecisions] = createSignal<readonly DistinctDecision[]>(known);
  const [undoing, setUndoing] = createSignal<ReadonlyMap<string, DistinctProblem | "busy">>(new Map());
  let pairs: ReadonlyMap<string, DistinctProblem | "busy"> = new Map();
  /** Os pares com uma falha que ninguém viu: a lista não estava na tela. */
  let unseen: ReadonlySet<string> = new Set();
  /** Os pares próprios de um pedido que pode ter gravado sem a tela saber. Os projetos vão
   * na chave: com mais um, é outra decisão. */
  const unsure = new Map<string, readonly Pair[] | null>();
  let asked = 0;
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
      unsure.clear();
      unseen = new Set();
      pairs = new Map();
      setUndoing(pairs);
    }),
  );

  /** Uma falha deixa a lista como estava: ela só acompanha o que se fez. */
  const load = async (): Promise<void> => {
    if (missing) return;
    asked += 1;
    const turn = asked;
    try {
      const next = await inTime(fetchDecisions);
      if (turn === asked) putDecisions(next);
    } catch (error) {
      if (turn === asked && error instanceof ApiError && error.status === 404) {
        missing = true;
        putDecisions([]);
      }
    }
  };

  /** Desiste no prazo: o que se fez já está gravado, e os avisos vêm na próxima leitura. */
  const reread = (): Promise<void> => inTime((signal) => rereadNotices(client, signal)).catch(() => undefined);

  type Step = (signal: AbortSignal) => Promise<unknown>;

  /** Outra conta pode ter entrado em outra aba: a decisão seria dela. */
  const confirmPerson: Step = async (signal) => {
    const epoch = currentIdentityEpoch();
    const me = await fetchAuthMe();
    signal.throwIfAborted();
    if (epoch !== currentIdentityEpoch()) return;
    if (me === null) throw new ApiError(401, "session ended");
    if (identityKey(me) !== identityKey(authMe())) applyServerIdentity(me);
  };

  /** Os passos em ordem e num prazo só; para no primeiro que falha, ou quando a pessoa já é
   * outra. */
  const run = async (...steps: readonly Step[]): Promise<DistinctProblem | "ok" | null> => {
    const epoch = currentIdentityEpoch();
    try {
      return await inTime(async (signal) => {
        for (const step of [confirmPerson, ...steps]) {
          await step(signal);
          if (epoch !== currentIdentityEpoch()) return null;
          signal.throwIfAborted();
        }
        return "ok";
      });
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
      const { ids } = namesakes;
      const attempt = `${notice.id} ${pairKey(ids)}`;
      const earlier = unsure.get(attempt);
      let workspaceId = "";
      /** Quantos pares faltavam logo antes de gravar. `null`: a leitura falhou. */
      let missingPairs = null as number | null;
      let own = null as readonly Pair[] | null;
      let changed = 0;
      putAll(
        new Map(kept).set(notice.id, {
          after,
          busy: true,
          done: false,
          holds: true,
          namesakes,
          notice,
          own,
          problem: null,
          unseen: false,
          workspaceId: null,
        }),
      );
      const result = await run(
        async () => void (workspaceId = await workspaceIdOf(namesakes)),
        // A lista da abertura pode ser velha: outra pessoa pode ter decidido depois.
        async (signal) => {
          const epoch = currentIdentityEpoch();
          let now: DistinctDecision[];
          try {
            now = await fetchDecisions(signal);
          } catch {
            // A decisão não depende disto; só o "Desfazer".
            return;
          }
          if (epoch !== currentIdentityEpoch()) return;
          putDecisions(now);
          const decided = new Map(now.map((one) => [decisionKey(one), one]));
          const fresh = pairsOf(ids).filter((pair) => !decided.has(pairKey(pair)));
          missingPairs = fresh.length;
          if (earlier === null) return;
          const recorded = (earlier ?? []).filter((pair) => {
            const decision = decided.get(pairKey(pair));
            return decision !== undefined && isMine(decision);
          });
          own = [...recorded, ...fresh];
        },
        async (signal) => {
          unsure.set(attempt, own);
          changed = await send(signal, "POST", workspaceId, ids);
        },
      );
      if (result === null) return null;
      if (result !== "ok") {
        // Uma recusa não gravou nada: vale o que se sabia antes deste pedido.
        if (result !== "lost" && result !== "failed") {
          if (earlier === undefined) unsure.delete(attempt);
          else unsure.set(attempt, earlier);
        }
        put(notice.id, { busy: false, problem: result, unseen: showing() !== "notices" });
        return result;
      }
      unsure.delete(attempt);
      // Outra pessoa decidiu ou desfez entre a leitura e a gravação.
      if (changed !== missingPairs) own = null;
      // Fechado, não há mais lugar para a linha: a lista das decisões tem o desfazer.
      if (showing() === null) put(notice.id, null);
      else put(notice.id, { busy: false, done: true, own, workspaceId });
      // A linha entra antes de a lista mudar: o que se escreve durante uma leitura do cache
      // só aparece quando ela termina, e o foco ficaria sem lugar.
      flush();
      void load();
      void dropNotice(client, notice.id)
        .then(reread)
        .then(() => {
          if (!kept.get(notice.id)?.busy) put(notice.id, { holds: false });
        });
      return own?.length === 0 ? "already" : "ok";
    },
    ({ id }) => lockKey(id),
  );

  const undo = exclusiveBy(
    async (id: string): Promise<DistinctResult> => {
      const entry = kept.get(id);
      if (!entry?.done || entry.workspaceId === null || !entry.own?.length) return null;
      const { namesakes, own, workspaceId } = entry;
      let left: readonly Pair[] = own;
      put(id, { busy: true, holds: true, problem: null });
      const result = await run(
        // Outra pessoa pode ter desfeito e marcado de novo: aí o par é dela.
        async (signal) => {
          const decided = new Map((await fetchDecisions(signal)).map((one) => [decisionKey(one), one]));
          left = own.filter((pair) => {
            const decision = decided.get(pairKey(pair));
            return decision === undefined || isMine(decision);
          });
        },
        async (signal) => {
          const epoch = currentIdentityEpoch();
          const whole = left.length === pairsOf(namesakes.ids).length;
          for (const ids of whole ? [namesakes.ids] : left) {
            await send(signal, "DELETE", workspaceId, ids);
            if (epoch !== currentIdentityEpoch()) return;
          }
        },
      );
      if (result === null) return null;
      if (result === "ok" && left.length > 0) {
        // A linha só sai quando o aviso já pode estar de volta. Desfeito já está: sem essa
        // leitura, o aviso volta na próxima.
        const epoch = currentIdentityEpoch();
        await reread();
        if (epoch !== currentIdentityEpoch()) return null;
        put(id, null);
      } else {
        const problem = result === "ok" ? null : result;
        put(id, { busy: false, holds: false, own: left, problem, unseen: problem !== null && showing() !== "notices" });
      }
      void load();
      return result === "ok" && left.length === 0 ? "already" : result;
    },
    (id) => lockKey(id),
  );

  const undoDecision = exclusiveBy(
    async (decision: DistinctDecision): Promise<DistinctResult> => {
      const key = decisionKey(decision);
      putPair(key, "busy");
      const result = await run((signal) => send(signal, "DELETE", decision.workspaceId, decision.ids));
      if (result === null) return null;
      if (result !== "ok") {
        if (showing() !== "decisions") unseen = new Set(unseen).add(key);
        putPair(key, result);
        return result;
      }
      putPair(key, null);
      putDecisions(known.filter((one) => decisionKey(one) !== key));
      // A linha que dizia o contrário deixa de valer.
      const stale = ([, { done, namesakes }]: [string, Kept]) => done && decision.ids.every((id) => namesakes.ids.includes(id));
      putAll(new Map([...kept].filter((one) => !stale(one))));
      // O par sai antes da releitura, pelo mesmo motivo de `mark`.
      flush();
      void load();
      void reread();
      return "ok";
    },
    (decision) => lockKey(decisionKey(decision)),
  );

  /** Uma abertura nova: fica só o que ainda corre e a falha que ninguém viu. */
  const reopen = () => {
    putAll(new Map([...kept].filter(([, { busy, unseen }]) => busy || unseen).map(([id, one]) => [id, { ...one, unseen: false }])));
    pairs = new Map([...pairs].filter(([key, state]) => state === "busy" || unseen.has(key)));
    setUndoing(pairs);
  };
  /** A lista entrou na tela: as falhas dela estão vistas. */
  const sawDecisions = () => {
    unseen = new Set();
  };

  return { decisions, entries, load, mark, reopen, sawDecisions, undo, undoDecision, undoing };
}

export type DistinctProjects = ReturnType<typeof createDistinctProjects>;
