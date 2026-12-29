// O menu do modo visual: `@` busca páginas e insere um `[[link]]`; `/` no
// começo de um bloco lista os blocos para inserir. É um menu só com dois
// gatilhos porque o campo é um só: dois menus disputariam os atributos que
// ligam o campo à lista para o leitor de tela.
// A busca do `@` é a do assistente (`findMentions`); o campo é o TipTap, pelo
// adaptador em `editor-mention.ts`. Só páginas, sem a própria página, e só as
// que o `resolveWikilink` alcança pelo alvo montado.

import type { Editor } from "@tiptap/core";
import { useQueryClient } from "@tanstack/solid-query";
import {
  createTriggerMenuController,
  type TriggerMenuSelectDetails,
} from "@ui-sdk/solid/trigger-menu";
import { For, Show, createSignal, onSettled, untrack } from "solid-js";

import { Code, FileText, Heading1, Heading2, Heading3, List, ListOrdered, ListTodo, Minus, Quote, Table, Type } from "~/components/icons";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
} from "~/components/ui/trigger-menu";
import { findMentions, type MentionChoice } from "~/lib/assistant-mentions";
import { applySlashPick, filterSlashBlocks, isSlashBlockContext, type SlashBlockChoice, type SlashBlockId } from "~/lib/editor-blocks";
import {
  filterMentionPages,
  insertWikilinkPick,
  tiptapMentionAdapter,
  wikilinkAttrsFor,
  wikilinkRawForMention,
} from "~/lib/editor-mention";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

const QUERY = /[\p{L}\p{N}\p{M}_\-./]/u;

function slashIcon(id: SlashBlockId) {
  switch (id) {
    case "text":
      return <Type size={16} />;
    case "h1":
      return <Heading1 size={16} />;
    case "h2":
      return <Heading2 size={16} />;
    case "h3":
      return <Heading3 size={16} />;
    case "bulletList":
      return <List size={16} />;
    case "orderedList":
      return <ListOrdered size={16} />;
    case "taskList":
      return <ListTodo size={16} />;
    case "blockquote":
      return <Quote size={16} />;
    case "codeBlock":
      return <Code size={16} />;
    case "table":
      return <Table size={16} />;
    case "horizontalRule":
      return <Minus size={16} />;
  }
}

export function EditorMenu(props: {
  editor: () => Editor | undefined;
  /** O visual editável. Travar ou trocar de aba desmonta o menu e fecha a lista. */
  enabled: () => boolean;
  pagePath?: string;
  project: string;
  workspace: string;
}) {
  const client = useQueryClient();
  const controller = createTriggerMenuController();
  const [result, setResult] = createSignal<"failed" | "none" | "some">("none", { ownedWrite: true });
  const choices = new Map<string, MentionChoice>();
  const [menuOpen, setMenuOpen] = createSignal(false, { ownedWrite: true });
  let stale = false;
  const [trigger, setTrigger] = createSignal<string | null>(null, { ownedWrite: true });
  const editorAdapter = tiptapMentionAdapter(() => props.editor(), isSlashBlockContext);

  const load = async (query: string, { signal }: { signal: AbortSignal }): Promise<MentionChoice[]> => {
    let pages: MentionChoice[] = [];
    let failed = false;
    try {
      const { pages: found } = await findMentions(client, query, untrack(() => ({ project: props.project, workspace: props.workspace })), signal);
      pages = filterMentionPages(found, untrack(() => ({ pagePath: props.pagePath, project: props.project, workspace: props.workspace })));
    } catch {
      failed = true;
    }
    if (signal.aborted) return [];
    stale = false;
    choices.clear();
    for (const page of pages) choices.set(page.value, page);
    setResult(failed ? "failed" : pages.length > 0 ? "some" : "none");
    return pages;
  };

  onSettled(() => {
    // Antes do menu: com a lista velha à vista, Enter e Tab não escolhem.
    const waitForResults = (event: KeyboardEvent) => {
      if (!stale || !untrack(menuOpen) || event.isComposing) return;
      if (event.shiftKey || (event.key !== "Enter" && event.key !== "Tab")) return;
      if (!untrack(() => props.editor())?.view.dom.contains(event.target as Node)) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", waitForResults, true);
    return () => {
      window.removeEventListener("keydown", waitForResults, true);
      if (menuOpen()) controller.close();
    };
  });

  const onSelect = (value: string, details: TriggerMenuSelectDetails<string>) => {
    if (details.match.trigger === "/") {
      const target = untrack(() => props.editor());
      details.preventDefault();
      if (target) applySlashPick(target, details.match, value as SlashBlockId);
      return;
    }
    const choice = choices.get(value);
    const editor = untrack(() => props.editor());
    if (!choice || !editor || choice.mention.path === undefined) {
      details.preventDefault();
      return;
    }
    const { label, path, project, workspace } = choice.mention;
    const attrs = wikilinkAttrsFor(
      wikilinkRawForMention({ label, path, project, workspace }, untrack(() => ({ project: props.project, workspace: props.workspace }))),
      untrack(() => ({ pagePath: props.pagePath, project: props.project, workspace: props.workspace })),
    );
    if (!attrs) {
      details.preventDefault();
      return;
    }
    details.preventDefault();
    insertWikilinkPick(editor, details.match, attrs);
  };

  return (
    <Show when={props.enabled() && props.editor()}>
      <TriggerMenu
        controller={controller}
        editor={editorAdapter}
        onOpenChange={(next, details) => {
          if (next) setTrigger(details.trigger);
          setMenuOpen(next);
          if (!next) setResult("none");
        }}
        onQueryChange={(_query, details) => {
          setTrigger(details.trigger);
          stale = details.trigger === "@";
        }}
        onSelect={onSelect}
        triggers={[
          ...(props.workspace && props.project
            ? [{ boundary: "word" as const, char: "@", items: load, pattern: QUERY }]
            : []),
          { boundary: "line" as const, char: "/", items: (query: string) => filterSlashBlocks(query), pattern: QUERY },
        ]}
      >
        <Show when={menuOpen()}>
          <TriggerMenuStatus class="sr-only">
            {(state) =>
              state.open && !state.loading && state.count > 0
                ? t(() => (trigger() === "/" ? m.page_edit_slash_count : m.assistant_mention_count)({ count: state.count }))
                : ""
            }
          </TriggerMenuStatus>
        </Show>
        <TriggerMenuContent
          align="start"
          // Nasce vazia e só depois recebe as opções: com a altura de uma, ela
          // já não cabe num resto de tela e abre para cima.
          class={cn("min-h-10 max-w-[calc(100vw-2rem)]", trigger() === "/" ? "w-72" : "w-80")}
          data-testid={trigger() === "/" ? "editor-slash" : "editor-mentions"}
          side="bottom"
        >
          {/* Sem bloco com esse nome, a lista fecha: `/` seguido de texto é texto. */}
          <Show when={trigger() !== "/"}>
            <TriggerMenuEmpty class="px-2 py-1.5 text-sm text-foreground/70 empty:hidden">
              {(state) => {
                if (state.loading) return result() === "some" ? null : t(() => m.assistant_mention_searching());
                if (result() === "failed") return t(() => m.assistant_mention_failed());
                return state.empty ? t(() => m.page_edit_mention_none()) : null;
              }}
            </TriggerMenuEmpty>
          </Show>
          <TriggerMenuList
            aria-label={t(() => (trigger() === "/" ? m.page_edit_slash_add() : m.page_edit_mention_add()))}
            class="transition-opacity aria-busy:opacity-60"
          >
            {(state) => (
              <For each={state.items as unknown as Array<MentionChoice | SlashBlockChoice>}>
                {(item) => (
                  <TriggerMenuItem label={item.label} value={item.value}>
                    {"id" in item ? slashIcon(item.id) : <FileText size={16} />}
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate leading-tight">{item.label}</span>
                      <Show when={"detail" in item && item.detail}>
                        {(detail) => <span class="truncate text-xs text-foreground/70">{detail()}</span>}
                      </Show>
                    </span>
                  </TriggerMenuItem>
                )}
              </For>
            )}
          </TriggerMenuList>
        </TriggerMenuContent>
      </TriggerMenu>
    </Show>
  );
}
