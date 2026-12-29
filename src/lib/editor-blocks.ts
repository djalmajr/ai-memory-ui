// Blocos do menu `/` no modo visual: o catálogo em ordem, o filtro sem rede
// e a aplicação do bloco escolhido num passo só do desfazer. A tabela é a
// `insertDefaultTable` de `editor-table.ts` (3 por 3, cursor na primeira
// célula); aqui ela é montada no mesmo passo que apaga `/consulta`, para
// um Cmd+Z devolver o que foi digitado.

import type { Editor } from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import type { Node as ProseNode } from "@tiptap/pm/model";
import type { TextRange } from "@ui-sdk/solid/trigger-menu";

import { defaultTable } from "~/lib/editor-table";
import * as m from "~/paraglide/messages";

export type SlashBlockId =
  | "bulletList"
  | "codeBlock"
  | "blockquote"
  | "h1"
  | "h2"
  | "h3"
  | "horizontalRule"
  | "orderedList"
  | "table"
  | "taskList"
  | "text";

export interface SlashBlockChoice {
  aliases: string[];
  id: SlashBlockId;
  label: string;
  value: SlashBlockId;
}

/** As opções na ordem do menu; os rótulos vêm do idioma atual. */
export function slashBlocks(): SlashBlockChoice[] {
  return [
    { aliases: [], id: "text", label: m.page_edit_slash_text(), value: "text" },
    { aliases: ["h1"], id: "h1", label: m.page_edit_slash_h1(), value: "h1" },
    { aliases: ["h2"], id: "h2", label: m.page_edit_slash_h2(), value: "h2" },
    { aliases: ["h3"], id: "h3", label: m.page_edit_slash_h3(), value: "h3" },
    { aliases: [], id: "bulletList", label: m.page_edit_slash_list(), value: "bulletList" },
    { aliases: [], id: "orderedList", label: m.page_edit_slash_ordered_list(), value: "orderedList" },
    { aliases: ["todo", "tarefa", "checkbox"], id: "taskList", label: m.page_edit_task_list(), value: "taskList" },
    { aliases: [], id: "blockquote", label: m.page_edit_slash_quote(), value: "blockquote" },
    { aliases: [], id: "codeBlock", label: m.page_edit_code(), value: "codeBlock" },
    { aliases: [], id: "table", label: m.page_edit_table(), value: "table" },
    { aliases: [], id: "horizontalRule", label: m.page_edit_slash_divider(), value: "horizontalRule" },
  ];
}

/** Sem maiúsculas nem acentos: "Título" e "titulo" são o mesmo. */
export function normalizeSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** As opções cujo nome ou apelido contém a consulta, na ordem do catálogo. */
export function filterSlashBlocks(query: string, blocks: SlashBlockChoice[] = slashBlocks()): SlashBlockChoice[] {
  const wanted = normalizeSearch(query.trim());
  if (wanted === "") return [...blocks];
  return blocks.filter(
    (block) =>
      normalizeSearch(block.label).includes(wanted) ||
      block.aliases.some((alias) => normalizeSearch(alias).includes(wanted)),
  );
}

/** O bloco do cursor aceita o `/`: parágrafo ou título direto no documento ou
 * dentro de citação. Em lista, tabela e código ele é texto. */
export function isSlashBlockContext({ selection }: EditorState): boolean {
  const { $from } = selection;
  if ($from.parent.type.name !== "paragraph" && $from.parent.type.name !== "heading") return false;
  for (let depth = 1; depth < $from.depth; depth += 1) {
    if ($from.node(depth).type.name !== "blockquote") return false;
  }
  return true;
}

/**
 * Apaga `/consulta` e aplica o bloco escolhido numa única transação, com o
 * texto que já estava depois do cursor mantido no bloco novo. Na tabela o
 * cursor vai à primeira célula; na linha divisória, ao parágrafo depois
 * dela; nos outros blocos, ao começo do texto que ficou.
 */
export function applySlashPick(editor: Editor, { end, start }: TextRange, id: SlashBlockId): boolean {
  const { doc, schema } = editor.state;
  const $from = doc.resolve(end);
  const parent = $from.parent;
  if (parent.type.name !== "paragraph" && parent.type.name !== "heading") return false;
  const parentPos = $from.before($from.depth);
  const parentEnd = parentPos + parent.nodeSize;
  const remaining = doc.slice(end, parentEnd - 1).content;
  const hasRemaining = remaining.size > 0;
  const tr = editor.state.tr;

  // Já é o bloco pedido: só sai o `/consulta`.
  if (
    (id === "text" && parent.type.name === "paragraph") ||
    ((id === "h1" || id === "h2" || id === "h3") &&
      parent.type.name === "heading" &&
      parent.attrs.level === Number(id.slice(1))) ||
    (id === "blockquote" && $from.depth > 1 && $from.node(1).type.name === "blockquote")
  ) {
    tr.delete(start, end).setSelection(TextSelection.create(tr.doc, start));
    editor.view.dispatch(closeHistory(tr));
    return true;
  }

  if (id === "table") {
    const table = defaultTable(schema);
    if (!hasRemaining) {
      tr.replaceWith(parentPos, parentEnd, table).setSelection(
        TextSelection.near(tr.doc.resolve(parentPos + 1), 1),
      );
    } else {
      // Mantém o bloco com o texto que ficou e insere a tabela depois dele.
      tr.delete(start, end);
      const shiftedEnd = parentEnd - (end - start);
      tr.insert(shiftedEnd, table).setSelection(TextSelection.near(tr.doc.resolve(shiftedEnd + 1), 1));
    }
    editor.view.dispatch(closeHistory(tr));
    return true;
  }

  const { blockquote, bulletList, codeBlock, heading, horizontalRule, listItem, orderedList, paragraph, taskItem, taskList } =
    schema.nodes;
  const textNode = hasRemaining ? remaining : null;
  let replacement: ProseNode[];
  if (id === "text") {
    replacement = [paragraph!.create(null, textNode)];
  } else if (id === "h1" || id === "h2" || id === "h3") {
    replacement = [heading!.create({ level: Number(id.slice(1)) }, textNode)];
  } else if (id === "bulletList" || id === "orderedList") {
    const list = id === "bulletList" ? bulletList : orderedList;
    replacement = [list!.create(id === "orderedList" ? { start: 1 } : null, [
      listItem!.create(null, [paragraph!.create(null, textNode)]),
    ])];
  } else if (id === "taskList") {
    replacement = [taskList!.create(null, [
      taskItem!.create({ checked: false }, [paragraph!.create(null, textNode)]),
    ])];
  } else if (id === "blockquote") {
    replacement = [blockquote!.create(null, [paragraph!.create(null, textNode)])];
  } else if (id === "codeBlock") {
    // Código só tem texto: um link volta a ser `[[…]]`, e a quebra vira linha.
    const plain = doc.textBetween(end, parentEnd - 1, null, (leaf) =>
      leaf.type.name === "wikilink" ? `[[${leaf.attrs.raw}]]` : leaf.type.name === "hardBreak" ? "\n" : "",
    );
    replacement = [codeBlock!.create(null, plain ? [schema.text(plain)] : null)];
  } else {
    // Linha divisória: o texto que ficou vai ao parágrafo depois dela.
    replacement = [horizontalRule!.create(), paragraph!.create(null, textNode)];
  }
  tr.replaceWith(parentPos, parentEnd, replacement).setSelection(
    TextSelection.near(tr.doc.resolve(parentPos + 1), 1),
  );
  editor.view.dispatch(closeHistory(tr));
  return true;
}

/**
 * A dica "Digite / para inserir blocos" num parágrafo vazio com o cursor
 * nele: decoração de nó, só CSS. Não entra no texto gravado nem no
 * documento, e some no visual travado, fora do topo do documento e em
 * lista, tabela ou citação (o parágrafo ali não é filho direto do doc).
 */
export function slashHintExtension() {
  let editable = true;
  return Extension.create({
    name: "slashHint",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          view(editorView) {
            editable = editorView.editable;
            return {
              update(view) {
                editable = view.editable;
              },
            };
          },
          props: {
            decorations(state) {
              if (!editable) return null;
              const { $from, empty } = state.selection;
              if (!empty || $from.depth !== 1 || $from.parent.type.name !== "paragraph") return null;
              if ($from.parent.childCount !== 0) return null;
              const pos = $from.before(1);
              return DecorationSet.create(state.doc, [
                Decoration.node(pos, pos + $from.parent.nodeSize, {
                  "data-slash-hint": m.page_edit_slash_hint(),
                }),
              ]);
            },
          },
        }),
      ];
    },
  });
}
