// `@` no modo visual: a busca de páginas vira um `[[link]]` no texto.
// A busca é a do assistente (`findMentions`); o campo é o TipTap, pelo
// adaptador em `editor-mention.ts`. Só páginas, sem a própria página, e
// só as que o `resolveWikilink` alcança pelo alvo montado.

import type { Editor } from "@tiptap/core";
import { useQueryClient } from "@tanstack/solid-query";
import {
  createTriggerMenuController,
  type TriggerMenuSelectDetails,
} from "@ui-sdk/solid/trigger-menu";
import { For, Show, createSignal, onSettled, untrack } from "solid-js";

import { FileText } from "~/components/icons";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuEmpty,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
} from "~/components/ui/trigger-menu";
import { findMentions, type MentionChoice } from "~/lib/assistant-mentions";
import {
  filterMentionPages,
  insertWikilinkPick,
  tiptapMentionAdapter,
  wikilinkAttrsFor,
  wikilinkRawForMention,
} from "~/lib/editor-mention";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

const QUERY = /[\p{L}\p{N}\p{M}_\-./]/u;

export function EditorMentionMenu(props: {
  /** Onde a lista ancora: o painel do editor visual. */
  anchor: () => HTMLElement | undefined;
  editor: () => Editor | undefined;
  /** O visual editável, com workspace e projeto. */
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
  const editorAdapter = tiptapMentionAdapter(() => props.editor());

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
      const editor = untrack(() => props.editor());
      if (!editor || !editor.view.dom.contains(event.target as Node) || !menuOpen() || !stale || event.isComposing) return;
      if (event.shiftKey || (event.key !== "Enter" && event.key !== "Tab")) return;
      event.preventDefault();
    };
    window.addEventListener("keydown", waitForResults, true);
    return () => {
      window.removeEventListener("keydown", waitForResults, true);
      if (menuOpen()) controller.close();
    };
  });

  const onSelect = (value: string, details: TriggerMenuSelectDetails<string>) => {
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
        onOpenChange={(next) => {
          setMenuOpen(next);
          if (!next) setResult("none");
        }}
        onQueryChange={() => {
          stale = true;
        }}
        onSelect={onSelect}
        triggers={[{ boundary: "word" as const, char: "@", items: load, pattern: QUERY }]}
      >
        <Show when={menuOpen()}>
          <TriggerMenuStatus class="sr-only">
            {(state) =>
              state.open && !state.loading && state.count > 0
                ? t(() => m.assistant_mention_count({ count: state.count }))
                : ""
            }
          </TriggerMenuStatus>
        </Show>
        <TriggerMenuContent
          align="start"
          anchor={props.anchor()}
          data-testid="editor-mentions"
          side="bottom"
        >
          <TriggerMenuEmpty class="px-2 py-1.5 text-sm text-foreground/70 empty:hidden">
            {(state) => {
              if (state.loading) return result() === "some" ? null : t(() => m.assistant_mention_searching());
              if (result() === "failed") return t(() => m.assistant_mention_failed());
              return state.empty ? t(() => m.page_edit_mention_none()) : null;
            }}
          </TriggerMenuEmpty>
          <TriggerMenuList
            aria-label={t(() => m.page_edit_mention_add())}
            class="transition-opacity aria-busy:opacity-60"
          >
            {(state) => (
              <For each={state.items as unknown as MentionChoice[]}>
                {(item) => (
                  <TriggerMenuItem label={item.label} value={item.value}>
                    <FileText size={16} />
                    <span class="flex min-w-0 flex-1 flex-col">
                      <span class="truncate leading-tight">{item.label}</span>
                      <span class="truncate text-xs text-foreground/70">{item.detail}</span>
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
