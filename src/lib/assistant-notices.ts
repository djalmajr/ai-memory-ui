// O que o servidor mediu e a pessoa precisa saber (`GET /assistant/notices`): a
// lista, o que ela escondeu e a pergunta pronta de cada aviso. A tela não deduz
// nada: quem vê o quê é decisão do servidor.

import type { QueryClient } from "@tanstack/solid-query";
import { createSignal } from "solid-js";

import { apiErrorFrom, isRecord, type TurnScope } from "~/lib/assistant-api";
import { EMPTY_DRAFT, MAX_MENTIONS, typeDraft, type Mention, type PlacedMention } from "~/lib/assistant-mentions";
import { authMe, identityKey } from "~/lib/auth";
import { API_ROOT } from "~/lib/base-path";
import { t } from "~/lib/i18n";
import { listed, noticeText } from "~/lib/notice-text";
import { operationTitle } from "~/lib/operation-text";
import { useQuery } from "~/lib/query";
import * as m from "~/paraglide/messages";

const SEVERITIES = ["error", "warning", "suggestion"] as const;
export type NoticeSeverity = (typeof SEVERITIES)[number];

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
}

const NOTHING: NoticeList = { more: 0, notices: [] };

const isCount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isName = (value: unknown): value is string | null => value === null || (typeof value === "string" && value !== "");

/** `null` quando o item não segue o contrato: ele fica de fora, os outros não. */
function parseNotice(value: unknown): AssistantNotice | null {
  if (!isRecord(value)) return null;
  const { count, id, kind, operation, params, project, severity, since, workspace } = value;
  if (typeof id !== "string" || id === "" || typeof kind !== "string" || !isCount(count)) return null;
  if (!SEVERITIES.includes(severity as NoticeSeverity) || !isRecord(params)) return null;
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
    severity: severity as NoticeSeverity,
    since,
    workspace,
  };
}

export function parseNotices(value: unknown): NoticeList {
  if (!isRecord(value) || !Array.isArray(value.notices)) return NOTHING;
  const unique = new Map<string, AssistantNotice>();
  for (const one of value.notices) {
    const notice = parseNotice(one);
    if (notice && !unique.has(notice.id)) unique.set(notice.id, notice);
  }
  const rank = (notice: AssistantNotice) => SEVERITIES.indexOf(notice.severity);
  return {
    more: isCount(value.more) ? value.more : 0,
    notices: [...unique.values()].sort((a, b) => rank(a) - rank(b)),
  };
}

/** Os avisos são um extra: qualquer falha, também a rota que um engine anterior não
 * tem, é uma lista vazia, sem erro na tela. */
async function readNotices(signal: AbortSignal): Promise<NoticeList> {
  try {
    const response = await fetch(`${API_ROOT}/assistant/notices`, {
      credentials: "include",
      headers: { Accept: "application/json" },
      signal,
    });
    if (!response.ok) throw await apiErrorFrom(response);
    return parseNotices(await response.json());
  } catch (error) {
    if (signal.aborted) throw error;
    return NOTHING;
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
/** Os ids mais novos que ficam guardados: a lista não cresce sem fim. */
const HIDDEN_MAX = 500;

const [hiddenChanged, setHiddenChanged] = createSignal(0);
/** Sem armazenamento, o que foi escondido vale até recarregar. */
const unsaved = new Map<string, string[]>();

/** Só o nome: mudar de papel não traz de volta o que a pessoa escondeu. */
const hiddenKey = () => `${HIDDEN_KEY}.${authMe()?.username ?? ""}`;

function hiddenIds(key: string): string[] {
  hiddenChanged();
  const kept = unsaved.get(key);
  if (kept) return kept;
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function saveHidden(key: string, ids: string[]): void {
  const kept = ids.slice(-HIDDEN_MAX);
  try {
    localStorage.setItem(key, JSON.stringify(kept));
    unsaved.delete(key);
  } catch {
    unsaved.set(key, kept);
  }
  setHiddenChanged((count) => count + 1);
}

function hideNotice(id: string): void {
  const key = hiddenKey();
  saveHidden(key, [...hiddenIds(key).filter((one) => one !== id), id]);
}

function showNotices(ids: readonly string[]): void {
  const key = hiddenKey();
  saveHidden(key, hiddenIds(key).filter((one) => !ids.includes(one)));
}

export interface AssistantNotices {
  /** Os que a pessoa não escondeu, os mais graves primeiro. */
  shown: () => AssistantNotice[];
  hidden: () => AssistantNotice[];
  more: () => number;
  /** O número no ícone: sugestão não conta. */
  urgent: () => number;
  hide: (id: string) => void;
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
  const list = () => query.data ?? NOTHING;
  const isHidden = ({ id }: AssistantNotice) => hiddenIds(hiddenKey()).includes(id);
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

/** Um nome dentro da pergunta: numa linha, e sem passar do que o turno aceita. */
function plainName(name: string): string {
  const line = Array.from(name.replace(/\s+/g, " ").trim());
  return line.length > NAME_MAX ? `${line.slice(0, NAME_MAX).join("")}…` : line.join("");
}

const isolated = (text: string) => (TURNS_AROUND.test(text) ? `\u2068${text}\u2069` : text);

export interface NoticeQuestion {
  text: string;
  mentions: readonly PlacedMention[];
}

/** A pergunta pronta do aviso, com nomes e nunca com ids. `mentions` diz se o
 * engine aceita "@". */
export function noticeQuestion(notice: AssistantNotice, mentions: boolean): NoticeQuestion {
  const { kind, operation, params, project, workspace } = notice;
  const known: Mention[] = [];
  const cite = (name: string) => {
    const label = plainName(name);
    if (!mentions || workspace === null || known.length === MAX_MENTIONS) return isolated(label);
    known.push({ label, project: name, workspace });
    return isolated(`@${label}`);
  };
  const place = isolated(plainName(workspace ?? ""));
  const said = noticeText(notice, (name) => isolated(plainName(name)));
  const text = t(() => {
    if (kind === "shared_project_name" && Array.isArray(params.projects) && workspace !== null) {
      const names = params.projects.filter((name) => typeof name === "string");
      const projects = listed(names, cite, MAX_MENTIONS);
      if (operation === null) return m.assistant_notice_ask_same_name({ projects, workspace: place });
      return m.assistant_notice_ask_merge({ projects, workspace: place });
    }
    const about = project === null ? said : m.assistant_notice_ask_in_project({ notice: said, project: cite(project), workspace: place });
    if (operation === null) return m.assistant_notice_ask_explain({ notice: about });
    return m.assistant_notice_ask_resolve({ notice: about, operation: operationTitle(operation) });
  });
  return { mentions: typeDraft({ ...EMPTY_DRAFT, known }, text).placed, text };
}
