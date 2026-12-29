// `/` no modo visual: a lista de blocos. Reaproveita o mesmo adaptador de
// campo da menção (`tiptapMentionAdapter`), só no começo de parágrafo ou
// título fora de lista, tabela e código; o filtro e a aplicação ficam em `editor-blocks.ts`. Sem `TriggerMenuEmpty`:
// sem resultado, a lista fecha e o texto digitado fica. Sem busca na rede.

import type { Editor } from "@tiptap/core";
import { createTriggerMenuController, type TriggerMenuSelectDetails } from "@ui-sdk/solid/trigger-menu";
import { For, Show, createSignal, untrack } from "solid-js";

import { Code, Heading1, Heading2, Heading3, List, ListOrdered, Minus, Quote, Table, Type } from "~/components/icons";
import {
  TriggerMenu,
  TriggerMenuContent,
  TriggerMenuItem,
  TriggerMenuList,
  TriggerMenuStatus,
} from "~/components/ui/trigger-menu";
import { applySlashPick, filterSlashBlocks, isSlashBlockContext, type SlashBlockChoice, type SlashBlockId } from "~/lib/editor-blocks";
import { tiptapMentionAdapter } from "~/lib/editor-mention";
import { t } from "~/lib/i18n";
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

export function EditorSlashMenu(props: {
  editor: () => Editor | undefined;
  /** O visual editável. Travar ou trocar de aba desmonta o menu e fecha a lista. */
  enabled: () => boolean;
}) {
  const controller = createTriggerMenuController();
  const [menuOpen, setMenuOpen] = createSignal(false, { ownedWrite: true });
  const editorAdapter = tiptapMentionAdapter(() => props.editor(), isSlashBlockContext);

  const onSelect = (value: string, details: TriggerMenuSelectDetails<string>) => {
    const editor = untrack(() => props.editor());
    if (!editor) {
      details.preventDefault();
      return;
    }
    details.preventDefault();
    applySlashPick(editor, details.match, value as SlashBlockId);
  };

  return (
    <Show when={props.enabled() && props.editor()}>
      <TriggerMenu
        controller={controller}
        editor={editorAdapter}
        onOpenChange={(next) => setMenuOpen(next)}
        onSelect={onSelect}
        triggers={[{ boundary: "line" as const, char: "/", items: (query: string) => filterSlashBlocks(query), pattern: QUERY }]}
      >
        <Show when={menuOpen()}>
          <TriggerMenuStatus class="sr-only">
            {(state) =>
              state.open && !state.loading && state.count > 0
                ? t(() => m.page_edit_slash_count({ count: state.count }))
                : ""
            }
          </TriggerMenuStatus>
        </Show>
        <TriggerMenuContent
          align="start"
          // Nasce vazia e só depois recebe as opções: com a altura de uma, ela
          // já não cabe num resto de tela e abre para cima.
          class="min-h-10 w-72 max-w-[calc(100vw-2rem)]"
          data-testid="editor-slash"
          side="bottom"
        >
          <TriggerMenuList
            aria-label={t(() => m.page_edit_slash_add())}
            class="transition-opacity aria-busy:opacity-60"
          >
            {(state) => (
              <For each={state.items as unknown as SlashBlockChoice[]}>
                {(item) => (
                  <TriggerMenuItem label={item.label} value={item.value}>
                    {slashIcon(item.id)}
                    <span class="flex min-w-0 flex-1 truncate leading-tight">{item.label}</span>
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
