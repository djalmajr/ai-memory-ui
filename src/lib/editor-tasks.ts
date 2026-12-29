// Tarefas no modo visual: `TaskList`/`TaskItem` do starter-kit (sem
// dependência nova), com três ajustes:
//
// - o tokenizador lê tarefa vazia (`- [ ]` sem espaço nem texto), que o
//   padrão do pacote só lê com um espaço depois do marcador;
// - digitar `[ ] ` / `[x] ` / `[X] ` vira tarefa também dentro de um item
//   de lista comum (o `- ` já virou lista): só esse item vira tarefa, os
//   vizinhos ficam; e `[X]` maiúsculo vira tarefa em parágrafo solto;
// - a caixa tem nome acessível no idioma da tela.
//
// Enter cria outra tarefa, Enter na vazia sai da lista, Tab e Shift+Tab
// aninham e desaninham, e clicar na caixa desfaz num passo: tudo do
// `TaskItem` com `nested: true`, conferido nos testes.

import { Extension, InputRule, parseIndentedBlocks, type Editor } from "@tiptap/core";
import type { MarkdownLexerConfiguration } from "@tiptap/core";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { closeHistory } from "@tiptap/pm/history";
import { Plugin, TextSelection, type EditorState } from "@tiptap/pm/state";

import * as m from "~/paraglide/messages";

// O padrão do pacote exige `\s+` depois do `]`; este admite a linha que só
// traz o marcador. `parseIndentedBlocks` faz o resto (aninhamento, segundo
// parágrafo do item), igual ao tokenizador original.
const ITEM_PATTERN = /^(\s*)([-+*])\s+\[([ xX])\](?:[ \t]+(.*))?$/;

// Conteúdo aninhado do item: outra lista de tarefas, ou bloco solto
// (segundo parágrafo do item). Devolve sempre uma lista de tokens, como o
// `parseIndentedBlocks` espera em `customNestedParser`.
function parseTaskListContent(content: string, lexer: MarkdownLexerConfiguration): unknown[] {
  const result = parseIndentedBlocks(
    content,
    {
      itemPattern: ITEM_PATTERN,
      extractItemData: (match) => ({
        indentLevel: match[1].length,
        mainContent: match[4] ?? "",
        checked: match[3].toLowerCase() === "x",
      }),
      createToken: (data, nestedTokens) => ({
        type: "taskItem",
        raw: "",
        mainContent: data.mainContent,
        indentLevel: data.indentLevel,
        checked: data.checked,
        text: data.mainContent,
        tokens: lexer.inlineTokens(data.mainContent),
        nestedTokens,
      }),
      customNestedParser: (nested) => parseTaskListContent(nested, lexer),
    },
    lexer,
  );
  if (!result) return lexer.blockTokens(content);
  const token = { type: "taskList", raw: result.raw, items: result.items };
  const remainder = content.slice(result.raw.length);
  return remainder.trim() ? [token, ...lexer.blockTokens(remainder)] : [token];
}

const TaskListWithEmpty = TaskList.extend({
  markdownTokenizer: {
    name: "taskList",
    level: "block",
    start(src) {
      return src.match(/^\s*[-+*]\s+\[[ xX]\]/)?.index ?? -1;
    },
    tokenize(src, _tokens, lexer) {
      const result = parseIndentedBlocks(
        src,
        {
          itemPattern: ITEM_PATTERN,
          extractItemData: (match) => ({
            indentLevel: match[1].length,
            mainContent: match[4] ?? "",
            checked: match[3].toLowerCase() === "x",
          }),
          createToken: (data, nestedTokens) => ({
            type: "taskItem",
            raw: "",
            mainContent: data.mainContent,
            indentLevel: data.indentLevel,
            checked: data.checked,
            text: data.mainContent,
            tokens: lexer.inlineTokens(data.mainContent),
            nestedTokens,
          }),
          customNestedParser: (content) => parseTaskListContent(content, lexer),
        },
        lexer,
      );
      if (!result) return undefined;
      return { type: "taskList", raw: result.raw, items: result.items };
    },
  },
});

/** Vira o item de lista comum onde o cursor está em tarefa: só ele muda. */
function convertListItemToTask(state: EditorState, range: { from: number; to: number }, checked: boolean): boolean {
  const $from = state.doc.resolve(range.to);
  if ($from.parent.type.name !== "paragraph" || $from.depth < 3) return false;
  if ($from.node($from.depth - 2).type.name !== "bulletList") return false;
  for (let depth = 1; depth < $from.depth; depth += 1) {
    const name = $from.node(depth).type.name;
    if (name === "tableCell" || name === "tableHeader") return false;
  }
  // Só pelo começo do item. Num parágrafo seguinte, a tarefa nasce dentro dele.
  if ($from.index($from.depth - 1) !== 0) return false;
  const item = $from.node($from.depth - 1);
  const { bulletList, paragraph, taskItem, taskList } = state.schema.nodes;
  if (!bulletList || !paragraph || !taskItem || !taskList) return false;
  const listPos = $from.before($from.depth - 2);
  const list = $from.node($from.depth - 2);
  const itemPos = $from.before($from.depth - 1);
  const previous: ProseNode[] = [];
  const next: ProseNode[] = [];
  let offset = listPos + 1;
  for (let index = 0; index < list.childCount; index += 1) {
    const child = list.child(index);
    if (offset < itemPos) previous.push(child);
    else if (offset > itemPos) next.push(child);
    offset += child.nodeSize;
  }
  const parentEnd = $from.after($from.depth);
  const remaining = state.doc.slice(range.to, parentEnd - 1).content;
  const rest: ProseNode[] = [];
  for (let index = 1; index < item.childCount; index += 1) rest.push(item.child(index));
  const replacement: ProseNode[] = [];
  if (previous.length > 0) replacement.push(bulletList.create(list.attrs, previous));
  const task = taskItem.create({ checked }, [paragraph.create(null, remaining), ...rest]);
  const tasks = taskList.create(null, [task]);
  replacement.push(tasks);
  if (next.length > 0) replacement.push(bulletList.create(list.attrs, next));
  const tr = state.tr.replaceWith(listPos, listPos + list.nodeSize, replacement);
  const cursor = listPos + (previous.length > 0 ? replacement[0].nodeSize : 0) + 3;
  tr.setSelection(TextSelection.create(tr.doc, cursor));
  return true;
}

/** Em parágrafo solto, envolve o texto na tarefa (cobre o `[X]` maiúsculo). */
function wrapParagraphAsTask(state: EditorState, range: { from: number; to: number }, checked: boolean): boolean {
  const $from = state.doc.resolve(range.to);
  if ($from.parent.type.name !== "paragraph") return false;
  for (let depth = 1; depth < $from.depth; depth += 1) {
    const name = $from.node(depth).type.name;
    if (/^(?:listItem|tableCell|tableHeader|taskItem)$/.test(name)) return false;
  }
  const { paragraph, taskItem, taskList } = state.schema.nodes;
  if (!paragraph || !taskItem || !taskList) return false;
  const parentPos = $from.before($from.depth);
  const parentEnd = $from.after($from.depth);
  const remaining = state.doc.slice(range.to, parentEnd - 1).content;
  const tasks = taskList.create(null, [taskItem.create({ checked }, [paragraph.create(null, remaining)])]);
  const tr = state.tr.replaceWith(parentPos, parentEnd, tasks);
  tr.setSelection(TextSelection.create(tr.doc, parentPos + 3));
  return true;
}

const taskTypingExtension = Extension.create({
  name: "taskTyping",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view(view) {
          // Cada marcação é um passo do desfazer, mesmo logo depois de outra.
          // Na captura, para fechar o passo antes de a caixa gravar.
          const onChange = (event: Event) => {
            if (view.editable && (event.target as Element).matches("li[data-checked] > label > input")) view.dispatch(closeHistory(view.state.tr));
          };
          view.dom.addEventListener("change", onChange, true);
          return { destroy: () => view.dom.removeEventListener("change", onChange, true) };
        },
      }),
    ];
  },
  addInputRules() {
    return [
      new InputRule({
        find: /^\[([ xX])\] $/,
        handler({ state, range, match }) {
          const checked = match[1] === "x" || match[1] === "X";
          if (convertListItemToTask(state, range, checked)) return;
          if (wrapParagraphAsTask(state, range, checked)) return;
          return null;
        },
      }),
    ];
  },
});

/** Botão de tarefas: dentro de célula de tabela não há lista — as outras
 * listas já não viram lista ali, e o toggle de tarefas estragaria a tabela. */
export function toggleTaskListAtCursor(editor: Editor): boolean {
  const { $from } = editor.state.selection;
  for (let depth = 1; depth < $from.depth; depth += 1) {
    const name = $from.node(depth).type.name;
    if (name === "tableCell" || name === "tableHeader") return false;
  }
  return editor.chain().focus().toggleTaskList().run();
}

export const taskExtensions = [
  TaskListWithEmpty,
  TaskItem.configure({
    nested: true,
    a11y: {
      checkboxLabel: (node) => {
        // O primeiro bloco com texto: o parágrafo da tarefa ou, vazio ele, o aninhado.
        const text = node.children.find((child) => child.textContent)?.textContent;
        return text ? m.page_edit_task_checkbox({ text }) : m.page_edit_task_empty();
      },
    },
  }),
  taskTypingExtension,
];
