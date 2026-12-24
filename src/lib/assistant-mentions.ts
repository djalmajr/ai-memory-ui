// Menções da pergunta: "@nome" fica no próprio texto, e a menção vale enquanto o
// texto dela estiver lá. Aqui ficam as regras do texto e a busca do menu, sem tela.

import type { QueryClient } from "@tanstack/solid-query";

import { listProjects, recentPages, searchPages } from "~/lib/api";
import type { TurnMention, TurnScope } from "~/lib/assistant-api";
import type { ProjectSummary } from "~/lib/types";

/** Teto do engine por mensagem: acima disso o turno volta 400. */
export const MAX_MENTIONS = 10;

export interface Mention extends TurnMention {
  /** O que aparece depois do "@". */
  label: string;
}

/** Uma menção no texto, com a posição do "@". */
export interface PlacedMention extends Mention {
  start: number;
}

/** Um campo de pergunta: o texto e o que ele menciona. */
export interface MentionDraft {
  text: string;
  /** Na ordem do texto. */
  placed: readonly PlacedMention[];
  /** Tudo o que já foi escolhido neste campo: desfazer ou colar traz de volta. */
  known: readonly Mention[];
  /** Uma menção foi recusada por passar do teto. */
  full: boolean;
}

export const EMPTY_DRAFT: MentionDraft = { full: false, known: [], placed: [], text: "" };

export function draftOf(text: string, placed: readonly PlacedMention[] = []): MentionDraft {
  return { full: false, known: placed.map(({ start: _start, ...mention }) => mention), placed, text };
}

export function mentionKey({ path, project, workspace }: TurnMention): string {
  return JSON.stringify([workspace, project, path ?? null]);
}

/** O que vai no pedido: cada projeto ou página uma vez, sem rótulo nem posição. */
export function turnMentions(placed: readonly PlacedMention[]): TurnMention[] {
  const unique = new Map(placed.map((mention) => [mentionKey(mention), mention]));
  return [...unique.values()].map(({ path, project, workspace }) => ({
    workspace,
    project,
    ...(path !== undefined && { path }),
  }));
}

const WORD_BEFORE = /[\p{L}\p{N}_]$/u;
/** "@smart-city." termina uma frase; "@smart-city-2" é outro nome. */
const NAME_GOES_ON = /^(?:[\p{L}\p{N}\p{M}_-]|[./][\p{L}\p{N}])/u;

/** O rótulo escrito depois do "@" em `at`; o mais longo, quando um começa outro. */
function labelAt(text: string, at: number, labels: readonly string[]): string | undefined {
  if (text[at] !== "@" || WORD_BEFORE.test(text.slice(0, at))) return undefined;
  let found: string | undefined;
  for (const label of labels) {
    if (label.length <= (found?.length ?? 0) || !text.startsWith(label, at + 1)) continue;
    const end = at + 1 + label.length;
    if (!NAME_GOES_ON.test(text.slice(end, end + 4))) found = label;
  }
  return found;
}

/** O "@" em `at` já é uma menção inteira: não há o que completar. */
export function isWholeMention(text: string, at: number, known: readonly Mention[]): boolean {
  return labelAt(text, at, known.map(({ label }) => label)) !== undefined;
}

/**
 * O campo depois de uma mudança do texto. Duas páginas podem ter o mesmo título:
 * cada "@título" que a mudança não tocou continua sendo a página que já era.
 * `caret` é o fim do trecho digitado; sem ele, "@A @A" não diria qual saiu.
 */
export function typeDraft(draft: MentionDraft, text: string, caret = text.length): MentionDraft {
  const before = draft.text;
  const shortest = Math.min(before.length, text.length);
  let tail = 0;
  while (
    tail < Math.min(shortest, text.length - caret) &&
    before[before.length - 1 - tail] === text[text.length - 1 - tail]
  ) tail += 1;
  let head = 0;
  while (head < shortest - tail && before[head] === text[head]) head += 1;

  const labels = draft.known.map(({ label }) => label);
  const moved = text.length - before.length;
  const targets = new Set<string>();
  const placed: PlacedMention[] = [];
  let full = false;
  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    const label = labelAt(text, at, labels);
    if (label === undefined) continue;
    const kept = draft.placed.find((mention) => {
      if (mention.label !== label) return false;
      if (mention.start + 1 + label.length <= head) return mention.start === at;
      return mention.start >= before.length - tail && mention.start + moved === at;
    });
    const mention = kept ?? draft.known.findLast((one) => one.label === label)!;
    const key = mentionKey(mention);
    if (targets.size >= MAX_MENTIONS && !targets.has(key)) {
      full = true;
      continue;
    }
    targets.add(key);
    placed.push({ ...mention, start: at });
    at += label.length;
  }
  return { full, known: draft.known, placed, text };
}

/** A pessoa escolheu `mention` no menu, que ainda vai escrever o texto dela.
 * Além do teto nada muda, só o aviso. */
export function pickMention(draft: MentionDraft, mention: Mention): MentionDraft {
  const targets = new Set(draft.placed.map(mentionKey));
  const key = mentionKey(mention);
  if (targets.size >= MAX_MENTIONS && !targets.has(key)) return { ...draft, full: true };
  const others = draft.known.filter((one) => mentionKey(one) !== key || one.label !== mention.label);
  return { ...draft, full: false, known: [...others, mention] };
}

export interface TextPart {
  text: string;
  mention?: PlacedMention;
}

/** O texto enviado, cortado nas menções. */
export function textParts(text: string, placed: readonly PlacedMention[] = []): TextPart[] {
  const parts: TextPart[] = [];
  let from = 0;
  for (const mention of placed) {
    const end = mention.start + 1 + mention.label.length;
    if (mention.start > from) parts.push({ text: text.slice(from, mention.start) });
    parts.push({ mention, text: text.slice(mention.start, end) });
    from = end;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

export interface MentionChoice {
  /** Identidade no menu. */
  value: string;
  label: string;
  /** Segunda linha: onde fica. */
  detail: string;
  mention: Mention;
}

export interface MentionChoices {
  projects: MentionChoice[];
  pages: MentionChoice[];
}

const PROJECTS_SHOWN = 5;
const PAGES_SHOWN = 8;
/** Não há rota de páginas recentes de tudo: valem as dos projetos mais recentes. */
const RECENT_PROJECTS = 3;

interface FoundPage extends TurnScope {
  path: string;
  title: string;
}

const newestFirst = (a: string | null, b: string | null) => (b ?? "").localeCompare(a ?? "");

async function latestPages(
  client: QueryClient,
  projects: readonly ProjectSummary[],
  scope: TurnScope | null,
): Promise<FoundPage[]> {
  const recent = projects.slice(0, RECENT_PROJECTS);
  const current = projects.find(
    (one) => one.workspace_name === scope?.workspace && one.project_name === scope.project,
  );
  const from = current && !recent.includes(current) ? [current, ...recent] : recent;
  const lists = await Promise.allSettled(
    from.map(async ({ project_name: project, workspace_name: workspace }) => {
      const pages = await client.fetchQuery({
        queryFn: () => recentPages({ project, workspace }),
        queryKey: ["recent", workspace, project],
        retry: false,
      });
      return pages.map((page) => ({ ...page, project, workspace }));
    }),
  );
  // Um projeto que falha não esconde os outros.
  const failed = lists.find((list) => list.status === "rejected");
  if (failed && lists.every((list) => list.status === "rejected")) throw failed.reason;
  return lists
    .flatMap((list) => (list.status === "fulfilled" ? list.value : []))
    .sort((a, b) => newestFirst(a.updated_at, b.updated_at));
}

/**
 * Opções do menu. As rotas e o cache são os da paleta de comandos, então as
 * permissões e a limpeza na troca de identidade também são. Sem repetir sozinho uma
 * falha: digitar de novo já repete.
 */
export async function findMentions(
  client: QueryClient,
  query: string,
  scope: TurnScope | null,
): Promise<MentionChoices> {
  const [all, hits] = await Promise.all([
    client.fetchQuery({ queryFn: () => listProjects(), queryKey: ["shell", "projects"], retry: false }),
    query === ""
      ? null
      : client.fetchQuery({
          queryFn: () => searchPages(query),
          queryKey: ["shell", "search", query, { kind: "global" }],
          retry: false,
        }),
  ]);
  const projects = all.toSorted((a, b) => newestFirst(a.last_updated, b.last_updated));
  const typed = query.toLowerCase();
  const matching = projects
    .filter((one) => `${one.workspace_name}/${one.project_name}`.toLowerCase().includes(typed))
    .slice(0, PROJECTS_SHOWN);
  const found: FoundPage[] = hits ?? (await latestPages(client, projects, scope));

  const pages = new Map<string, MentionChoice>();
  for (const { path, project, title, workspace } of found) {
    if (pages.size === PAGES_SHOWN) break;
    const label = title.replace(/\s+/g, " ").trim() || path;
    const mention = { label, path, project, workspace };
    const value = mentionKey(mention);
    if (!pages.has(value)) pages.set(value, { detail: `${workspace}/${project}`, label, mention, value });
  }
  const names = [...projects.map((one) => one.project_name), ...[...pages.values()].map((one) => one.label)];
  return {
    pages: [...pages.values()],
    projects: matching.map(({ project_name: project, workspace_name: workspace }) => {
      const detail = `${workspace}/${project}`;
      const label = names.filter((name) => name === project).length > 1 ? detail : project;
      const mention = { label, project, workspace };
      return { detail, label, mention, value: mentionKey(mention) };
    }),
  };
}
