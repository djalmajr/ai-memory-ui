// O que o servidor mediu e a pessoa precisa saber (`GET /assistant/notices`): a
// lista, o que ela já leu e a pergunta pronta de cada aviso. A tela não deduz
// nada: quem vê o quê é decisão do servidor.

import type { QueryClient } from "@tanstack/solid-query";
import { createEffect, createMemo, createSignal } from "solid-js";

import { apiErrorFrom, isRecord, type TurnScope } from "~/lib/assistant-api";
import { MAX_MENTIONS, type Mention, type PlacedMention } from "~/lib/assistant-mentions";
import { authMe, fetchAuthMe, identityKey } from "~/lib/auth";
import { API_ROOT, BASE_PATH } from "~/lib/base-path";
import { t } from "~/lib/i18n";
import { listed, noticeText } from "~/lib/notice-text";
import { operationTitle } from "~/lib/operation-text";
import { useQuery } from "~/lib/query";
import * as m from "~/paraglide/messages";

const SEVERITIES = ["error", "warning", "suggestion"] as const;
export type NoticeSeverity = (typeof SEVERITIES)[number];
const isSeverity = (value: unknown): value is NoticeSeverity => SEVERITIES.includes(value as NoticeSeverity);
/** Quanto menor, mais grave. */
const rank = (severity: NoticeSeverity) => SEVERITIES.indexOf(severity);

export interface AssistantNotice {
  /** O mesmo enquanto o problema for o mesmo. */
  id: string;
  kind: string;
  severity: NoticeSeverity;
  count: number;
  since: string | null;
  workspace: string | null;
  project: string | null;
  /** O id da operação que resolve; `null` quando não há, ou a pessoa não pode. */
  operation: string | null;
  params: Record<string, unknown>;
}

export interface NoticeList {
  notices: AssistantNotice[];
  /** Quantos o servidor deixou de fora. */
  more: number;
  /** Está tudo aqui: o que falta na lista não é mais um problema. */
  complete: boolean;
}

const NOTHING: NoticeList = { complete: false, more: 0, notices: [] };

/** Uma lista e quando foi pedida, no relógio do navegador. `missing`: o engine é
 * anterior aos avisos. */
interface Reading extends NoticeList {
  outcome: "failed" | "missing" | "read";
  readAt: number;
}

const FAILED: Reading = { ...NOTHING, outcome: "failed", readAt: 0 };
const MISSING: Reading = { ...FAILED, outcome: "missing" };

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isName = (value: unknown): value is string | null => value === null || (typeof value === "string" && value !== "");

/** `null` quando o item não segue o contrato: ele fica de fora, os outros não. */
function parseNotice(value: unknown): AssistantNotice | null {
  if (!isRecord(value)) return null;
  const { count, id, kind, operation, params, project, severity, since, workspace } = value;
  if (typeof id !== "string" || id === "" || typeof kind !== "string" || !isCount(count)) return null;
  if (!isSeverity(severity) || !isRecord(params)) return null;
  if (!isName(workspace) || !isName(project) || (project !== null && workspace === null)) return null;
  if (since !== null && (typeof since !== "string" || Number.isNaN(Date.parse(since)))) return null;
  if (operation !== null && (!isRecord(operation) || typeof operation.id !== "string")) return null;
  return {
    count,
    id,
    kind,
    operation: operation === null ? null : (operation.id as string),
    params,
    project,
    severity,
    since,
    workspace,
  };
}

export function parseNotices(value: unknown): NoticeList {
  if (!isRecord(value) || !Array.isArray(value.notices)) return NOTHING;
  const unique = new Map<string, AssistantNotice>();
  let complete = value.more === 0;
  for (const one of value.notices) {
    const notice = parseNotice(one);
    if (notice === null || notice.kind === "source_unavailable") complete = false;
    if (notice && !unique.has(notice.id)) unique.set(notice.id, notice);
  }
  return {
    complete,
    more: isCount(value.more) ? value.more : 0,
    notices: [...unique.values()].sort((a, b) => rank(a.severity) - rank(b.severity)),
  };
}

/** Os avisos são um extra: a falha é uma lista vazia, que só o painel do sino conta. */
async function readNotices(signal: AbortSignal): Promise<Reading> {
  // De quem pede: outra pessoa pode entrar antes da resposta.
  const person = identityKey(authMe());
  const key = storageKey();
  const before = readMarks(key);
  const readAt = Date.now();
  try {
    const response = await fetch(`${API_ROOT}/assistant/notices`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal,
    });
    if (response.status === 404) return MISSING;
    if (!response.ok) throw await apiErrorFrom(response);
    const list = parseNotices(await response.json());
    // Outra conta pode ter entrado em outra aba: a lista seria a dela. A tela fica como
    // está, com o que a pessoa escrevia; quem troca a conta é uma ação dela.
    if (identityKey(await fetchAuthMe()) !== person) return FAILED;
    const marks = settled(key, before, list);
    if (marks) saveMarks(key, marks);
    return { ...list, outcome: "read", readAt };
  } catch (error) {
    if (signal.aborted) throw error;
    return FAILED;
  }
}

const NOTICES_KEY = ["assistant", "notices"];
const AWAY_MS = 5 * 60_000;
/** O engine reaproveita por 30 s o que mediu, então logo depois de uma ação ele
 * ainda pode mandar o problema que ela resolveu. */
const MEASURED_AGAIN_MS = 31_000;

let again: ReturnType<typeof setTimeout> | undefined;

/** Um cartão terminou: consulta agora e, se ainda houver aviso, mais uma vez
 * quando o engine já tiver medido de novo. */
export async function refreshNotices(client: QueryClient): Promise<void> {
  clearTimeout(again);
  const person = identityKey(authMe());
  const refresh = () => client.invalidateQueries({ queryKey: NOTICES_KEY });
  await refresh();
  const left = client.getQueryData<NoticeList>([...NOTICES_KEY, person])?.notices.length ?? 0;
  if (left === 0) return;
  clearTimeout(again);
  again = setTimeout(() => {
    if (person === identityKey(authMe())) void refresh();
  }, MEASURED_AGAIN_MS);
}

/** Lê os avisos de novo; a leitura que estava em curso, de antes, não vale mais. `signal`
 * desiste dela, e a lista fica como estava: enquanto corre, ela segura o resto da tela. */
export async function rereadNotices(client: QueryClient, signal: AbortSignal): Promise<void> {
  signal.addEventListener("abort", () => void client.cancelQueries({ queryKey: NOTICES_KEY }), { once: true });
  await client.invalidateQueries({ queryKey: NOTICES_KEY });
}

/** O aviso acabou por uma decisão da pessoa: sai da lista e do número sem esperar a
 * próxima leitura, e uma pedida antes não o traz de volta. */
export async function dropNotice(client: QueryClient, id: string): Promise<void> {
  const queryKey = [...NOTICES_KEY, identityKey(authMe())];
  await client.cancelQueries({ queryKey });
  client.setQueryData<Reading>(queryKey, (reading) => reading && { ...reading, notices: reading.notices.filter((one) => one.id !== id) });
}

const DAY_MS = 24 * 60 * 60_000;
/** Uma falha grave que continua volta a não lida depois disso: não pode ficar esquecida. */
const ERROR_READ_MS = DAY_MS;

/** A chave é a de quando se escondia ou adiava: o que já estava lá vira lido. */
const STORAGE_KEY = "ai-memory-ui.notices-hidden";
/** Os mais novos que ficam guardados: a lista não cresce sem fim. */
const MARKS_MAX = 500;
/** Por quanto tempo se sabe que um problema acabou: o bastante para as outras abas
 * lerem de novo. */
const ENDED_MS = DAY_MS;

/** Como o aviso estava quando a pessoa o marcou como lido. `null` no que um formato
 * antigo não guardava, até a próxima leitura dos avisos. */
interface Mark {
  count: number | null;
  severity: NoticeSeverity | null;
  /** Quando se viu que o problema acabou. Continua lido nas listas pedidas até essa
   * hora, que outra aba pode ter; numa posterior, o problema voltou. */
  ended: number | null;
  /** Quando a pessoa marcou. `null` no que veio de um formato antigo, até a próxima
   * leitura, que passa a ser a hora. */
  from: number | null;
}
type Marks = ReadonlyMap<string, Mark>;

const [marksChanged, setMarksChanged] = createSignal(0);
/** Sem armazenamento, o que foi lido vale até recarregar. */
const unsaved = new Map<string, Marks>();

/** O prefixo separa dois servidores do mesmo endereço. Da pessoa, só o nome: mudar de
 * papel não traz de volta o que ela leu. */
const storageKey = () => `${STORAGE_KEY}${BASE_PATH && `.${BASE_PATH}`}.${authMe()?.username ?? ""}`;

function parseMarks(raw: string | null): Marks {
  const stored: unknown = JSON.parse(raw ?? "[]");
  if (!Array.isArray(stored)) return new Map();
  const now = Date.now();
  return new Map(
    stored.flatMap((one: unknown): Array<[string, Mark]> => {
      if (typeof one === "string") return [[one, { count: null, ended: null, from: null, severity: null }]];
      if (!isRecord(one) || typeof one.id !== "string") return [];
      const { count, ended = null, from = null, id, severity, until = null } = one;
      if (ended !== null && !isCount(ended)) return [];
      if (from !== null && !isCount(from)) return [];
      // `until` era o prazo de um adiado: o vencido já tinha voltado, e o outro vira lido agora.
      if (until !== null && (!isCount(until) || until <= now)) return [];
      return [
        [
          id,
          {
            count: isCount(count) ? count : null,
            ended,
            from: until === null ? from : null,
            severity: isSeverity(severity) ? severity : null,
          },
        ],
      ];
    }),
  );
}

function readMarks(key: string): Marks {
  marksChanged();
  const kept = unsaved.get(key);
  if (kept) return kept;
  try {
    return parseMarks(localStorage.getItem(key));
  } catch {
    return new Map();
  }
}

function saveMarks(key: string, marks: Marks): void {
  const kept = [...marks].slice(-MARKS_MAX);
  try {
    localStorage.setItem(key, JSON.stringify(kept.map(([id, { ended, ...mark }]) => ({ id, ...mark, ...(ended !== null && { ended }) }))));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, new Map(kept));
    // O que ficou guardado está velho.
    try {
      localStorage.removeItem(key);
    } catch {
      // Sem armazenamento, também não há o que apagar.
    }
  }
  setMarksChanged((count) => count + 1);
}

const readMarksAgain = () => setMarksChanged((count) => count + 1);

// Outra aba marcou ou desmarcou (`null`: apagou tudo). Só relê: cada pessoa
// tem a própria chave, e a de outra não muda a lista desta.
window.addEventListener("storage", ({ key }) => {
  if (key === null || key.startsWith(STORAGE_KEY)) readMarksAgain();
});

/** Quando uma falha grave lida volta a não lida; `null` nas outras, que não têm hora. */
const endOf = ({ from, severity }: Mark) => (severity === "error" && from !== null ? from + ERROR_READ_MS : null);

/** A hora chegou, ou a da marca ainda não: o relógio foi acertado para trás, e a falha
 * grave ficaria lida por mais tempo. */
function isOver(mark: Mark): boolean {
  const end = endOf(mark);
  const now = Date.now();
  return end !== null && (end <= now || mark.from! > now);
}

/** Tira do guardado o que venceu e refaz a lista e o número. `passed`: uma hora que o
 * temporizador esperou inteira, mesmo que o relógio tenha voltado no meio. */
function dropOver(key: string, passed = 0): void {
  const marks = [...readMarks(key)];
  const left = marks.filter(([, mark]) => !isOver(mark) && (endOf(mark) ?? Infinity) > passed);
  if (left.length < marks.length) saveMarks(key, new Map(left));
  else readMarksAgain();
}

// O computador dormiu, ou o relógio foi acertado: o temporizador atrasa. Ao acordar com a
// aba à frente, só o foco avisa.
const comeBack = () => {
  if (document.visibilityState === "visible") dropOver(storageKey());
};
document.addEventListener("visibilitychange", comeBack);
window.addEventListener("focus", comeBack);

function markNotices(notices: readonly AssistantNotice[], read: boolean): void {
  const key = storageKey();
  // Do armazenamento, e não da tela: outra aba pode ter acabado de marcar.
  const marks = new Map(readMarks(key));
  const from = Date.now();
  for (const { count, id, severity } of notices) {
    const before = marks.get(id);
    // Sai e entra: o último a ser marcado é o último da fila.
    marks.delete(id);
    // A maior contagem que a pessoa já leu desta ocorrência do problema.
    const most = before?.ended === null ? Math.max(count, before.count ?? 0) : count;
    if (read) marks.set(id, { count: most, ended: null, from, severity });
  }
  saveMarks(key, marks);
}

/** O problema cresceu ou ficou mais grave desde que foi lido. */
function isWorse({ count, severity }: AssistantNotice, mark: Mark): boolean {
  return (mark.count !== null && count > mark.count) || (mark.severity !== null && rank(severity) < rank(mark.severity));
}

/** A gravidade mais leve das duas, para que piorar de novo apareça. A contagem não desce:
 * uma que oscila voltaria a não lida sozinha. É também quando um formato antigo ganha o
 * que não guardava. */
function eased({ count, severity }: AssistantNotice, mark: Mark): Mark {
  return {
    count: mark.count ?? count,
    ended: null,
    from: mark.from,
    severity: mark.severity === null || rank(severity) > rank(mark.severity) ? severity : mark.severity,
  };
}

const isSame = (a: Mark | undefined, b: Mark) =>
  a?.count === b.count && a.ended === b.ended && a.from === b.from && a.severity === b.severity;

/**
 * O guardado depois de uma leitura nova, ou `null` se nada muda: o que melhorou fica
 * como está agora, e o que acabou é marcado, para o aviso voltar a não lido se o problema
 * voltar. O que veio de um formato antigo ganha a hora, e a falha grave que venceu sai.
 * O que não veio só acabou se a lista estiver completa. O que mudou depois do pedido
 * (`before`), nesta aba ou em outra, é mais novo que a resposta e fica como está.
 */
function settled(key: string, before: Marks, { complete, notices }: NoticeList): Marks | null {
  const found = new Map(notices.map((notice) => [notice.id, notice]));
  const now = Date.now();
  const marks = new Map(readMarks(key));
  let changed = false;
  for (const [id, mark] of [...marks]) {
    if (isOver(mark)) {
      changed = marks.delete(id);
      continue;
    }
    if (mark.ended !== null) {
      // Uma hora que ainda não chegou (relógio atrasado) esconderia que ele voltou.
      if (mark.ended > now || now - mark.ended > ENDED_MS) changed = marks.delete(id);
      continue;
    }
    if (!isSame(before.get(id), mark)) continue;
    const notice = found.get(id);
    const seen = notice ? eased(notice, mark) : { ...mark, ended: complete ? now : null };
    const next = { ...seen, from: seen.from ?? now };
    if (isSame(next, mark)) continue;
    marks.set(id, next);
    changed = true;
  }
  return changed ? marks : null;
}

/** `missing`: um engine sem avisos, e a tela não os oferece. */
export type NoticesState = "failed" | "loading" | "missing" | "read";

export interface AssistantNotices {
  state: () => NoticesState;
  /** Todos, na ordem do servidor, os mais graves primeiro. */
  list: () => AssistantNotice[];
  isRead: (notice: AssistantNotice) => boolean;
  more: () => number;
  /** O número no ícone: os não lidos, e sugestão não conta. */
  urgent: () => number;
  /** Lido até o problema crescer, ficar mais grave, ou acabar e voltar; uma falha grave,
   * por no máximo um dia. */
  mark: (notices: readonly AssistantNotice[], read: boolean) => void;
  /** Confere as horas agora, sem consultar o servidor. */
  refresh: () => void;
  /** Consulta de novo, depois de uma falha. */
  retry: () => void;
}

/** Sugestão não é problema: fica fora do número. */
export const isProblem = ({ severity }: AssistantNotice) => severity !== "suggestion";

/** Folga do temporizador, que em alguns navegadores dispara um pouco antes da hora. */
const TIMER_SLACK_MS = 50;

/**
 * Os avisos de quem está na sessão. Consulta ao entrar, ao voltar para a aba
 * quando a última consulta tem 5 minutos, e em `refreshNotices`; montar outra tela
 * não consulta de novo. A pessoa está na chave: a resposta que chega depois de
 * outra entrar fica com quem a pediu.
 */
export function useAssistantNotices(): AssistantNotices {
  const query = useQuery(() => ({
    enabled: authMe() !== null,
    queryFn: ({ signal }: { signal: AbortSignal }) => readNotices(signal),
    queryKey: [...NOTICES_KEY, identityKey(authMe())],
    refetchOnMount: false,
    refetchOnReconnect: false,
    retry: false,
    staleTime: AWAY_MS,
  }));
  // Não `query.isFetching`: lido aqui, ele segura a ida ao login quando a sessão acaba
  // (`identity-redirect.test.tsx`).
  const [retrying, setRetrying] = createSignal(false);
  const reading = () => query.data ?? FAILED;
  const list = () => reading().notices;
  // Uma conta só para o número e a lista: feitas em horas diferentes, discordariam de uma
  // falha que venceu entre elas.
  const readIds = createMemo(() => {
    const { notices, readAt } = reading();
    const marks = readMarks(storageKey());
    const isRead = (notice: AssistantNotice) => {
      const kept = marks.get(notice.id);
      if (kept === undefined) return false;
      const mark = { ...kept, severity: kept.severity ?? notice.severity };
      // Sem a hora, uma falha grave ficaria lida para sempre.
      if (isOver(mark) || (mark.severity === "error" && mark.from === null)) return false;
      return mark.ended === null ? !isWorse(notice, mark) : readAt <= mark.ended;
    };
    return new Set(notices.filter(isRead).map(({ id }) => id));
  });
  const isRead = ({ id }: AssistantNotice) => readIds().has(id);
  // Uma falha grave pode vencer com a tela aberta, sem outra leitura do servidor.
  createEffect(
    () => {
      const key = storageKey();
      const ends = [...readMarks(key).values()].flatMap((mark) => (isOver(mark) ? [] : (endOf(mark) ?? [])));
      // Sempre um objeto novo: a cada releitura o temporizador é armado de novo.
      return { end: ends.length > 0 ? Math.min(...ends) : null, key };
    },
    ({ end, key }) => {
      if (end === null) return;
      const timer = setTimeout(() => dropOver(key, end), end - Date.now() + TIMER_SLACK_MS);
      return () => clearTimeout(timer);
    },
  );
  return {
    isRead,
    list,
    mark: markNotices,
    more: () => reading().more,
    refresh: () => dropOver(storageKey()),
    retry: () => {
      setRetrying(true);
      void query.refetch().finally(() => setRetrying(false));
    },
    state: () => (retrying() ? "loading" : (query.data?.outcome ?? "loading")),
    urgent: () => list().filter((notice) => isProblem(notice) && !isRead(notice)).length,
  };
}

/** O projeto do aviso; `null` nos do servidor e nos de mais de um projeto. */
export function noticeScope({ project, workspace }: AssistantNotice): TurnScope | null {
  return project !== null && workspace !== null ? { project, workspace } : null;
}

const NAME_MAX = 200;
/** Marcas de direção e letras da direita para a esquerda trocariam a ordem da frase. */
const TURNS_AROUND = /[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\p{Script=Arabic}\p{Script=Hebrew}]/u;

/** Um nome dentro da pergunta: numa linha, visível, e sem passar do que o turno
 * aceita. */
function plainName(name: string): string {
  const line = Array.from(name.replace(/\s+/g, " ").trim());
  if (line.length === 0) return "“ ”";
  return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX).join("")}…` : line.join("");
}

export interface NoticeQuestion {
  text: string;
  mentions: readonly PlacedMention[];
}

/** Um nome da pergunta e, se for citado com "@", o projeto dele. */
interface Piece {
  text: string;
  mention?: Mention;
}

/** O lugar de um nome na frase traduzida. O nome só entra depois, então nada do que
 * ele tenha escrito é lido como lugar. */
const slot = (index: number) => `\ue000${index}\ue001`;
const SLOTS = /\ue000(\d+)\ue001/;

/** Põe cada nome no lugar e anota onde cada menção ficou. */
function fill(sentence: string, pieces: readonly Piece[]): NoticeQuestion {
  const mentions: PlacedMention[] = [];
  let text = "";
  sentence.split(SLOTS).forEach((part, at) => {
    if (at % 2 === 0) {
      text += part;
      return;
    }
    const { mention, text: name } = pieces[Number(part)];
    const isolate = TURNS_AROUND.test(name);
    if (isolate) text += "\u2068";
    if (mention) mentions.push({ ...mention, start: text.length });
    text += isolate ? `${name}\u2069` : name;
  });
  return { mentions, text };
}

/** A pergunta pronta do aviso, com nomes e nunca com ids. `mentions` diz se o
 * engine aceita "@". */
export function noticeQuestion(notice: AssistantNotice, mentions: boolean): NoticeQuestion {
  const { kind, operation, params, project, workspace } = notice;
  const pieces: Piece[] = [];
  const put = (piece: Piece) => slot(pieces.push(piece) - 1);
  const write = (name: string) => put({ text: plainName(name) });
  const cite = (name: string) => {
    const cited = pieces.filter(({ mention }) => mention).length;
    if (!mentions || workspace === null || cited === MAX_MENTIONS) return write(name);
    const label = plainName(name);
    return put({ mention: { label, project: name, workspace }, text: `@${label}` });
  };
  const sentence = t(() => {
    const place = write(workspace ?? "");
    if (kind === "shared_project_name" && Array.isArray(params.projects) && workspace !== null) {
      const names = params.projects.filter((name) => typeof name === "string");
      const projects = listed(names, cite, MAX_MENTIONS);
      if (operation === null) return m.assistant_notice_ask_same_name({ projects, workspace: place });
      return m.assistant_notice_ask_merge({ projects, workspace: place });
    }
    const said = noticeText(notice, write);
    const about = project === null ? said : m.assistant_notice_ask_in_project({ notice: said, project: cite(project), workspace: place });
    if (operation === null) return m.assistant_notice_ask_explain({ notice: about });
    return m.assistant_notice_ask_resolve({ notice: about, operation: put({ text: operationTitle(operation) }) });
  });
  return fill(sentence, pieces);
}
