// O que o servidor mediu e a pessoa precisa saber (`GET /assistant/notices`): a
// lista, o que ela escondeu e a pergunta pronta de cada aviso. A tela não deduz
// nada: quem vê o quê é decisão do servidor.

import type { QueryClient } from "@tanstack/solid-query";
import { createSignal } from "solid-js";

import { apiErrorFrom, isRecord, type TurnScope } from "~/lib/assistant-api";
import { MAX_MENTIONS, type Mention, type PlacedMention } from "~/lib/assistant-mentions";
import { checkSession } from "~/lib/assistant-thread";
import { authMe, identityKey } from "~/lib/auth";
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

/** Uma lista e quando foi pedida, no relógio do navegador. */
interface Reading extends NoticeList {
  readAt: number;
}

const UNREAD: Reading = { ...NOTHING, readAt: 0 };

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

/** Os avisos são um extra: qualquer falha, também a rota que um engine anterior não
 * tem, é uma lista vazia, sem erro na tela. */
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
    if (!response.ok) throw await apiErrorFrom(response);
    const list = parseNotices(await response.json());
    if (settled(key, before, list)) {
      // Outra conta pode ter entrado em outra aba: a lista seria a dela.
      const session = await checkSession(() => identityKey(authMe()) === person);
      if (session.state !== "confirmed" || session.owner !== person) return UNREAD;
      // De novo: outra aba pode ter gravado durante a conferência.
      const hidden = settled(key, before, list);
      if (hidden) saveHidden(key, hidden);
    }
    return { ...list, readAt };
  } catch (error) {
    if (signal.aborted) throw error;
    return UNREAD;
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

const HIDDEN_KEY = "ai-memory-ui.notices-hidden";
/** Os mais novos que ficam guardados: a lista não cresce sem fim. */
const HIDDEN_MAX = 500;
/** Por quanto tempo se sabe que um problema acabou: o bastante para as outras abas
 * lerem de novo. */
const ENDED_MS = 24 * 60 * 60_000;

/** Como o aviso estava quando a pessoa o escondeu. `null` no que um formato antigo
 * não guardava, até a próxima leitura dos avisos. */
interface HiddenAt {
  count: number | null;
  severity: NoticeSeverity | null;
  /** Quando se viu que o problema acabou. Continua escondido nas listas pedidas até
   * essa hora, que outra aba pode ter; numa posterior, o problema voltou. */
  ended: number | null;
}
type Hidden = ReadonlyMap<string, HiddenAt>;

const [hiddenChanged, setHiddenChanged] = createSignal(0);
/** Sem armazenamento, o que foi escondido vale até recarregar. */
const unsaved = new Map<string, Hidden>();

/** O prefixo separa dois servidores do mesmo endereço. Da pessoa, só o nome: mudar de
 * papel não traz de volta o que ela escondeu. */
const hiddenKey = () => `${HIDDEN_KEY}${BASE_PATH && `.${BASE_PATH}`}.${authMe()?.username ?? ""}`;

function parseHidden(raw: string | null): Hidden {
  const stored: unknown = JSON.parse(raw ?? "[]");
  if (!Array.isArray(stored)) return new Map();
  return new Map(
    stored.flatMap((one: unknown): Array<[string, HiddenAt]> => {
      if (typeof one === "string") return [[one, { count: null, ended: null, severity: null }]];
      if (!isRecord(one) || typeof one.id !== "string") return [];
      const { count, ended = null, id, severity } = one;
      // Uma hora que não existe ou ainda não chegou calaria o aviso: ele volta.
      if (ended !== null && !(isCount(ended) && ended <= Date.now())) return [];
      return [[id, { count: isCount(count) ? count : null, ended, severity: isSeverity(severity) ? severity : null }]];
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
  }
  setHiddenChanged((count) => count + 1);
}

// Outra aba escondeu ou trouxe de volta (`null`: apagou tudo). Só relê: cada pessoa
// tem a própria chave, e a de outra não muda a lista desta.
window.addEventListener("storage", ({ key }) => {
  if (key === null || key.startsWith(HIDDEN_KEY)) setHiddenChanged((count) => count + 1);
});

function hideNotice({ count, id, severity }: AssistantNotice): void {
  const key = hiddenKey();
  const hidden = new Map(readHidden(key));
  // Sai e entra: o último a ser escondido é o último da fila.
  hidden.delete(id);
  saveHidden(key, hidden.set(id, { count, ended: null, severity }));
}

function showNotices(ids: readonly string[]): void {
  const key = hiddenKey();
  saveHidden(key, new Map([...readHidden(key)].filter(([id]) => !ids.includes(id))));
}

/** O problema cresceu ou ficou mais grave desde que foi escondido. */
function isWorse({ count, severity }: AssistantNotice, at: HiddenAt): boolean {
  return (at.count !== null && count > at.count) || (at.severity !== null && rank(severity) < rank(at.severity));
}

/** O mais leve dos dois, para que piorar de novo apareça. É também quando um formato
 * antigo ganha o que não guardava. */
function eased({ count, severity }: AssistantNotice, at: HiddenAt): HiddenAt {
  return {
    count: Math.min(count, at.count ?? count),
    ended: null,
    severity: at.severity === null || rank(severity) > rank(at.severity) ? severity : at.severity,
  };
}

const isSame = (a: HiddenAt | undefined, b: HiddenAt) =>
  a?.count === b.count && a.ended === b.ended && a.severity === b.severity;

/**
 * O guardado depois de uma leitura nova, ou `null` se nada muda: o que melhorou fica
 * como está agora, e o que acabou é marcado, para o aviso voltar se o problema voltar.
 * O que não veio só acabou se a lista estiver completa. O que mudou depois do pedido
 * (`before`), nesta aba ou em outra, é mais novo que a resposta e fica como está.
 */
function settled(key: string, before: Hidden, { complete, notices }: NoticeList): Hidden | null {
  const found = new Map(notices.map((notice) => [notice.id, notice]));
  const now = Date.now();
  const hidden = new Map(readHidden(key));
  let changed = false;
  for (const [id, at] of [...hidden]) {
    if (at.ended !== null) {
      if (now - at.ended > ENDED_MS) changed = hidden.delete(id);
      continue;
    }
    if (!isSame(before.get(id), at)) continue;
    const notice = found.get(id);
    if (!notice && !complete) continue;
    const next = notice ? eased(notice, at) : { ...at, ended: now };
    if (isSame(next, at)) continue;
    hidden.set(id, next);
    changed = true;
  }
  return changed ? hidden : null;
}

export interface AssistantNotices {
  /** Os que a pessoa não escondeu, os mais graves primeiro. */
  shown: () => AssistantNotice[];
  hidden: () => AssistantNotice[];
  more: () => number;
  /** O número no ícone: sugestão não conta. */
  urgent: () => number;
  /** Até o problema acabar, crescer ou ficar mais grave. */
  hide: (notice: AssistantNotice) => void;
  /** Traz de volta os escondidos desta lista. */
  restore: () => void;
}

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
  const list = () => query.data ?? UNREAD;
  const isHidden = (notice: AssistantNotice) => {
    const at = readHidden(hiddenKey()).get(notice.id);
    if (at === undefined) return false;
    return at.ended === null ? !isWorse(notice, at) : list().readAt <= at.ended;
  };
  const shown = () => list().notices.filter((notice) => !isHidden(notice));
  const hidden = () => list().notices.filter(isHidden);
  return {
    hidden,
    hide: hideNotice,
    more: () => list().more,
    restore: () => showNotices(hidden().map(({ id }) => id)),
    shown,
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
