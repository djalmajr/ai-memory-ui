// Mover blocos no modo visual: arrastar pela alça, menu da alça e teclado.
// As regras são puras sobre o documento do ProseMirror (sem DOM): a alça
// (`editor-block-handle.tsx`) só mede e escuta. Nada de dependência nova —
// o arrasto nasce de `view.dragging` com uma `NodeSelection`, e o drop é
// preso à borda de um bloco direto do documento.
//
// O movimento troca só o trecho mudado: tira o bloco e insere onde ele vai,
// juntando listas quando o movimento cria vizinhança do mesmo tipo. A
// seleção segue o texto, por posição.

import type { Editor } from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseNode } from "@tiptap/pm/model";
import {
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
  type SelectionBookmark,
  type Transaction,
} from "@tiptap/pm/state";
import type { Mappable } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { closeHistory } from "@tiptap/pm/history";

import * as m from "~/paraglide/messages";

export type MoveDirection = "up" | "down";

/** Um bloco direto do documento, sem o parágrafo vazio do fim. */
export interface TopLevelBlock {
  /** Índice entre os blocos que contam (o vazio do fim não conta). */
  index: number;
  /** Posição do começo do bloco no documento. */
  pos: number;
  node: ProseNode;
}

export interface MoveResult {
  kind: "top" | "item";
  /** Posição (1-based) de onde o bloco saiu. */
  fromPosition: number;
  /** Posição (1-based) onde o bloco chegou. */
  toPosition: number;
  total: number;
}

type DocLike = { childCount: number; child: (index: number) => ProseNode };

/** Blocos diretos do documento, sem o parágrafo vazio do fim. */
export function topLevelBlocks(doc: DocLike): TopLevelBlock[] {
  const blocks: TopLevelBlock[] = [];
  let pos = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const node = doc.child(index);
    const trailing =
      index === doc.childCount - 1 && node.type.name === "paragraph" && node.childCount === 0;
    if (!trailing) blocks.push({ index, node, pos });
    pos += node.nodeSize;
  }
  return blocks;
}

/** Índice (entre os blocos que contam) do bloco que contém `pos`. */
export function blockIndexAtPos(doc: DocLike, pos: number): number {
  const blocks = topLevelBlocks(doc);
  let at = 0;
  for (const block of blocks) {
    if (pos < block.pos + block.node.nodeSize) return block.index;
    at = block.index;
  }
  return at;
}

/** Posição do parágrafo vazio do fim, quando ele existe. */
export function trailingEmptyParagraphPos(doc: DocLike): number | null {
  if (doc.childCount === 0) return null;
  const last = doc.child(doc.childCount - 1);
  if (last.type.name !== "paragraph" || last.childCount !== 0) return null;
  let pos = 0;
  for (let i = 0; i < doc.childCount - 1; i += 1) pos += doc.child(i).nodeSize;
  return pos;
}

export function isInTrailingEmptyParagraph(doc: DocLike, pos: number): boolean {
  const trailing = trailingEmptyParagraphPos(doc);
  return trailing !== null && pos >= trailing;
}

/** Onde um `y` cai, pelas alturas dos blocos na tela: acima do meio de um
 * bloco cai antes dele, abaixo cai depois; no espaço entre dois, entre eles;
 * acima do primeiro e abaixo do último, nas pontas. Devolve a quantidade
 * de blocos antes da inserção. */
export function dropTargetFromRects(
  blocks: Array<{ height: number; top: number }>,
  y: number,
): number {
  for (let i = 0; i < blocks.length; i += 1) {
    if (y < blocks[i]!.top + blocks[i]!.height / 2) return i;
  }
  return blocks.length;
}

const LIST_TYPES = new Set(["bulletList", "orderedList", "taskList"]);

// --- Movimento ---

/** Tira `[start, end)` e insere em `target`, uma posição fora do trecho.
 * Tudo por posição: o mesmo objeto de nó pode aparecer duas vezes. */
function relocate(state: EditorState, start: number, end: number, target: number) {
  const tr = state.tr;
  const { content } = state.doc.slice(start, end);
  tr.delete(start, end);
  const at = tr.mapping.map(target);
  tr.insert(at, content);
  return { at, tr };
}

/** Junta as listas em `joins`, leva a seleção junto (o que estava no trecho
 * segue nele) e grava num passo só do desfazer. */
function commitMove(
  editor: Editor,
  { at, tr }: { at: number; tr: Transaction },
  start: number,
  end: number,
  joins: number[] = [],
): number {
  const steps = tr.steps.length;
  for (const pos of [...joins].sort((a, b) => b - a)) tr.join(pos);
  const moved = tr.mapping.slice(0, steps);
  const joined = tr.mapping.slice(steps);
  const map = (pos: number, assoc = 1) =>
    joined.map(pos >= start && pos < end ? at + pos - start : moved.map(pos, assoc), assoc);
  const mapping = { map, mapResult: (pos: number, assoc?: number) => ({ deleted: false, pos: map(pos, assoc) }) };
  // Arrastando pela alça a seleção é a do nó: vale a de texto de antes.
  const bookmark = handleDrags.get(editor.view)?.selection ?? editor.state.selection.getBookmark();
  tr.setSelection(bookmark.map(mapping as unknown as Mappable).resolve(tr.doc));
  editor.view.dispatch(closeHistory(tr.scrollIntoView()));
  return joined.map(at);
}

/** Leva `count` blocos, a partir de `from`, para a borda `target` (quantos
 * blocos ficam antes, na ordem de agora). Listas do mesmo tipo que passam a
 * ser vizinhas viram uma: no Markdown elas já seriam uma só. */
function moveBlocks(editor: Editor, from: number, count: number, target: number): MoveResult | null {
  const blocks = topLevelBlocks(editor.state.doc);
  const to = from + count;
  if (from < 0 || count < 1 || to > blocks.length || target < 0 || target > blocks.length) return null;
  if (target >= from && target <= to) return null;
  const endOf = (index: number) => blocks[index]!.pos + blocks[index]!.node.nodeSize;
  const start = blocks[from]!.pos;
  const end = endOf(to - 1);
  const move = relocate(editor.state, start, end, target === 0 ? 0 : endOf(target - 1));
  // As três bordas novas: antes e depois do trecho, e a que ele deixou.
  const borders: Array<[left: number, right: number, pos: number]> = [
    [target - 1, from, move.at],
    [to - 1, target, move.at + end - start],
    [from - 1, to, target < from ? end : start],
  ];
  const joins = borders.flatMap(([left, right, pos]) => {
    const a = blocks[left]?.node.type.name;
    // Quem já era vizinho, em qualquer ordem, continua como estava.
    return a && LIST_TYPES.has(a) && a === blocks[right]?.node.type.name && Math.abs(left - right) !== 1 ? [pos] : [];
  });
  const at = commitMove(editor, move, start, end, joins);
  const { doc } = editor.state;
  const result: MoveResult = {
    fromPosition: from + 1,
    kind: "top",
    toPosition: blockIndexAtPos(doc, at) + 1,
    total: topLevelBlocks(doc).length,
  };
  announce(editor, result);
  return result;
}

export function moveTopLevelBlockByIndex(editor: Editor, index: number, direction: MoveDirection): MoveResult | null {
  if (!editor.isEditable) return null;
  return moveBlocks(editor, index, 1, direction === "up" ? index - 1 : index + 2);
}

export function moveTopLevelToBoundary(editor: Editor, fromIndex: number, target: number): MoveResult | null {
  if (!editor.isEditable) return null;
  return moveBlocks(editor, fromIndex, 1, target);
}

export function deleteTopLevelBlock(editor: Editor, index: number): boolean {
  if (!editor.isEditable) return false;
  const blocks = topLevelBlocks(editor.state.doc);
  const block = blocks.find((one) => one.index === index);
  if (!block) return false;
  const { schema } = editor.state;
  const tr = editor.state.tr;
  if (blocks.length === 1) {
    tr.replaceWith(block.pos, block.pos + block.node.nodeSize, schema.nodes.paragraph!.create());
  } else {
    tr.delete(block.pos, block.pos + block.node.nodeSize);
  }
  const at = Math.min(block.pos, Math.max(0, tr.doc.content.size - 1));
  tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1), 1)).scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
  return true;
}

// --- Itens de lista ---

function moveListItem(
  editor: Editor,
  list: ProseNode,
  listPos: number,
  index: number,
  direction: MoveDirection,
): MoveResult | null {
  const neighbor = direction === "up" ? index - 1 : index + 1;
  if (neighbor < 0 || neighbor >= list.childCount) return null;
  let start = listPos + 1;
  for (let i = 0; i < index; i += 1) start += list.child(i).nodeSize;
  const end = start + list.child(index).nodeSize;
  const size = list.child(neighbor).nodeSize;
  commitMove(editor, relocate(editor.state, start, end, direction === "up" ? start - size : end + size), start, end);
  const result: MoveResult = { fromPosition: index + 1, kind: "item", toPosition: neighbor + 1, total: list.childCount };
  announce(editor, result);
  return result;
}

function deepestListItem(
  state: EditorState,
): { index: number; list: ProseNode; listPos: number } | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth >= 2; depth -= 1) {
    const node = $from.node(depth);
    if (node.type.name !== "listItem" && node.type.name !== "taskItem") continue;
    return { index: $from.index(depth - 1), list: $from.node(depth - 1), listPos: $from.before(depth - 1) };
  }
  return null;
}

export function moveBlock(editor: Editor, direction: MoveDirection): MoveResult | null {
  if (!editor.isEditable) return null;
  const { doc, selection } = editor.state;
  // Cursor no parágrafo vazio do fim: não há bloco acima para apontar.
  if (selection.empty && isInTrailingEmptyParagraph(doc, selection.from)) return null;
  const item = deepestListItem(editor.state);
  if (item) {
    const moved = moveListItem(editor, item.list, item.listPos, item.index, direction);
    if (moved) return moved;
    // Sem vizinho: cai no bloco direto (a lista inteira).
  }
  const blocks = topLevelBlocks(doc);
  if (blocks.length === 0) return null;
  const fromIndex = blockIndexAtPos(doc, selection.from);
  const toIndex = blockIndexAtPos(doc, selection.to);
  const from = Math.min(fromIndex, toIndex);
  const last = Math.max(fromIndex, toIndex);
  return moveBlocks(editor, from, last - from + 1, direction === "up" ? from - 1 : last + 2);
}

function announce(editor: Editor, result: MoveResult): void {
  const wrap = editor.view.dom.parentElement?.parentElement;
  const live = wrap?.querySelector<HTMLElement>('[data-testid="editor-block-announcer"]');
  if (live) live.textContent = m.page_edit_block_moved({ position: result.toPosition, total: result.total });
}

// --- Arrasto pela alça ---

interface DragSession {
  editor: Editor;
  index: number;
  doc: ProseNode;
  selection: SelectionBookmark;
}

const handleDrags = new WeakMap<EditorView, DragSession>();

/** Começa o arrasto de um bloco pela alça: guarda a seleção anterior,
 * seleciona o nó e liga `view.dragging`. */
export function beginHandleDrag(editor: Editor, index: number): boolean {
  if (!editor.isEditable) return false;
  const blocks = topLevelBlocks(editor.state.doc);
  const block = blocks.find((one) => one.index === index);
  if (!block) return false;
  const before = editor.state.selection.getBookmark();
  const selection = NodeSelection.create(editor.state.doc, block.pos);
  editor.view.dispatch(editor.state.tr.setSelection(selection));
  handleDrags.set(editor.view, { doc: editor.state.doc, editor, index: block.index, selection: before });
  editor.view.dragging = {
    move: true,
    node: selection,
    slice: new Slice(Fragment.from(block.node), 0, 0),
  } as never;
  const wrap = editor.view.dom.parentElement?.parentElement;
  wrap?.classList.add("handle-dragging");
  return true;
}

/** Fecha o arrasto: limpa `dragging`, o `mouseDown` que ficou, o
 * `draggable` do nó selecionado e devolve a seleção de texto de antes. */
export function clearHandleDrag(editor: Editor): void {
  const session = handleDrags.get(editor.view);
  handleDrags.delete(editor.view);
  const wrap = editor.view.dom.parentElement?.parentElement;
  wrap?.classList.remove("handle-dragging");
  if (editor.view.dragging) editor.view.dragging = null;
  const input = (editor.view as unknown as { input?: { mouseDown?: { done?: () => void } | null } }).input;
  if (input?.mouseDown) {
    try {
      input.mouseDown.done?.();
    } catch {
      // Já encerrado: o importante é não deixar o objeto vivo.
    }
    input.mouseDown = null;
  }
  editor.view.dom.querySelector('[draggable="true"]')?.removeAttribute("draggable");
  // Depois de um movimento a seleção já voltou com ele.
  if (session && editor.state.doc === session.doc) {
    editor.view.dispatch(editor.state.tr.setSelection(session.selection.resolve(session.doc)));
  }
}

/** Solta o bloco arrastado na borda mais perto de `clientY`. Vale para o
 * texto e para a margem dele; sem arrasto da alça, devolve `false`. */
export function dropHandleAt(view: EditorView, clientY: number): boolean {
  const session = handleDrags.get(view);
  if (!session) return false;
  const rects: Array<{ height: number; top: number }> = [];
  for (const block of topLevelBlocks(view.state.doc)) {
    const node = view.nodeDOM(block.pos);
    if (!(node instanceof Element)) break;
    const rect = node.getBoundingClientRect();
    rects.push({ height: rect.height, top: rect.top });
  }
  // A sessão ainda está viva: o movimento devolve a seleção de antes por ela.
  if (rects.length === topLevelBlocks(view.state.doc).length) {
    moveTopLevelToBoundary(session.editor, session.index, dropTargetFromRects(rects, clientY));
  }
  clearHandleDrag(session.editor);
  view.focus();
  return true;
}

/** Extensão: drop da alça preso à borda do bloco (pela altura na tela) e o
 * teclado Mod-Shift-setas, sempre consumido no visual editável. */
export function blockMoveExtension() {
  return Extension.create({
    name: "blockMove",
    addKeyboardShortcuts() {
      return {
        "Mod-Shift-ArrowUp": () => {
          if (this.editor.view.composing || !this.editor.isEditable) return false;
          moveBlock(this.editor, "up");
          return true;
        },
        "Mod-Shift-ArrowDown": () => {
          if (this.editor.view.composing || !this.editor.isEditable) return false;
          moveBlock(this.editor, "down");
          return true;
        },
      };
    },
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            handleDrop(view, event) {
              if (!dropHandleAt(view, (event as DragEvent).clientY)) return false;
              event.preventDefault();
              return true;
            },
          },
        }),
      ];
    },
  });
}
