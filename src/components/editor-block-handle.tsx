// Alça de mover bloco no modo visual: botão de seis pontos à esquerda do
// bloco sob o ponteiro (ou do bloco do cursor, com o editor focado).
// Arrastar pela alça usa `view.dragging` (ver `lib/editor-move.ts`); o
// clique abre o menu com as três ações. Camada absoluta sobre o painel,
// como as alças da tabela. Só existe no visual editável.
//
// O bloco é escolhido no `pointerdown` (ou ao abrir pelo teclado) e não
// muda até soltar, cancelar ou fechar o menu: o ponteiro pode andar por
// cima de outro bloco sem trocar o alvo.

import type { Editor } from "@tiptap/core";
import type { Accessor } from "solid-js";
import { Show, createEffect, createSignal, onSettled, untrack } from "solid-js";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { ArrowDown, ArrowUp, GripVertical, Trash2 } from "~/components/icons";
import {
  beginHandleDrag,
  blockIndexAtPos,
  clearHandleDrag,
  deleteTopLevelBlock,
  dropHandleAt,
  dropTargetFromRects,
  isInTrailingEmptyParagraph,
  moveTopLevelBlockByIndex,
  topLevelBlocks,
  type TopLevelBlock,
} from "~/lib/editor-move";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

const HANDLE_GAP = 28;
/** Altura do botão (`size-6`). */
const HANDLE_SIZE = 24;

interface BlockInfo {
  first: boolean;
  index: number;
  last: boolean;
}

interface Pinned {
  block: TopLevelBlock;
}

export function EditorBlockHandle(props: {
  editor: Accessor<Editor | undefined>;
  rev: Accessor<number>;
  visible: Accessor<boolean>;
  wrap: Accessor<HTMLDivElement | undefined>;
}) {
  const [position, setPosition] = createSignal<{ index: number; left: number; top: number } | null>(null);
  const [info, setInfo] = createSignal<BlockInfo | null>(null);
  const [open, setOpen] = createSignal(false);
  const [dropLine, setDropLine] = createSignal<{ left: number; top: number; width: number } | null>(null);
  // Estado local (não sinal): `refresh` lê logo depois de escrever, e as
  // escritas de sinal são staged até o microtask.
  let hoverIndex: number | null = null;
  let typing = false;
  let pinned: Pinned | null = null;
  let dragging = false;

  const hide = () => {
    setPosition(null);
    setInfo(null);
  };

  const pinCurrent = () => {
    const current = untrack(() => position());
    if (!current) return;
    const editor = untrack(() => props.editor());
    const block = editor ? topLevelBlocks(editor.state.doc).find((one) => one.index === current.index) : undefined;
    if (block) pinned = { block };
  };

  const unpin = () => {
    pinned = null;
  };

  const cursorInsideTable = (editor: Editor): boolean => {
    const { $from } = editor.state.selection;
    for (let depth = 1; depth <= $from.depth; depth += 1) {
      if ($from.node(depth).type.name === "table") return true;
    }
    return false;
  };

  const refresh = () => {
    // Preso: a alça não troca de lugar nem some até soltar ou fechar.
    if (pinned || dragging) return;
    const editor = untrack(() => props.editor());
    const wrapEl = untrack(() => props.wrap());
    if (!untrack(() => props.visible()) || !editor || !wrapEl || typing) {
      hide();
      return;
    }
    const blocks = topLevelBlocks(editor.state.doc);
    if (blocks.length === 0) {
      hide();
      return;
    }
    const hovered = hoverIndex;
    const index =
      hovered !== null
        ? Math.min(hovered, blocks.length - 1)
        : document.activeElement === editor.view.dom && !isInTrailingEmptyParagraph(editor.state.doc, editor.state.selection.from)
          ? blockIndexAtPos(editor.state.doc, editor.state.selection.from)
          : null;
    // Na tabela do cursor já há as alças de linha e coluna, no mesmo lugar.
    const taken = cursorInsideTable(editor) && index === blockIndexAtPos(editor.state.doc, editor.state.selection.from);
    if (index === null || index < 0 || index >= blocks.length || taken) {
      hide();
      return;
    }
    const domNode = editor.view.nodeDOM(blocks[index]!.pos);
    if (!(domNode instanceof Element)) {
      hide();
      return;
    }
    const wrapRect = wrapEl.getBoundingClientRect();
    // Na tabela, o nó é o contêiner, que tem margem: vale a própria tabela.
    const box = domNode.querySelector(":scope > table") ?? domNode;
    const rect = box.getBoundingClientRect();
    // No meio da primeira linha: a da tabela é a linha inteira, com o respiro.
    const row = box.querySelector("tr")?.getBoundingClientRect().height;
    const line = row || parseFloat(getComputedStyle(box.querySelector("p") ?? box).lineHeight) || HANDLE_SIZE;
    setInfo({ first: index === 0, index, last: index === blocks.length - 1 });
    setPosition({
      index,
      left: Math.max(4, rect.left - wrapRect.left - HANDLE_GAP),
      top: rect.top - wrapRect.top + (line - HANDLE_SIZE) / 2,
    });
  };

  createEffect(
    () => [props.rev(), props.visible(), props.editor()],
    () => untrack(() => refresh()),
  );

  // Travar, trocar de aba ou desmontar cancela um arrasto em curso.
  createEffect(
    () => props.visible(),
    (visible) => {
      const editor = untrack(() => props.editor());
      if (!visible) {
        unpin();
        setDropLine(null);
        dragging = false;
        if (editor) clearHandleDrag(editor);
      }
      return () => {
        unpin();
        setDropLine(null);
        dragging = false;
        if (editor) clearHandleDrag(editor);
      };
    },
  );

  onSettled(() => {
    const wrapEl = untrack(() => props.wrap());
    if (!wrapEl) return;
    const onMouseMove = (event: MouseEvent) => {
      const editor = untrack(() => props.editor());
      if (!editor) return;
      try {
        const at = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!at) return;
        hoverIndex = blockIndexAtPos(editor.state.doc, at.pos);
        typing = false;
        refresh();
      } catch {
        // Sem posição: a alça fica onde o cursor manda.
      }
    };
    const onMouseLeave = () => {
      hoverIndex = null;
      refresh();
    };
    const onDragOver = (event: DragEvent) => {
      if (!dragging) return;
      // Sem isto a margem, fora do texto, recusa o bloco.
      event.preventDefault();
      const editor = untrack(() => props.editor());
      if (!editor || !wrapEl) return;
      const blocks = topLevelBlocks(editor.state.doc);
      const rects: Array<{ height: number; top: number }> = [];
      for (const block of blocks) {
        const node = editor.view.nodeDOM(block.pos);
        if (!(node instanceof Element)) return;
        const rect = node.getBoundingClientRect();
        rects.push({ height: rect.height, top: rect.top });
      }
      const boundary = dropTargetFromRects(rects, event.clientY);
      const wrapRect = wrapEl.getBoundingClientRect();
      const target = boundary < blocks.length ? rects[boundary]! : null;
      const last = rects[rects.length - 1];
      const anchor = target ?? (last ? { top: last.top + last.height, height: 0 } : null);
      if (!anchor) return;
      const node = boundary < blocks.length ? editor.view.nodeDOM(blocks[boundary]!.pos) : null;
      const rect = node instanceof Element ? node.getBoundingClientRect() : wrapRect;
      setDropLine({
        left: Math.max(0, rect.left - wrapRect.left),
        top: anchor.top - wrapRect.top,
        width: rect.width,
      });
    };
    const onDrop = (event: DragEvent) => {
      const editor = untrack(() => props.editor());
      // No texto, o editor já soltou; aqui sobra a margem.
      if (editor && dropHandleAt(editor.view, event.clientY)) event.preventDefault();
      dragging = false;
      setDropLine(null);
      unpin();
    };
    wrapEl.addEventListener("mousemove", onMouseMove);
    wrapEl.addEventListener("mouseleave", onMouseLeave);
    wrapEl.addEventListener("dragover", onDragOver);
    wrapEl.addEventListener("drop", onDrop);
    return () => {
      wrapEl.removeEventListener("mousemove", onMouseMove);
      wrapEl.removeEventListener("mouseleave", onMouseLeave);
      wrapEl.removeEventListener("dragover", onDragOver);
      wrapEl.removeEventListener("drop", onDrop);
    };
  });

  createEffect(
    () => props.editor(),
    (editor) => {
      if (!editor) return;
      const dom = editor.view.dom;
      const onKeyDown = (event: KeyboardEvent) => {
        // Digitar esconde a alça; ela volta com o ponteiro.
        if (event.key.length === 1 || event.key === "Enter" || event.key === "Backspace" || event.key === "Delete") {
          typing = true;
          hide();
        }
      };
      const onFocus = () => refresh();
      const onBlur = () => refresh();
      dom.addEventListener("keydown", onKeyDown);
      dom.addEventListener("focus", onFocus);
      dom.addEventListener("blur", onBlur);
      return () => {
        dom.removeEventListener("keydown", onKeyDown);
        dom.removeEventListener("focus", onFocus);
        dom.removeEventListener("blur", onBlur);
      };
    },
  );

  const pinnedIndex = () => {
    if (pinned) {
      const editor = untrack(() => props.editor());
      if (editor) {
        const found = topLevelBlocks(editor.state.doc).find((one) => one.node === pinned!.block.node);
        if (found) return found.index;
      }
      return null;
    }
    return untrack(() => info())?.index ?? untrack(() => position())?.index ?? null;
  };

  const run = (action: "down" | "up" | "delete") => {
    const editor = untrack(() => props.editor());
    const index = pinnedIndex();
    if (!editor || index === null) return;
    if (action === "up") moveTopLevelBlockByIndex(editor, index, "up");
    else if (action === "down") moveTopLevelBlockByIndex(editor, index, "down");
    else deleteTopLevelBlock(editor, index);
    setOpen(false);
    editor.view.focus();
  };

  return (
    <>
      <Show when={dropLine()}>
        {(line) => (
          <div
            aria-hidden="true"
            class="pointer-events-none absolute z-20 h-0.5 rounded bg-primary"
            data-testid="editor-block-drop-line"
            style={{ left: `${line().left}px`, top: `${line().top}px`, width: `${line().width}px` }}
          />
        )}
      </Show>
      <Show when={position()}>
        {(pos) => (
          <div
            class="absolute z-10"
            ref={(el) => {
              // O menu abriria já no pressionar e cobriria o destino do arrasto.
              // Segurando o evento aqui, ele abre só no clique.
              el.addEventListener(
                "pointerdown",
                (event) => {
                  if (!(event.target as Element).closest('[data-testid="editor-block-handle"]')) return;
                  event.stopPropagation();
                  pinCurrent();
                },
                true,
              );
            }}
            style={{ left: `${pos().left}px`, top: `${pos().top}px` }}
          >
            <DropdownMenu
              onAction={(action) => run(action as "down" | "up" | "delete")}
              onOpenChange={(next) => {
                if (next) pinCurrent();
                else unpin();
                setOpen(next);
              }}
              open={open()}
            >
              <DropdownMenuTrigger
                aria-label={t(() => m.page_edit_block_handle())}
                class={cn(
                  "inline-flex size-6 cursor-grab touch-none items-center justify-center rounded-md border border-border bg-background text-muted-foreground shadow-xs outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing [&_svg]:size-3.5",
                )}
                data-block-index={pos().index}
                data-testid="editor-block-handle"
                draggable="true"
                onDragEnd={() => {
                  dragging = false;
                  setDropLine(null);
                  unpin();
                  const editor = untrack(() => props.editor());
                  if (editor) clearHandleDrag(editor);
                }}
                onDragStart={(event) => {
                  const editor = untrack(() => props.editor());
                  const index = pinnedIndex();
                  if (!editor || index === null || !beginHandleDrag(editor, index)) return;
                  dragging = true;
                  const transfer = (event as DragEvent).dataTransfer;
                  if (transfer) {
                    transfer.effectAllowed = "move";
                    transfer.setData("text/plain", "");
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") pinCurrent();
                }}
              >
                <GripVertical size={14} />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="start"
                class="flex w-52 flex-col gap-0.5 p-1"
                finalFocus={() => props.editor()?.view.dom}
                side="bottom"
                sideOffset={4}
              >
                <DropdownMenuItem disabled={pinnedIndex() === 0} value="up">
                  <ArrowUp class="size-4" size={16} />
                  {t(() => m.page_edit_block_move_up())}
                </DropdownMenuItem>
                <DropdownMenuItem
                  disabled={(() => {
                    const index = pinnedIndex();
                    const editor = untrack(() => props.editor());
                    return index !== null && editor ? index >= topLevelBlocks(editor.state.doc).length - 1 : false;
                  })()}
                  value="down"
                >
                  <ArrowDown class="size-4" size={16} />
                  {t(() => m.page_edit_block_move_down())}
                </DropdownMenuItem>
                <DropdownMenuItem destructive value="delete">
                  <Trash2 class="size-4" size={16} />
                  {t(() => m.page_edit_block_delete())}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </Show>
    </>
  );
}
