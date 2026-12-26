// O que o servidor mediu e a pessoa precisa saber (`GET /assistant/notices`): a
// lista, o que ela adiou e a pergunta pronta de cada aviso. A tela não deduz
// nada: quem vê o quê é decisão do servidor.

import type { QueryClient } from "@tanstack/solid-query";
import { isISODate, isoDate } from "@ui-sdk/solid/date";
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
  const key = hiddenKey();
  const before = readHidden(key);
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
    const hidden = settled(key, before, list);
    if (hidden) saveHidden(key, hidden);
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

/** Os prazos prontos, na ordem do menu. */
const PRESETS = ["1h", "2h", "4h", "today", "1d", "1w"] as const;
export type SnoozePreset = (typeof PRESETS)[number];
/** Por quanto tempo a pessoa pode adiar: um prazo pronto, ou um dia ("2026-12-31"). */
export type SnoozeFor = SnoozePreset | { day: string };

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
/** A que horas acaba o dia e a que horas volta o aviso no dia escolhido, no relógio da pessoa. */
const TODAY_HOUR = 18;
const DAY_TIME = "09:00:00";
/** Até quantos dias à frente a pessoa pode escolher. */
const DAYS_MAX = 30;

const LENGTHS: Record<Exclude<SnoozePreset, "today">, number> = {
  "1d": DAY_MS,
  "1h": HOUR_MS,
  "1w": WEEK_MS,
  "2h": 2 * HOUR_MS,
  "4h": 4 * HOUR_MS,
};

type Severity = Pick<AssistantNotice, "severity">;

/** Só o que ainda faz sentido agora. Um erro grave não pode ficar mais de um dia fora da vista. */
export function snoozePresets({ severity }: Severity, now = Date.now()): SnoozePreset[] {
  return PRESETS.filter((preset) => {
    if (preset === "today") return snoozeEnd(preset, now) - now >= HOUR_MS;
    return preset !== "1w" || severity !== "error";
  });
}

/** O dia no calendário da pessoa, tantos dias depois. */
function dayAfter(now: number, days: number): string {
  const date = new Date(now);
  date.setDate(date.getDate() + days);
  return isoDate(date.getFullYear(), date.getMonth() + 1, date.getDate())!;
}

/** Os dias que a pessoa pode escolher, de amanhã até o último; `null` num erro grave. */
export function snoozeDays({ severity }: Severity, now = Date.now()): { first: string; last: string } | null {
  if (severity === "error") return null;
  return { first: dayAfter(now, 1), last: dayAfter(now, DAYS_MAX) };
}

/** A hora em que o aviso volta. */
export function snoozeEnd(choice: SnoozeFor, now = Date.now()): number {
  if (choice === "today") return new Date(now).setHours(TODAY_HOUR, 0, 0, 0);
  if (typeof choice === "string") return now + LENGTHS[choice];
  // Sem fuso no texto, a hora é a da pessoa, também na mudança do horário de verão.
  return new Date(`${choice.day}T${DAY_TIME}`).getTime();
}

function canSnooze(notice: Severity, choice: SnoozeFor, now: number): boolean {
  if (typeof choice === "string") return snoozePresets(notice, now).includes(choice);
  const days = snoozeDays(notice, now);
  return days !== null && isISODate(choice.day) && choice.day >= days.first && choice.day <= days.last;
}

/** O maior prazo que a gravidade aceita, para quem adiou em `from`. */
function longestEnd(severity: NoticeSeverity | null, from: number): number {
  const days = snoozeDays({ severity: severity ?? "warning" }, from);
  return days === null ? from + DAY_MS : snoozeEnd({ day: days.last }, from);
}

/** A chave é a de quando se escondia para sempre: o que já estava lá ganha um prazo. */
const HIDDEN_KEY = "ai-memory-ui.notices-hidden";
/** Os mais novos que ficam guardados: a lista não cresce sem fim. */
const HIDDEN_MAX = 500;
/** Por quanto tempo se sabe que um problema acabou: o bastante para as outras abas
 * lerem de novo. */
const ENDED_MS = DAY_MS;

/** Como o aviso estava quando a pessoa o adiou. `null` no que um formato antigo
 * não guardava, até a próxima leitura dos avisos. */
interface HiddenAt {
  count: number | null;
  severity: NoticeSeverity | null;
  /** Quando se viu que o problema acabou. Continua escondido nas listas pedidas até
   * essa hora, que outra aba pode ter; numa posterior, o problema voltou. */
  ended: number | null;
  /** Quando a pessoa adiou. `null` no que um formato antigo não guardava, até a próxima
   * leitura, que passa a ser o começo do prazo. */
  from: number | null;
  /** Quando o aviso volta. `null` no que foi escondido sem prazo, até a próxima leitura. */
  until: number | null;
}
type Hidden = ReadonlyMap<string, HiddenAt>;

const [hiddenChanged, setHiddenChanged] = createSignal(0);
/** Sem armazenamento, o que foi adiado vale até recarregar. */
const unsaved = new Map<string, Hidden>();

/** O prefixo separa dois servidores do mesmo endereço. Da pessoa, só o nome: mudar de
 * papel não traz de volta o que ela adiou. */
const hiddenKey = () => `${HIDDEN_KEY}${BASE_PATH && `.${BASE_PATH}`}.${authMe()?.username ?? ""}`;

/** O prazo dentro do maior que a gravidade aceita, a contar de quando a pessoa adiou. O que
 * foi escondido sem prazo ganha uma semana, ou um dia se for um erro grave. */
function bounded(at: HiddenAt, now: number): HiddenAt {
  const from = at.from ?? now;
  return { ...at, from, until: Math.min(at.until ?? from + WEEK_MS, longestEnd(at.severity, from)) };
}

function parseHidden(raw: string | null): Hidden {
  const stored: unknown = JSON.parse(raw ?? "[]");
  if (!Array.isArray(stored)) return new Map();
  // Mais longe que o maior prazo, com um dia de folga para o relógio acertado: não foi
  // a pessoa quem escolheu, e calaria o aviso.
  const now = Date.now();
  const last = longestEnd(null, now) + DAY_MS;
  return new Map(
    stored.flatMap((one: unknown): Array<[string, HiddenAt]> => {
      if (typeof one === "string") return [[one, { count: null, ended: null, from: null, severity: null, until: null }]];
      if (!isRecord(one) || typeof one.id !== "string") return [];
      const { count, ended = null, from = null, id, severity, until = null } = one;
      if (ended !== null && !isCount(ended)) return [];
      if (until !== null && (!isCount(until) || until > last)) return [];
      if (from !== null && !isCount(from)) return [];
      const at = { count: isCount(count) ? count : null, ended, from, severity: isSeverity(severity) ? severity : null, until };
      return [[id, from === null ? at : bounded(at, now)]];
    }),
  );
}

function readHidden(key: string): Hidden {
  hiddenChanged();
  const kept = unsaved.get(key);
  if (kept) return kept;
  try {
    return parseHidden(localStorage.getItem(key));
  } catch {
    return new Map();
  }
}

function saveHidden(key: string, hidden: Hidden): void {
  const kept = [...hidden].slice(-HIDDEN_MAX);
  try {
    localStorage.setItem(key, JSON.stringify(kept.map(([id, { ended, ...at }]) => ({ id, ...at, ...(ended !== null && { ended }) }))));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, new Map(kept));
    // O que ficou guardado está velho, e pode ser de quando não havia prazo.
    try {
      localStorage.removeItem(key);
    } catch {
      // Sem armazenamento, também não há o que apagar.
    }
  }
  setHiddenChanged((count) => count + 1);
}

const readHiddenAgain = () => setHiddenChanged((count) => count + 1);

// Outra aba adiou ou trouxe de volta (`null`: apagou tudo). Só relê: cada pessoa
// tem a própria chave, e a de outra não muda a lista desta.
window.addEventListener("storage", ({ key }) => {
  if (key === null || key.startsWith(HIDDEN_KEY)) readHiddenAgain();
});

/** O prazo venceu, ou a hora em que a pessoa adiou ainda não chegou: o relógio foi
 * acertado para trás, e o prazo duraria mais do que ela escolheu. */
function isOver({ from, until }: HiddenAt): boolean {
  const now = Date.now();
  return (until !== null && until <= now) || (from !== null && from > now);
}

/** Tira do guardado o que venceu e refaz a lista e o número. `passed`: um prazo que o
 * temporizador esperou inteiro, mesmo que o relógio tenha voltado no meio. */
function dropOver(key: string, passed = 0): void {
  const hidden = [...readHidden(key)];
  const left = hidden.filter(([, at]) => !isOver(at) && (at.until === null || at.until > passed));
  if (left.length < hidden.length) saveHidden(key, new Map(left));
  else readHiddenAgain();
}

// O computador dormiu, ou o relógio foi acertado: o temporizador do prazo atrasa.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") dropOver(hiddenKey());
});

/** Adia o aviso e diz até quando; `null` se ele não aceita esse prazo, ou já não aceita. */
function snoozeNotice(notice: AssistantNotice, choice: SnoozeFor): number | null {
  const from = Date.now();
  if (!canSnooze(notice, choice, from)) return null;
  const { count, id, severity } = notice;
  const key = hiddenKey();
  const hidden = new Map(readHidden(key));
  const until = snoozeEnd(choice, from);
  // Sai e entra: o último a ser adiado é o último da fila.
  hidden.delete(id);
  saveHidden(key, hidden.set(id, { count, ended: null, from, severity, until }));
  return until;
}

function showNotice({ id }: AssistantNotice): void {
  const key = hiddenKey();
  const hidden = new Map(readHidden(key));
  if (hidden.delete(id)) saveHidden(key, hidden);
}

/** O problema cresceu ou ficou mais grave desde que foi adiado. */
function isWorse({ count, severity }: AssistantNotice, at: HiddenAt): boolean {
  return (at.count !== null && count > at.count) || (at.severity !== null && rank(severity) < rank(at.severity));
}

/** O mais leve dos dois, para que piorar de novo apareça. É também quando um formato
 * antigo ganha o que não guardava. */
function eased({ count, severity }: AssistantNotice, at: HiddenAt): HiddenAt {
  return {
    count: Math.min(count, at.count ?? count),
    ended: null,
    from: at.from,
    severity: at.severity === null || rank(severity) > rank(at.severity) ? severity : at.severity,
    until: at.until,
  };
}

const isSame = (a: HiddenAt | undefined, b: HiddenAt) =>
  a?.count === b.count && a.ended === b.ended && a.from === b.from && a.severity === b.severity && a.until === b.until;

/**
 * O guardado depois de uma leitura nova, ou `null` se nada muda: o que melhorou fica
 * como está agora, e o que acabou é marcado, para o aviso voltar se o problema voltar.
 * O que foi escondido sem prazo ganha um, e o prazo vencido sai.
 * O que não veio só acabou se a lista estiver completa. O que mudou depois do pedido
 * (`before`), nesta aba ou em outra, é mais novo que a resposta e fica como está.
 */
function settled(key: string, before: Hidden, { complete, notices }: NoticeList): Hidden | null {
  const found = new Map(notices.map((notice) => [notice.id, notice]));
  const now = Date.now();
  const hidden = new Map(readHidden(key));
  let changed = false;
  for (const [id, at] of [...hidden]) {
    if (isOver(at)) {
      changed = hidden.delete(id);
      continue;
    }
    if (at.ended !== null) {
      // Uma hora que ainda não chegou (relógio atrasado) calaria o aviso.
      if (at.ended > now || now - at.ended > ENDED_MS) changed = hidden.delete(id);
      continue;
    }
    if (!isSame(before.get(id), at)) continue;
    const notice = found.get(id);
    const seen = notice ? eased(notice, at) : { ...at, ended: complete ? now : null };
    const next = bounded(seen, now);
    if (isSame(next, at)) continue;
    hidden.set(id, next);
    changed = true;
  }
  return changed ? hidden : null;
}

/** `missing`: um engine sem avisos, e a tela não os oferece. */
export type NoticesState = "failed" | "loading" | "missing" | "read";

export interface AssistantNotices {
  state: () => NoticesState;
  /** Os que a pessoa não adiou, os mais graves primeiro. */
  shown: () => AssistantNotice[];
  snoozed: () => AssistantNotice[];
  more: () => number;
  /** O número no ícone: sugestão não conta. */
  urgent: () => number;
  /** Até o prazo, ou antes, se o problema acabar e voltar, crescer ou ficar mais grave.
   * Diz quando o aviso volta; `null` se ele não aceita esse prazo. */
  snooze: (notice: AssistantNotice, choice: SnoozeFor) => number | null;
  /** Quando um adiado volta. */
  backAt: (notice: AssistantNotice) => number | null;
  /** Traz um adiado de volta antes do prazo. */
  show: (notice: AssistantNotice) => void;
  /** Confere os prazos agora, sem consultar o servidor. */
  refresh: () => void;
  /** Consulta de novo, depois de uma falha. */
  retry: () => void;
}

/** Folga do temporizador, que em alguns navegadores dispara um pouco antes da hora. */
const TIMER_SLACK_MS = 50;
/** Um temporizador de mais de 24 dias dispara na hora: o prazo longo é esperado aos poucos. */
const TIMER_MAX_MS = DAY_MS;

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
  const list = () => query.data ?? FAILED;
  const isSnoozed = (notice: AssistantNotice) => {
    const at = readHidden(hiddenKey()).get(notice.id);
    if (at === undefined || isOver(at)) return false;
    return at.ended === null ? !isWorse(notice, at) : list().readAt <= at.ended;
  };
  // Uma conta só para o número e a lista: feitas em horas diferentes, discordariam de um
  // prazo que venceu entre elas.
  const split = createMemo(() => {
    const [shown, snoozed]: AssistantNotice[][] = [[], []];
    for (const notice of list().notices) (isSnoozed(notice) ? snoozed : shown).push(notice);
    return { shown, snoozed };
  });
  const shown = () => split().shown;
  // O prazo pode vencer com a tela aberta, sem outra leitura do servidor.
  createEffect(
    () => {
      const key = hiddenKey();
      const ends = [...readHidden(key).values()].flatMap((at) => (at.until === null || isOver(at) ? [] : [at.until]));
      // Sempre um objeto novo: a cada releitura o temporizador é armado de novo.
      return { end: ends.length > 0 ? Math.min(...ends) : null, key };
    },
    ({ end, key }) => {
      if (end === null) return;
      const left = end - Date.now() + TIMER_SLACK_MS;
      const timer = setTimeout(() => dropOver(key, left > TIMER_MAX_MS ? 0 : end), Math.min(left, TIMER_MAX_MS));
      return () => clearTimeout(timer);
    },
  );
  return {
    backAt: ({ id }) => readHidden(hiddenKey()).get(id)?.until ?? null,
    more: () => list().more,
    refresh: () => dropOver(hiddenKey()),
    retry: () => {
      setRetrying(true);
      void query.refetch().finally(() => setRetrying(false));
    },
    show: showNotice,
    shown,
    snooze: snoozeNotice,
    snoozed: () => split().snoozed,
    state: () => (retrying() ? "loading" : (query.data?.outcome ?? "loading")),
    urgent: () => shown().filter(({ severity }) => severity !== "suggestion").length,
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
