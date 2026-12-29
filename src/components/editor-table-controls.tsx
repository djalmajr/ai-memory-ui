import type { Editor } from "@tiptap/core";
import type { JSX } from "@solidjs/web";
import type { Accessor } from "solid-js";
import { Show, createEffect, createSignal, onSettled, untrack } from "solid-js";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "~/components/ui/dropdown-menu";
import { Button } from "~/components/ui/button";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Columns2,
  Ellipsis,
  GripVertical,
  Plus,
  Rows3,
  Table,
  Trash2,
} from "~/components/icons";
import { Tooltip } from "~/components/tooltip";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import {
  addColumnAtEnd,
  addRowAtEnd,
  alignTableColumn,
  inTable,
  insertDefaultTable,
  tableContext,
} from "~/lib/editor-table";
import * as m from "~/paraglide/messages";

type Action =
  | "row-above"
  | "row-below"
  | "column-before"
  | "column-after"
  | "align-left"
  | "align-center"
  | "align-right"
  | "delete-row"
  | "delete-column"
  | "delete-table";

function runAction(editor: Editor, action: Action): void {
  switch (action) {
    case "row-above":
      editor.commands.addRowBefore();
      break;
    case "row-below":
      editor.commands.addRowAfter();
      break;
    case "column-before":
      editor.commands.addColumnBefore();
      break;
    case "column-after":
      editor.commands.addColumnAfter();
      break;
    case "align-left":
      alignTableColumn(editor, "left");
      break;
    case "align-center":
      alignTableColumn(editor, "center");
      break;
    case "align-right":
      alignTableColumn(editor, "right");
      break;
    case "delete-row":
      editor.commands.deleteRow();
      break;
    case "delete-column":
      editor.commands.deleteColumn();
      break;
    case "delete-table":
      editor.commands.deleteTable();
      break;
  }
}

function TableMenu(props: {
  actions: Array<{ action: Action; icon: JSX.Element; label: string }>;
  /** Alça na borda da tabela: menor e fora da ordem do Tab. */
  handle?: "column" | "row";
  editor: Accessor<Editor | undefined>;
  icon: JSX.Element;
  label: string;
}) {
  const [open, setOpen] = createSignal(false);
  return (
    <DropdownMenu
      open={open()}
      onOpenChange={setOpen}
      onAction={(action) => {
        const current = props.editor();
        if (current) {
          runAction(current, action as Action);
          // O editor retoma o foco já com o cursor certo: a ação redesenha a
          // célula, e o foco devolvido só pelo menu cairia na vizinha.
          current.view.focus();
        }
        setOpen(false);
      }}
    >
      <DropdownMenuTrigger
        aria-label={props.label}
        class={cn(
          "inline-flex items-center justify-center outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4",
          props.handle === undefined && "size-7 rounded-lg bg-secondary text-secondary-foreground hover:bg-secondary/80",
          props.handle === "column" && cn(HANDLE, "h-4 w-6"),
          props.handle === "row" && cn(HANDLE, "h-6 w-4"),
        )}
        tabindex={props.handle ? -1 : undefined}
      >
        {props.icon}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" finalFocus={() => props.editor()?.view.dom} sideOffset={4} class="flex w-56 flex-col gap-0.5 p-1">
        {props.actions.map((item) => (
          <DropdownMenuItem value={item.action}>
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const menuActions = (isHeader: boolean): Array<{ action: Action; icon: JSX.Element; label: string }> => {
  const actions: Array<{ action: Action; icon: JSX.Element; label: string }> = [];
  if (!isHeader) {
    actions.push({
      action: "row-above",
      icon: <Rows3 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_insert_row_above()),
    });
  }
  actions.push(
    {
      action: "row-below",
      icon: <Rows3 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_insert_row_below()),
    },
    {
      action: "column-before",
      icon: <Columns2 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_insert_column_before()),
    },
    {
      action: "column-after",
      icon: <Columns2 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_insert_column_after()),
    },
    {
      action: "align-left",
      icon: <AlignLeft class="size-4" size={16} />,
      label: t(() => m.page_edit_table_align_left()),
    },
    {
      action: "align-center",
      icon: <AlignCenter class="size-4" size={16} />,
      label: t(() => m.page_edit_table_align_center()),
    },
    {
      action: "align-right",
      icon: <AlignRight class="size-4" size={16} />,
      label: t(() => m.page_edit_table_align_right()),
    },
    {
      action: "delete-row",
      icon: <Trash2 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_delete_row()),
    },
    {
      action: "delete-column",
      icon: <Trash2 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_delete_column()),
    },
    {
      action: "delete-table",
      icon: <Trash2 class="size-4" size={16} />,
      label: t(() => m.page_edit_table_delete_table()),
    },
  );
  return actions;
};

/** Botão Tabela da barra: fora de tabela insere 3x3; dentro, abre o menu. */
export function TableToolbarButton(props: {
  disabled: Accessor<boolean>;
  editor: Accessor<Editor | undefined>;
  rev: Accessor<number>;
}) {
  const label = () => t(() => m.page_edit_table());
  const current = () => props.editor();
  // Lê `rev` para re-renderizar quando o cursor entra ou sai da tabela.
  const inTableNow = () => {
    props.rev();
    const editor = current();
    return editor ? inTable(editor) : false;
  };
  const isHeader = () => {
    props.rev();
    const editor = current();
    const context = editor ? tableContext(editor) : null;
    return context?.row === 0;
  };
  return (
    <Show
      when={!props.disabled()}
      fallback={
        <Tooltip content={label()}>
          <Button aria-label={label()} disabled size="icon-sm" type="button" variant="ghost">
            <Table class="size-4" size={16} />
          </Button>
        </Tooltip>
      }
    >
      <Show
        when={inTableNow()}
        fallback={
          <Tooltip content={label()}>
            <Button
              aria-label={label()}
              size="icon-sm"
              type="button"
              variant="ghost"
              onClick={() => {
                const editor = current();
                if (editor) insertDefaultTable(editor);
              }}
            >
              <Table class="size-4" size={16} />
            </Button>
          </Tooltip>
        }
      >
        <Tooltip content={label()}>
          <TableMenu actions={menuActions(isHeader())} editor={props.editor} icon={<Table class="size-4" size={16} />} label={label()} />
        </Tooltip>
      </Show>
    </Show>
  );
}

const HANDLE =
  "rounded-md border border-border bg-background text-muted-foreground shadow-xs hover:bg-muted hover:text-foreground [&_svg]:size-3";

type Point = { left: number; top: number };

interface HandlePositions {
  addColumn: Point;
  addRow: Point;
  /** Sem lugar quando a coluna do cursor rolou para fora da vista. */
  column: Point | null;
  row: Point;
}

/** Alças na borda da tabela do cursor, no estilo do Notion: a da coluna em
 * cima, a da linha à esquerda e um "+" à direita e embaixo. Camada absoluta
 * que rola com o texto; o caminho por teclado é o botão da barra. */
export function TableHandles(props: {
  editor: Accessor<Editor | undefined>;
  rev: Accessor<number>;
  visible: Accessor<boolean>;
  wrap: Accessor<HTMLDivElement | undefined>;
}) {
  const [positions, setPositions] = createSignal<HandlePositions | null>(null);

  const measure = () => {
    const editor = untrack(() => props.editor());
    const wrap = untrack(() => props.wrap());
    const context = editor && untrack(() => props.visible()) ? tableContext(editor) : null;
    if (!editor || !wrap || !context) {
      setPositions(null);
      return;
    }
    const { node } = editor.view.domAtPos(editor.state.selection.from);
    const cell = (node instanceof Element ? node : node.parentElement)?.closest("td, th");
    const table = cell?.closest("table");
    if (!cell || !table) {
      setPositions(null);
      return;
    }
    const base = wrap.getBoundingClientRect();
    const at = cell.getBoundingClientRect();
    const whole = table.getBoundingClientRect();
    // A parte da tabela que está à vista: a larga rola dentro do seu quadro.
    const frame = (table.closest(".tableWrapper") ?? table).getBoundingClientRect();
    const right = Math.min(whole.right, frame.right);
    const left = Math.max(whole.left, frame.left);
    const middle = at.left + at.width / 2;
    setPositions({
      addColumn: { left: right - base.left - 4, top: (whole.top + whole.bottom) / 2 - base.top - 12 },
      addRow: { left: (left + right) / 2 - base.left - 12, top: whole.bottom - base.top - 4 },
      column:
        middle < left || middle > right ? null : { left: middle - base.left - 12, top: whole.top - base.top - 12 },
      row: { left: left - base.left - 12, top: at.top + at.height / 2 - base.top - 12 },
    });
  };

  createEffect(
    () => [props.rev(), props.visible(), props.editor()],
    () => measure(),
  );

  onSettled(() => {
    const wrap = untrack(() => props.wrap());
    if (!wrap) return;
    // A tabela rola no próprio quadro; o texto em volta leva a camada junto.
    wrap.addEventListener("scroll", measure, true);
    const observer = new ResizeObserver(measure);
    observer.observe(wrap);
    return () => {
      wrap.removeEventListener("scroll", measure, true);
      observer.disconnect();
    };
  });

  const actions = (names: Action[]) => {
    props.rev();
    const editor = untrack(() => props.editor());
    const isHeader = editor ? tableContext(editor)?.row === 0 : false;
    return menuActions(isHeader).filter((item) => names.includes(item.action));
  };
  const place = (point: Point) => ({ left: `${point.left}px`, top: `${point.top}px` });
  const add = (apply: (editor: Editor) => boolean) => {
    const editor = untrack(() => props.editor());
    if (!editor) return;
    apply(editor);
    editor.view.focus();
  };

  return (
    <Show when={positions()}>
      {(pos) => (
        <div class="pointer-events-none absolute inset-0 [&>*]:pointer-events-auto [&>*]:absolute">
          <Show when={pos().column}>
            {(point) => (
              <div style={place(point())}>
                <TableMenu
                  actions={actions([
                    "column-before",
                    "column-after",
                    "align-left",
                    "align-center",
                    "align-right",
                    "delete-column",
                  ])}
                  editor={props.editor}
                  handle="column"
                  icon={<Ellipsis size={12} />}
                  label={t(() => m.page_edit_table_column())}
                />
              </div>
            )}
          </Show>
          <div style={place(pos().row)}>
            <TableMenu
              actions={actions(["row-above", "row-below", "delete-row"])}
              editor={props.editor}
              handle="row"
              icon={<GripVertical size={12} />}
              label={t(() => m.page_edit_table_row())}
            />
          </div>
          <div style={place(pos().addColumn)}>
            <AddButton label={t(() => m.page_edit_table_add_column())} class="h-6 w-4" onClick={() => add(addColumnAtEnd)} />
          </div>
          <div style={place(pos().addRow)}>
            <AddButton label={t(() => m.page_edit_table_add_row())} class="h-4 w-6" onClick={() => add(addRowAtEnd)} />
          </div>
        </div>
      )}
    </Show>
  );
}

function AddButton(props: { class: string; label: string; onClick: () => void }) {
  return (
    <Tooltip content={props.label}>
      <button
        aria-label={props.label}
        class={cn("inline-flex items-center justify-center outline-none", HANDLE, props.class)}
        tabindex={-1}
        type="button"
        onClick={() => props.onClick()}
      >
        <Plus size={12} />
      </button>
    </Tooltip>
  );
}
