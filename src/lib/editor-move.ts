// Mover blocos no modo visual: arrastar pela alça, menu da alça e teclado.
// As regras são puras sobre o documento do ProseMirror (sem DOM): a alça
// (`editor-block-handle.tsx`) só mede e escuta. Nada de dependência nova —
// o arrasto nasce de `view.dragging` com uma `NodeSelection`, e o drop é
// preso à borda de um bloco direto do documento.
//
// O movimento troca só o trecho mudado: tira o bloco e insere onde ele vai,
// juntando listas quando o movimento cria vizinhança do mesmo tipo. A
// seleção é capturada antes e restaurada depois, pelo deslocamento dentro
// do bloco (nunca por mapa de nó: o mesmo objeto pode aparecer duas vezes).

import type { Editor } from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { Fragment, Slice, type Node as ProseNode } from "@tiptap/pm/model";
import {
  AllSelection,
  NodeSelection,
  Plugin,
  TextSelection,
  type EditorState,
  type Selection,
} from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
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

function docSize(doc: DocLike): number {
  let size = 0;
  for (let i = 0; i < doc.childCount; i += 1) size += doc.child(i).nodeSize;
  return size;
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

function sameOrder(a: ProseNode[], b: ProseNode[]): boolean {
  return a.length === b.length && a.every((node, index) => node === b[index]);
}

function childrenPositions(
  parent: ProseNode,
  parentPos: number,
): Array<{ node: ProseNode; pos: number }> {
  const out: Array<{ node: ProseNode; pos: number }> = [];
  let pos = parentPos + 1;
  for (let i = 0; i < parent.childCount; i += 1) {
    const node = parent.child(i);
    out.push({ node, pos });
    pos += node.nodeSize;
  }
  return out;
}

/** Ache o mesmo objeto de nó em qualquer profundidade, pela identidade. */
function findChildByIdentity(doc: DocLike & { descendants?: (f: (node: ProseNode, pos: number) => boolean | void) => void }, node: ProseNode): { pos: number; index: number } | null {
  let found: { pos: number; index: number } | null = null;
  if (typeof doc.descendants === "function") {
    doc.descendants((child, pos) => {
      if (child === node) {
        found = { index: 0, pos };
        return false;
      }
      return true;
    });
    return found;
  }
  let pos = 0;
  for (let i = 0; i < doc.childCount; i += 1) {
    const child = doc.child(i);
    if (child === node) return { index: i, pos };
    pos += child.nodeSize;
  }
  return null;
}

/** A vizinhança de listas do mesmo tipo que a ordem nova cria: um par que
 * não era vizinho na ordem antiga. A que já existia não entra aqui. */
function createdAdjacency(
  oldOrder: ProseNode[],
  newOrder: ProseNode[],
): { a: ProseNode; b: ProseNode; at: number } | null {
  for (let i = 1; i < newOrder.length; i += 1) {
    const a = newOrder[i - 1]!;
    const b = newOrder[i]!;
    if (!LIST_TYPES.has(a.type.name) || a.type.name !== b.type.name) continue;
    // A mesma dupla consecutiva na ordem antiga, em qualquer sentido,
    // não é vizinhança nova.
    const wasAdjacent = oldOrder.some(
      (node, j) => (node === a && oldOrder[j + 1] === b) || (node === b && oldOrder[j + 1] === a),
    );
    if (!wasAdjacent) return { a, b, at: i - 1 };
  }
  return null;
}

function mergedList(first: ProseNode, second: ProseNode): ProseNode {
  const items: ProseNode[] = [];
  for (const list of [first, second]) {
    for (let i = 0; i < list.childCount; i += 1) items.push(list.child(i));
  }
  return first.type.create(first.attrs, Fragment.fromArray(items));
}

// --- Seleção: captura antes, restaura depois ---

interface CapturedSelection {
  anchor: number;
  head: number;
  kind: "all" | "cell" | "node" | "other" | "text";
}

function captureSelection(selection: Selection): CapturedSelection {
  if (selection instanceof AllSelection) return { anchor: selection.from, head: selection.to, kind: "all" };
  if (selection instanceof CellSelection) {
    return { anchor: selection.$anchorCell.pos, head: selection.$headCell.pos, kind: "cell" };
  }
  if (selection instanceof NodeSelection) {
    return { anchor: selection.from, head: selection.to, kind: "node" };
  }
  if (selection instanceof TextSelection) {
    return { anchor: selection.anchor, head: selection.head, kind: "text" };
  }
  return { anchor: selection.from, head: selection.to, kind: "other" };
}

interface CutInfo {
  node: ProseNode;
  oldPos: number;
}

/** Posição de `pos` depois das mudanças: dentro de um bloco tirado, pelo
 * deslocamento dentro dele (na lista fundida, dentro do item); fora, pelo
 * `tr.mapping` de todos os passos. */
function restoreEndpoint(
  doc: DocLike,
  tr: { mapping: { map: (pos: number, assoc?: number) => number } },
  captured: number,
  cuts: CutInfo[],
  merged: { finalNode: ProseNode; sources: ProseNode[] } | null,
): number {
  const cut = cuts.find((one) => captured >= one.oldPos && captured < one.oldPos + one.node.nodeSize);
  if (!cut) return tr.mapping.map(captured);
  const offset = captured - cut.oldPos;
  if (merged && merged.sources.includes(cut.node)) {
    // Ache o item que contém o ponto e o mesmo item na lista fundida.
    const item = childrenPositions(cut.node, cut.oldPos).find(
      (one) => captured >= one.pos && captured < one.pos + one.node.nodeSize,
    );
    const found = findChildByIdentity(doc, merged.finalNode);
    if (!item || !found) return tr.mapping.map(captured);
    const mergedItems = childrenPositions(merged.finalNode, found.pos);
    const moved = mergedItems.find((one) => one.node === item.node);
    if (!moved) return tr.mapping.map(captured);
    return moved.pos + (captured - item.pos);
  }
  const found = findChildByIdentity(doc, cut.node);
  return found ? found.pos + offset : tr.mapping.map(captured);
}

function restoreSelection(
  tr: { doc: ProseNode; mapping: { map: (pos: number, assoc?: number) => number }; setSelection: (selection: Selection) => void },
  captured: CapturedSelection,
  cuts: CutInfo[],
  merged: { finalNode: ProseNode; sources: ProseNode[] } | null,
): void {
  const doc = tr.doc;
  const map = (pos: number) => restoreEndpoint(doc, tr as never, pos, cuts, merged);
  switch (captured.kind) {
    case "all":
      tr.setSelection(new AllSelection(doc));
      break;
    case "cell":
      tr.setSelection(CellSelection.create(doc, map(captured.anchor), map(captured.head)));
      break;
    case "node":
      tr.setSelection(NodeSelection.create(doc, map(captured.anchor)));
      break;
    default:
      tr.setSelection(TextSelection.create(doc, map(captured.anchor), map(captured.head)));
      break;
  }
}

// --- Movimento de blocos diretos ---

/** Tira os blocos de `moved` e os insere na borda `insertAt` da ordem nova.
 * `newOrder` é a ordem final sem fundir; quando ela cria vizinhança de listas
 * do mesmo tipo, os dois viram uma no mesmo passo. Devolve o resultado ou
 * `null` quando nada muda. */
function executeTopLevelMove(
  editor: Editor,
  moved: TopLevelBlock[],
  newOrder: ProseNode[],
  fromPosition: number,
  segmentStart: number,
): MoveResult | null {
  const { doc } = editor.state;
  const blocks = topLevelBlocks(doc);
  if (moved.length === 0) return null;
  if (sameOrder(newOrder, blocks.map((block) => block.node))) return null;
  // Arrastando pela alça a seleção é a do nó: a de texto de antes volta.
  const captured = handleDrags.get(editor.view)?.prevSelection ?? captureSelection(editor.state.selection);
  const tr = editor.state.tr;
  const cuts: CutInfo[] = moved.map((block) => ({ node: block.node, oldPos: block.pos }));
  const adjacency = createdAdjacency(blocks.map((block) => block.node), newOrder);
  let merged: { finalNode: ProseNode; sources: ProseNode[] } | null = null;
  let finalOrder: ProseNode[];
  if (adjacency) {
    const mergedNow = { finalNode: mergedList(adjacency.a, adjacency.b), sources: [adjacency.a, adjacency.b] };
    merged = mergedNow;
    finalOrder = newOrder.flatMap((node, i) => (i === adjacency.at ? [mergedNow.finalNode] : node === adjacency.b ? [] : [node]));
  } else {
    finalOrder = newOrder;
  }
  // Apaga os cortes do último para o primeiro: as posições dos demais não
  // se movem, e o `mapping` leva o ponto de inserção ao lugar certo.
  const allCuts = [...cuts];
  if (merged) {
    for (const source of merged.sources) {
      if (!allCuts.some((cut) => cut.node === source)) {
        const found = findChildByIdentity(doc, source);
        if (found) allCuts.push({ node: source, oldPos: found.pos });
      }
    }
  }
  const sorted = [...allCuts].sort((a, b) => b.oldPos - a.oldPos);
  for (const cut of sorted) tr.delete(cut.oldPos, cut.oldPos + cut.node.nodeSize);
  // O trecho é exatamente o conjunto de blocos cortados (e a lista
  // fundida, quando há), pelo índice na ordem nova — não pela identidade:
  // o mesmo objeto pode aparecer duas vezes. Os demais já estão no lugar,
  // e inserir só o trecho não duplica nada.
  const finalSegmentStart = merged ? Math.min(segmentStart, adjacency!.at) : segmentStart;
  const segment = finalOrder.slice(finalSegmentStart, finalSegmentStart + allCuts.length - (merged ? 1 : 0));
  let insertAt: number;
  if (finalSegmentStart === 0) {
    insertAt = 0;
  } else {
    const before = finalOrder[finalSegmentStart - 1]!;
    const found = findChildByIdentity(doc, before);
    insertAt = found ? found.pos + before.nodeSize : docSize(doc);
  }
  tr.insert(tr.mapping.map(insertAt), Fragment.fromArray(segment));
  const finalIndex = finalSegmentStart;
  restoreSelection(tr as never, captured, allCuts, merged);
  tr.scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
  const toPosition = finalIndex + 1;
  const result: MoveResult = {
    fromPosition,
    kind: "top",
    toPosition,
    total: finalOrder.length,
  };
  announce(editor, result);
  return result;
}

function moveTopLevelByOrder(
  editor: Editor,
  fromIndex: number,
  toIndex: number,
  direction: MoveDirection,
): MoveResult | null {
  const blocks = topLevelBlocks(editor.state.doc);
  if (fromIndex < 0 || toIndex >= blocks.length || fromIndex > toIndex) return null;
  const neighbor = direction === "up" ? fromIndex - 1 : toIndex + 1;
  if (neighbor < 0 || neighbor >= blocks.length) return null;
  const order = blocks.map((block) => block.node);
  const next =
    direction === "up"
      ? [...order.slice(0, neighbor), ...order.slice(fromIndex, toIndex + 1), order[neighbor]!, ...order.slice(toIndex + 1)]
      : [...order.slice(0, fromIndex), order[neighbor]!, ...order.slice(fromIndex, toIndex + 1), ...order.slice(neighbor + 1)];
  const segmentStart = direction === "up" ? neighbor : fromIndex + 1;
  return executeTopLevelMove(editor, blocks.slice(fromIndex, toIndex + 1), next, fromIndex + 1, segmentStart);
}

export function moveTopLevelBlockByIndex(
  editor: Editor,
  index: number,
  direction: MoveDirection,
): MoveResult | null {
  if (!editor.isEditable) return null;
  return moveTopLevelByOrder(editor, index, index, direction);
}

export function moveTopLevelToBoundary(
  editor: Editor,
  fromIndex: number,
  target: number,
): MoveResult | null {
  if (!editor.isEditable) return null;
  const blocks = topLevelBlocks(editor.state.doc);
  if (fromIndex < 0 || fromIndex >= blocks.length) return null;
  const clamped = Math.max(0, Math.min(target, blocks.length));
  const order = blocks.map((block) => block.node);
  const [moved] = order.splice(fromIndex, 1);
  if (!moved) return null;
  const insertAt = clamped > fromIndex ? clamped - 1 : clamped;
  order.splice(insertAt, 0, moved);
  if (sameOrder(order, blocks.map((block) => block.node))) return null;
  return executeTopLevelMove(editor, [blocks[fromIndex]!], order, fromIndex + 1, insertAt);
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
  const items = childrenPositions(list, listPos);
  if (index < 0 || index >= items.length) return null;
  const neighbor = direction === "up" ? index - 1 : index + 1;
  if (neighbor < 0 || neighbor >= items.length) return null;
  const captured = captureSelection(editor.state.selection);
  const tr = editor.state.tr;
  const item = items[index]!;
  const neighborItem = items[neighbor]!;
  // Tira o item e insere no lugar do vizinho, num passo só: antes dele
  // subindo, depois dele descendo.
  const target = direction === "up" ? neighborItem.pos : neighborItem.pos + neighborItem.node.nodeSize;
  tr.delete(item.pos, item.pos + item.node.nodeSize);
  tr.insert(tr.mapping.map(target), item.node);
  restoreSelection(tr as never, captured, [{ node: item.node, oldPos: item.pos }], null);
  tr.scrollIntoView();
  editor.view.dispatch(closeHistory(tr));
  const result: MoveResult = { fromPosition: index + 1, kind: "item", toPosition: neighbor + 1, total: items.length };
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
  return moveTopLevelByOrder(editor, Math.min(fromIndex, toIndex), Math.max(fromIndex, toIndex), direction);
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
  prevSelection: CapturedSelection | null;
}

const handleDrags = new WeakMap<EditorView, DragSession>();

/** Começa o arrasto de um bloco pela alça: guarda a seleção anterior,
 * seleciona o nó e liga `view.dragging`. */
export function beginHandleDrag(editor: Editor, index: number): boolean {
  if (!editor.isEditable) return false;
  const blocks = topLevelBlocks(editor.state.doc);
  const block = blocks.find((one) => one.index === index);
  if (!block) return false;
  const prevSelection =
    editor.state.selection instanceof NodeSelection ? null : captureSelection(editor.state.selection);
  const selection = NodeSelection.create(editor.state.doc, block.pos);
  editor.view.dispatch(editor.state.tr.setSelection(selection));
  handleDrags.set(editor.view, { editor, index: block.index, prevSelection });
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
  if (session?.prevSelection && editor.state.selection instanceof NodeSelection) {
    const tr = editor.state.tr;
    restoreSelection(tr as never, session.prevSelection, [], null);
    editor.view.dispatch(tr);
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
