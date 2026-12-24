// Menções da pergunta: "@nome" fica no próprio texto, e a menção vale enquanto o
// texto dela estiver lá. Aqui ficam as regras do texto e a busca do menu, sem tela.

import type { QueryClient } from "@tanstack/solid-query";

import { ApiError, findNames, listProjects, recentPages, searchPages } from "~/lib/api";
import type { TurnMention, TurnScope } from "~/lib/assistant-api";
import type { NameMatches, ProjectSummary } from "~/lib/types";

/** Teto do engine por mensagem: acima disso o turno volta 400. */
export const MAX_MENTIONS = 10;

export interface Mention extends TurnMention {
  /** O que aparece depois do "@". */
  label: string;
  /** O rótulo ganhou "(projeto)" ou "(caminho)" para ser só deste item: onde ele
   * está inteiro, é deste item. */
  exact?: boolean;
}

/** Uma menção no texto, com a posição do "@". */
export interface PlacedMention extends Mention {
  start: number;
  /** Reconhecida pelo texto, não escolhida ali: cede a um rótulo mais longo que
   * volte a ficar inteiro ("@app" que sobrou de "@app web"). */
  guess?: boolean;
}

/** Um campo de pergunta: o texto e o que ele menciona. */
export interface MentionDraft {
  text: string;
  /** Na ordem do texto. */
  placed: readonly PlacedMention[];
  /** Escritas no texto, mas além do teto: contam se abrir lugar. */
  over: readonly PlacedMention[];
  /** Tudo o que já foi escolhido neste campo: desfazer ou colar traz de volta.
   * Cada rótulo é de um item só. */
  known: readonly Mention[];
  /** Escolhida no menu, com o texto ainda por escrever. */
  picked?: PlacedMention;
  /** Uma menção foi recusada por passar do teto. */
  full: boolean;
}

export const EMPTY_DRAFT: MentionDraft = { full: false, known: [], over: [], placed: [], text: "" };

export function draftOf(text: string, placed: readonly PlacedMention[] = []): MentionDraft {
  return { full: false, known: placed.map(({ guess: _guess, start: _start, ...mention }) => mention), over: [], placed, text };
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

/** "@rótulo" está inteiro em `at`, sem ser parte de outra palavra. */
function isWritten(text: string, at: number, label: string): boolean {
  const end = at + 1 + label.length;
  return (
    text.startsWith(`@${label}`, at) &&
    !WORD_BEFORE.test(text.slice(0, at)) &&
    !NAME_GOES_ON.test(text.slice(end, end + 4))
  );
}

/** O item citado em `at`; o de rótulo mais longo, quando um começa outro. */
function mentionAt(text: string, at: number, known: readonly Mention[]): Mention | undefined {
  let found: Mention | undefined;
  for (const mention of known) {
    if (mention.label.length > (found?.label.length ?? 0) && isWritten(text, at, mention.label)) found = mention;
  }
  return found;
}

/** O "@" em `at` já é uma menção inteira: não há o que completar. */
export function isWholeMention(text: string, at: number, known: readonly Mention[]): boolean {
  return mentionAt(text, at, known) !== undefined;
}

/**
 * O campo depois de uma mudança do texto. O que a mudança não tocou fica como
 * estava: uma menção não vira outra de rótulo mais longo por causa do que se
 * digita depois dela, e a que perdeu uma letra não vira a de rótulo mais curto.
 * No trecho tocado, vale o rótulo escrito; um rótulo `exact` vale em qualquer
 * lugar. `caret` é o fim do trecho digitado;
 * sem ele, "@A @A" não diria qual saiu.
 */
export function typeDraft(draft: MentionDraft, text: string, caret = text.length): MentionDraft {
  const before = draft.text;
  if (text === before) return draft;
  const shortest = Math.min(before.length, text.length);
  let tail = 0;
  while (
    tail < Math.min(shortest, text.length - caret) &&
    before[before.length - 1 - tail] === text[text.length - 1 - tail]
  ) tail += 1;
  let head = 0;
  while (head < shortest - tail && before[head] === text[head]) head += 1;

  const moved = text.length - before.length;
  const written = [...draft.placed, ...draft.over];
  const keptAt = (at: number) =>
    written.find(({ label, start }) => {
      const same = start + 1 + label.length <= head ? start === at : start >= before.length - tail && start + moved === at;
      return same && isWritten(text, at, label);
    });
  const typedAt = (at: number) => {
    const mention = mentionAt(text, at, draft.known);
    // Um caractere além do rótulo também decide se ele está inteiro ("@a.b").
    const touched = mention && at + 2 + mention.label.length >= head && at <= text.length - tail;
    return touched ? { ...mention, guess: true } : undefined;
  };
  const exact = draft.known.filter((mention) => mention.exact);
  const mentionFor = (at: number): (Mention & { guess?: boolean }) | undefined => {
    const picked = draft.picked?.start === at && isWritten(text, at, draft.picked.label) ? draft.picked : undefined;
    const kept = picked ?? keptAt(at);
    const mention = kept === undefined || kept.guess ? (typedAt(at) ?? kept) : kept;
    const own = mentionAt(text, at, exact);
    return own && own.label.length > (mention?.label.length ?? 0) ? own : mention;
  };
  const targets = new Set<string>();
  const placed: PlacedMention[] = [];
  const over: PlacedMention[] = [];
  for (let at = text.indexOf("@"); at !== -1; at = text.indexOf("@", at + 1)) {
    const mention = mentionFor(at);
    if (mention === undefined) continue;
    const key = mentionKey(mention);
    if (targets.size < MAX_MENTIONS || targets.has(key)) {
      targets.add(key);
      placed.push({ ...mention, start: at });
    } else {
      over.push({ ...mention, start: at });
    }
    at += mention.label.length;
  }
  return { full: over.length > 0, known: draft.known, over, placed, text };
}

/**
 * O que apagar no lugar do trecho entre `caret` e `reach`, que é até onde o navegador
 * iria: nenhuma menção sai em pedaços. `undefined`: o trecho não toca menção, ou o
 * cursor está dentro de uma, e vale o que o navegador faz.
 */
export function mentionCut(
  placed: readonly PlacedMention[],
  caret: number,
  reach: number,
): { end: number; start: number } | undefined {
  let start = Math.min(caret, reach);
  let end = Math.max(caret, reach);
  let cuts = false;
  for (const mention of placed) {
    const after = mention.start + 1 + mention.label.length;
    if (mention.start < caret && caret < after) return undefined;
    if (after <= start || mention.start >= end) continue;
    start = Math.min(start, mention.start);
    end = Math.max(end, after);
    cuts = true;
  }
  return cuts ? { end, start } : undefined;
}

/**
 * Até onde, pelo menos, o Firefox apaga por palavra. Para trás, ele leva os espaços
 * colados ao cursor e a pontuação antes deles, e só passa por outro espaço se for na
 * mesma linha e logo depois de uma palavra. Para a frente, a palavra ou os espaços, e a
 * pontuação que os segue. Emoji conta como palavra.
 */
export function wordReach(text: string, caret: number, back: boolean): number {
  const gap = back
    ? /(?:(?<=[\p{L}\p{N}\p{Cf}\u{10000}-\u{10FFFF}])[^\S\n]+)?[^\s\p{L}\p{N}\p{Cf}\u{10000}-\u{10FFFF}]*\s*$/u.exec(text.slice(0, caret))![0].length
    : /^(?:[\p{L}\p{N}\p{Cf}\u{10000}-\u{10FFFF}]+|\s*)[^\s\p{L}\p{N}\p{Cf}\u{10000}-\u{10FFFF}]*/u.exec(text.slice(caret))![0].length;
  return back ? caret - gap - 1 : caret + gap + 1;
}

/** O rótulo de `mention` neste campo: se outro item já usa o dela, ganha o projeto,
 * depois `workspace/projeto`, depois o caminho. O texto sozinho diz o alvo. */
function ownLabel({ label, path, project, workspace }: Mention, known: readonly Mention[]): string {
  const key = mentionKey({ path, project, workspace });
  const isFree = (text: string) => known.every((one) => one.label !== text || mentionKey(one) === key);
  const place = `${workspace}/${project}`;
  const labels = [label, `${label} (${project})`, `${label} (${place})`];
  if (path !== undefined) labels.push(`${label} (${path})`, `${label} (${place}/${path})`);
  let free = labels.find(isFree);
  for (let count = 2; free === undefined; count += 1) {
    const numbered = `${labels.at(-1)} ${count}`;
    if (isFree(numbered)) free = numbered;
  }
  return free;
}

/** A pessoa escolheu `mention` no menu para o "@" em `start`: `picked` traz o rótulo
 * a escrever. Além do teto nada muda, só o aviso. */
export function pickMention(draft: MentionDraft, mention: Mention, start: number): MentionDraft {
  const targets = new Set(draft.placed.filter((one) => one.start !== start).map(mentionKey));
  const key = mentionKey(mention);
  if (targets.size >= MAX_MENTIONS && !targets.has(key)) return { ...draft, full: true };
  const label = ownLabel(mention, draft.known);
  const own = { ...mention, label, ...(label !== mention.label && { exact: true }) };
  const others = draft.known.filter((one) => one.label !== own.label);
  return { ...draft, full: false, known: [...others, own], picked: { ...own, start } };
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

interface Found {
  projects: readonly TurnScope[];
  pages: readonly FoundPage[];
  /** Todos os projetos conhecidos, para o nome repetido ganhar o workspace. */
  all: readonly TurnScope[];
}

const PROJECTS_KEY = ["shell", "projects"];
const scopeOf = (one: ProjectSummary): TurnScope => ({ project: one.project_name, workspace: one.workspace_name });

async function allProjects(client: QueryClient): Promise<ProjectSummary[]> {
  const all = await client.fetchQuery({ queryFn: () => listProjects(), queryKey: PROJECTS_KEY, retry: false });
  return all.toSorted((a, b) => newestFirst(a.last_updated, b.last_updated));
}

/** Sem texto: os mais recentes. */
async function findRecent(client: QueryClient, scope: TurnScope | null): Promise<Found> {
  const projects = await allProjects(client);
  return { all: projects.map(scopeOf), pages: await latestPages(client, projects, scope), projects: projects.map(scopeOf) };
}

/** Engine sem `/names`: o nome do projeto daqui, e as páginas da busca da paleta. */
async function searchContent(client: QueryClient, query: string): Promise<Found> {
  const [projects, pages] = await Promise.all([
    allProjects(client),
    client.fetchQuery({
      queryFn: () => searchPages(query),
      queryKey: ["shell", "search", query, { kind: "global" }],
      retry: false,
    }),
  ]);
  const typed = query.toLowerCase();
  const all = projects.map(scopeOf);
  return { all, pages, projects: all.filter((one) => `${one.workspace}/${one.project}`.toLowerCase().includes(typed)) };
}

/** Quantas buscas abertas esperam cada texto: dois campos podem dividir um pedido. */
const waiting = new Map<string, number>();

/** O engine faz uma busca de cada vez: a que ninguém mais espera sai da fila. */
async function askNames(client: QueryClient, query: string, signal: AbortSignal): Promise<NameMatches> {
  signal.throwIfAborted();
  const queryKey = ["shell", "names", query];
  let here = true;
  const leave = () => {
    if (!here) return;
    here = false;
    const others = waiting.get(query)! - 1;
    if (others > 0) waiting.set(query, others);
    else waiting.delete(query);
    if (signal.aborted && others === 0) void client.cancelQueries({ exact: true, queryKey });
  };
  waiting.set(query, (waiting.get(query) ?? 0) + 1);
  signal.addEventListener("abort", leave, { once: true });
  try {
    return await client.fetchQuery({
      queryFn: (context) => findNames(query, PAGES_SHOWN, context.signal),
      queryKey,
      retry: false,
    });
  } finally {
    signal.removeEventListener("abort", leave);
    leave();
  }
}

/** Com texto: um pedido só, e a ordem é a do engine. */
async function searchNames(client: QueryClient, query: string, signal: AbortSignal): Promise<Found> {
  // O engine recusa uma busca sem letra nem número; ela também não acharia nada.
  if (!/[\p{L}\p{N}]/u.test(query)) return { all: [], pages: [], projects: [] };
  let found: NameMatches;
  try {
    found = await askNames(client, query, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return searchContent(client, query);
    throw error;
  }
  // Os projetos que o "@" já trouxe; sem eles, valem os da resposta.
  const known = client.getQueryData<ProjectSummary[]>(PROJECTS_KEY)?.map(scopeOf) ?? [];
  const all = new Map([...known, ...found.projects].map((one) => [mentionKey(one), one]));
  return { all: [...all.values()], pages: found.pages, projects: found.projects };
}

/**
 * Opções do menu. As permissões são as das rotas de leitura, e a limpeza do cache na
 * troca de identidade é a de todas. Sem repetir sozinho uma falha: digitar de novo já
 * repete. `signal` avisa que ninguém mais espera esta busca.
 */
export async function findMentions(
  client: QueryClient,
  query: string,
  scope: TurnScope | null,
  signal: AbortSignal,
): Promise<MentionChoices> {
  const found = await (query === "" ? findRecent(client, scope) : searchNames(client, query, signal));

  const pages = new Map<string, MentionChoice>();
  for (const { path, project, title, workspace } of found.pages) {
    if (pages.size === PAGES_SHOWN) break;
    const label = title.replace(/\s+/g, " ").trim() || path;
    const mention = { label, path, project, workspace };
    const value = mentionKey(mention);
    if (!pages.has(value)) pages.set(value, { detail: `${workspace}/${project}`, label, mention, value });
  }
  const names = [...found.all.map((one) => one.project), ...[...pages.values()].map((one) => one.label)];
  return {
    pages: [...pages.values()],
    projects: found.projects.slice(0, PROJECTS_SHOWN).map(({ project, workspace }) => {
      const detail = `${workspace}/${project}`;
      const label = names.filter((name) => name === project).length > 1 ? detail : project;
      const mention = { label, project, workspace };
      return { detail, label, mention, value: mentionKey(mention) };
    }),
  };
}
