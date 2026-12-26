// Os turnos do assistente que deram errado (`/assistant/cases`, seção 4.23 do contrato
// do engine). Todo texto de um caso é dado de terceiros: quem mostra, escapa.

import { useQueryClient } from "@tanstack/solid-query";
import { createEffect, createSignal } from "solid-js";

import { ApiError } from "~/lib/api";
import { apiErrorFrom, isRecord } from "~/lib/assistant-api";
import { applyServerIdentity, csrfHeaders, fetchAuthMe, isAdminTier, tier } from "~/lib/auth";
import { API_ROOT } from "~/lib/base-path";
import { useQuery } from "~/lib/query";
import { currentIdentityEpoch, identityEpoch } from "~/lib/query-state";

export interface CaseSummary {
  id: string;
  at: string;
  /** Um motivo novo do engine passa: a tela mostra o nome dele. */
  reasons: string[];
  version: string | null;
  model: string | null;
  duration_ms: number | null;
  model_ms: number | null;
  admission_wait_ms: number | null;
  /** Desde então, só resta o que está neste resumo. */
  analyzed_at: string | null;
  asker: string | null;
  workspace: string | null;
  project: string | null;
}

export interface CaseMessage {
  role: string;
  text: string;
  images: number;
}

export interface CaseStep {
  kind: string;
  name: string;
  /** JSON como texto, que pode vir cortado. */
  arguments: string | null;
  duration_ms: number | null;
  end: string;
  error_class: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  written: string | null;
}

export interface CaseText {
  question: CaseMessage;
  conversation: CaseMessage[];
  mentions: string[];
  steps: CaseStep[];
  /** `workspace/projeto/caminho`. */
  pages_read: string[];
  answer: string | null;
  /** O que a pessoa disse da resposta que ela marcou como ruim. */
  comment: string | null;
  error: string | null;
  truncated: boolean;
}

export interface CaseDetail extends CaseSummary {
  case: CaseText | null;
}

export interface RatingCount {
  bad: number;
  good: number;
}

export interface CasePage {
  cases: CaseSummary[];
  next_cursor: string | null;
  /** Só um administrador recebe. */
  today: { discarded: number; recorded: number } | null;
  /** Só um administrador recebe, e só de um engine com as avaliações. */
  feedback: { last30Days: RatingCount; today: RatingCount } | null;
}

export const CASES_PAGE_SIZE = 50;

/** A resposta não é a do contrato: nada dela é mostrado, em vez de faltar um pedaço calado. */
class CaseFormatError extends Error {
  constructor(field: string) {
    super(`assistant case out of contract: ${field}`);
    this.name = "CaseFormatError";
  }
}

type Fields = Record<string, unknown>;

function fields(value: unknown, name: string): Fields {
  if (!isRecord(value)) throw new CaseFormatError(name);
  return value;
}

function text(from: Fields, name: string): string {
  const value = from[name];
  if (typeof value !== "string") throw new CaseFormatError(name);
  return value;
}

function optionalText(from: Fields, name: string): string | null {
  return from[name] === null || from[name] === undefined ? null : text(from, name);
}

function optionalNumber(from: Fields, name: string): number | null {
  const value = from[name];
  if (value === null || value === undefined) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) throw new CaseFormatError(name);
  return value;
}

function list<T>(from: Fields, name: string, read: (value: unknown) => T): T[] {
  const value = from[name];
  if (!Array.isArray(value)) throw new CaseFormatError(name);
  return value.map(read);
}

function texts(from: Fields, name: string): string[] {
  return list(from, name, (value) => {
    if (typeof value !== "string") throw new CaseFormatError(name);
    return value;
  });
}

function parseSummary(value: unknown): CaseSummary {
  const from = fields(value, "case");
  const id = text(from, "id");
  if (id === "") throw new CaseFormatError("id");
  return {
    admission_wait_ms: optionalNumber(from, "admission_wait_ms"),
    analyzed_at: optionalText(from, "analyzed_at"),
    asker: optionalText(from, "asker"),
    at: text(from, "at"),
    duration_ms: optionalNumber(from, "duration_ms"),
    id,
    model: optionalText(from, "model"),
    model_ms: optionalNumber(from, "model_ms"),
    project: optionalText(from, "project"),
    reasons: texts(from, "reasons"),
    version: optionalText(from, "version"),
    workspace: optionalText(from, "workspace"),
  };
}

function parseMessage(value: unknown): CaseMessage {
  const from = fields(value, "message");
  return { images: optionalNumber(from, "images") ?? 0, role: text(from, "role"), text: text(from, "text") };
}

function parseStep(value: unknown): CaseStep {
  const from = fields(value, "step");
  return {
    arguments: optionalText(from, "arguments"),
    duration_ms: optionalNumber(from, "duration_ms"),
    end: text(from, "end"),
    error_class: optionalText(from, "error_class"),
    input_tokens: optionalNumber(from, "input_tokens"),
    kind: text(from, "kind"),
    name: text(from, "name"),
    output_tokens: optionalNumber(from, "output_tokens"),
    written: optionalText(from, "written"),
  };
}

function parseRatings(from: Fields, name: string): RatingCount {
  const count = fields(from[name], name);
  return { bad: optionalNumber(count, "bad") ?? 0, good: optionalNumber(count, "good") ?? 0 };
}

export function parseCasePage(value: unknown): CasePage {
  const from = fields(value, "list");
  const today = from.today === null || from.today === undefined ? null : fields(from.today, "today");
  const feedback =
    from.feedback === null || from.feedback === undefined ? null : fields(from.feedback, "feedback");
  return {
    cases: list(from, "cases", parseSummary),
    feedback: feedback && {
      last30Days: parseRatings(feedback, "last_30_days"),
      today: parseRatings(feedback, "today"),
    },
    next_cursor: optionalText(from, "next_cursor"),
    today: today && {
      discarded: optionalNumber(today, "discarded") ?? 0,
      recorded: optionalNumber(today, "recorded") ?? 0,
    },
  };
}

export function parseCase(value: unknown): CaseDetail {
  const from = fields(value, "case");
  const summary = parseSummary(from);
  if (from.case === null || from.case === undefined) return { ...summary, case: null };
  const written = fields(from.case, "case");
  return {
    ...summary,
    case: {
      answer: optionalText(written, "answer"),
      comment: optionalText(written, "comment"),
      conversation: list(written, "conversation", parseMessage),
      error: optionalText(written, "error"),
      mentions: texts(written, "mentions"),
      pages_read: texts(written, "pages_read"),
      question: parseMessage(written.question),
      steps: list(written, "steps", parseStep),
      truncated: written.truncated === true,
    },
  };
}

/** A sessão pode ter acabado, ou ser de outra pessoa que entrou noutra aba. Trocar a
 * identidade apaga o que as consultas guardavam e tira o caso da tela. */
export async function confirmIdentity(): Promise<void> {
  try {
    applyServerIdentity(await fetchAuthMe());
  } catch {
    // Sem resposta não se sabe quem é: a tela fica como está.
  }
}

async function request<T>(path: string, parse: (value: unknown) => T, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_ROOT}/assistant/cases${path}`, {
    ...init,
    credentials: "include",
    headers: { Accept: "application/json", ...(init.method === "POST" ? csrfHeaders() : {}) },
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403 || (path.startsWith("/") && response.status === 404)) {
      void confirmIdentity();
    }
    throw await apiErrorFrom(response);
  }
  // Um engine sem a rota, com a tela na raiz, responde a página da tela no lugar de um 404.
  if (response.headers.get("Content-Type")?.includes("text/html")) throw new ApiError(404, "no route");
  return parse(await response.json());
}

function listPath(limit: number, cursor?: string): string {
  return `?${new URLSearchParams({ limit: String(limit), ...(cursor ? { cursor } : {}) }).toString()}`;
}

/** Um caso inexistente, vencido ou de outra pessoa: o engine responde o mesmo 404. */
export const readCase = (id: string, signal?: AbortSignal): Promise<CaseDetail> =>
  request(`/${encodeURIComponent(id)}`, parseCase, { signal });

/** Apaga o texto no servidor. Repetir não muda nada. */
export const markCaseAnalyzed = (id: string): Promise<CaseDetail> =>
  request(`/${encodeURIComponent(id)}/analyzed`, parseCase, { method: "POST" });

export type CasesProblem = "failed" | "forbidden" | "missing" | "off" | "offline" | "page" | "unavailable";

/** Por que a lista ou o caso não veio. `one`: o pedido era de um caso, e o 404 é dele.
 * `page`: o servidor não reconhece o cursor do endereço, e pedir de novo não adianta. */
export function casesProblem(error: unknown, one = false): CasesProblem {
  if (error instanceof ApiError) {
    if (error.status === 404) return one ? "missing" : "off";
    if (error.status === 400 && !one) return "page";
    if (error.status === 401 || error.status === 403) return "forbidden";
    if (error.status === 503 && error.code === "disabled") return "off";
    if (error.status === 503 && error.code === "unavailable") return "unavailable";
    return "failed";
  }
  // O `fetch` rejeita com `TypeError` quando não há resposta.
  return error instanceof TypeError ? "offline" : "failed";
}

/** `unknown`: não deu para saber; o menu não oferece, e uma tela depois pergunta de novo. */
export type CasesAvailability = "off" | "on" | "unknown";

const AVAILABILITY_KEY = ["assistant", "cases"];
const ASK_AGAIN_MS = 60_000;

/** A última resposta, para a pessoa desta época: todas as telas leem a mesma. */
const [known, setKnown] = createSignal<{ epoch: number; value: CasesAvailability }>({ epoch: -1, value: "unknown" });

/** O arquivo que não abre é de um recurso ligado: a tela explica. */
function availabilityFrom(error: unknown): CasesAvailability {
  const problem = casesProblem(error);
  if (problem === "unavailable") return "on";
  return problem === "off" || problem === "forbidden" ? "off" : "unknown";
}

/**
 * Se o servidor guarda casos. Uma consulta por entrada, no cache de todas as telas:
 * ligar ou desligar exige reiniciar o engine.
 */
export function useCasesAvailability(wanted: () => boolean): () => CasesAvailability {
  const query = useQuery(() => ({
    enabled: wanted() && (isAdminTier(tier()) || tier() === "user"),
    gcTime: Number.POSITIVE_INFINITY,
    queryFn: ({ signal }: { signal: AbortSignal }): Promise<CasesAvailability> =>
      request(listPath(1), parseCasePage, { signal }).then(
        () => "on",
        (error: unknown) => {
          if (signal.aborted) throw error;
          return availabilityFrom(error);
        },
      ),
    queryKey: AVAILABILITY_KEY,
    retry: false,
    staleTime: ({ state }: { state: { data?: unknown } }) =>
      state.data === "unknown" ? ASK_AGAIN_MS : Number.POSITIVE_INFINITY,
  }));
  // O menu lê um sinal, não a consulta: em Solid 2, um `memo` que lê o dado de uma releitura
  // sem resposta prende com ele o resto da tela, até a saída de um dado recusado.
  createEffect(
    () => query.data,
    (value) => {
      if (value !== undefined) setKnown({ epoch: currentIdentityEpoch(), value });
    },
  );
  return () => (known().epoch === identityEpoch() ? known().value : "unknown");
}

/** `assistant-cases`, e não `assistant`: o aviso de dado velho do `Shell` pula o segundo. */
export const CASES_KEY = ["assistant-cases", "list"];
export const caseKey = (id: string) => ["assistant-cases", "one", id];

/** Uma recusa é uma resposta; só a falta de resposta merece outra tentativa. */
const retry = (count: number, error: unknown) => casesProblem(error) === "offline" && count < 1;

export function useCasePage(cursor: () => string | undefined) {
  const client = useQueryClient();
  return useQuery(() => ({
    queryFn: async ({ signal }: { signal: AbortSignal }): Promise<CasePage> => {
      try {
        const page = await request(listPath(CASES_PAGE_SIZE, cursor()), parseCasePage, { signal });
        client.setQueryData(AVAILABILITY_KEY, "on");
        return page;
      } catch (error) {
        if (!signal.aborted && casesProblem(error) === "off") client.setQueryData(AVAILABILITY_KEY, "off");
        throw error;
      }
    },
    queryKey: [...CASES_KEY, cursor() ?? ""],
    retry,
  }));
}

export function useCase(id: () => string) {
  return useQuery(() => ({
    // O texto sai da memória com a tela, e voltar à aba confere se ele ainda existe.
    gcTime: 0,
    queryFn: ({ signal }: { signal: AbortSignal }) => readCase(id(), signal),
    queryKey: caseKey(id()),
    retry,
    staleTime: 0,
  }));
}

// O caminho até a página atual da lista vai no endereço: o servidor só diz qual é a
// próxima, e voltar do caso ou recarregar tem de cair na mesma.
const BETWEEN_CURSORS = "~";

export const cursorsOf = (after: string | undefined): string[] => after?.split(BETWEEN_CURSORS).filter(Boolean) ?? [];
export const afterOf = (cursors: readonly string[]): string | undefined => cursors.join(BETWEEN_CURSORS) || undefined;
