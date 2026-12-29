import type { Editor } from "@tiptap/core";
import { Extension } from "@tiptap/core";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { Fragment } from "@tiptap/pm/model";
import type { NodeType, Node as ProseNode, Schema } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { Transaction } from "@tiptap/pm/state";
import { TableMap } from "@tiptap/pm/tables";

type Align = "left" | "center" | "right";

/** Protege toda `|` do conteúdo da célula: solta, ela abriria outra coluna.
 * O gravador nunca escreve `\\|`, então cada `|` ganha a sua barra, também
 * depois de uma barra que é texto e dentro de código. */
export function escapeCellPipes(text: string): string {
  return text.replaceAll("|", "\\|");
}

/** Igual ao gravador do pacote, mas com o `|` de cada célula escapado antes de
 * as linhas serem montadas: o pacote grava `a | b` e o leitor volta com duas
 * células. Aqui o escape acontece por célula, antes de as delimitadoras
 * entrarem na linha. */
function renderTableMarkdown(
  node: {
    content?: Array<{
      content?: Array<{ attrs?: Record<string, unknown>; content?: unknown; type: string }>;
    }>;
  },
  h: { renderChildren: (content: unknown) => string },
): string {
  if (!node.content || node.content.length === 0) return "";
  const rows: Array<Array<{ align: Align | null; isHeader: boolean; text: string }>> = [];
  for (const rowNode of node.content) {
    const cells: Array<{ align: Align | null; isHeader: boolean; text: string }> = [];
    for (const cellNode of rowNode.content ?? []) {
      const parts = Array.isArray(cellNode.content) ? cellNode.content : [];
      // Quebra de linha que já veio no arquivo volta como `<br>`: a linha da
      // tabela não pode ser partida.
      const raw = parts
        .map((child) => escapeCellPipes(h.renderChildren(child)))
        .join("\n")
        .replace(/[ \t]*\r?\n[ \t]*/g, "<br>");
      const align = cellNode.attrs?.align;
      cells.push({
        align: align === "left" || align === "center" || align === "right" ? align : null,
        isHeader: cellNode.type === "tableHeader",
        text: raw.trim(),
      });
    }
    rows.push(cells);
  }
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (columnCount === 0) return "";
  const colWidths = Array.from({ length: columnCount }, () => 0);
  for (const row of rows) {
    for (let i = 0; i < columnCount; i += 1) {
      colWidths[i] = Math.max(colWidths[i]!, (row[i]?.text ?? "").length);
      if (colWidths[i]! < 3) colWidths[i] = 3;
    }
  }
  const pad = (text: string, width: number) => text + " ".repeat(Math.max(0, width - text.length));
  const headerRow = rows[0]!;
  const hasHeader = headerRow.some((cell) => cell.isHeader);
  const colAlignments: Array<Align | null> = Array.from({ length: columnCount }, () => null);
  for (const row of rows) {
    for (let i = 0; i < columnCount; i += 1) {
      if (!colAlignments[i] && row[i]?.align) colAlignments[i] = row[i]!.align;
    }
  }
  let out = "\n";
  const headerTexts = Array.from({ length: columnCount }, (_, i) =>
    hasHeader ? headerRow[i]?.text ?? "" : "",
  );
  out += `| ${headerTexts.map((text, i) => pad(text, colWidths[i]!)).join(" | ")} |\n`;
  out += `| ${colWidths
    .map((width, index) => {
      const dashes = "-".repeat(Math.max(3, width));
      const alignment = colAlignments[index];
      if (alignment === "left") return `:${dashes}`;
      if (alignment === "right") return `${dashes}:`;
      if (alignment === "center") return `:${dashes}:`;
      return dashes;
    })
    .join(" | ")} |\n`;
  for (const row of hasHeader ? rows.slice(1) : rows) {
    out += `| ${Array.from({ length: columnCount }, (_, i) => pad(row[i]?.text ?? "", colWidths[i]!)).join(" | ")} |\n`;
  }
  return out;
}

const TableWithPipes = Table.extend({
  renderMarkdown: (node, helpers) =>
    renderTableMarkdown(node as never, helpers as never),
});

/** A célula do cursor: linha, coluna e tamanho da tabela que a contém. */
export interface TableContext {
  col: number;
  colCount: number;
  pos: number;
  row: number;
  rowCount: number;
  table: ProseNode;
}

export function tableContext({ state }: Editor): TableContext | null {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const table = $from.node(depth);
    if (table.type.name !== "table") continue;
    const row = $from.index(depth);
    return {
      col: $from.index(depth + 1),
      colCount: table.child(row).childCount,
      pos: $from.before(depth),
      row,
      rowCount: table.childCount,
      table,
    };
  }
  return null;
}

export function inTable(editor: Editor): boolean {
  return tableContext(editor) !== null;
}

/** Põe o cursor no fim do texto da célula, na tabela onde ele já está. */
function goToCell(editor: Editor, row: number, col: number): boolean {
  const context = tableContext(editor);
  if (!context || row >= context.rowCount || col >= context.colCount) return false;
  const at = context.pos + 1 + TableMap.get(context.table).positionAt(row, col, context.table);
  const cell = editor.state.doc.nodeAt(at)!;
  editor.view.dispatch(
    editor.state.tr
      .setSelection(TextSelection.near(editor.state.doc.resolve(at + cell.nodeSize - 1), -1))
      .scrollIntoView(),
  );
  return true;
}

/** Todo o texto da célula num parágrafo só: lista e parágrafo extra viram
 * continuação separada por espaço. */
function mergedParagraph(cell: ProseNode): ProseNode {
  const { schema } = cell.type;
  const inline: ProseNode[] = [];
  cell.descendants((node) => {
    if (!node.isTextblock) return true;
    if (node.childCount > 0 && inline.length > 0) inline.push(schema.text(" "));
    node.forEach((child) => inline.push(child));
    return false;
  });
  return schema.nodes.paragraph!.create(null, Fragment.fromArray(inline));
}

/** Deixa a tabela como o Markdown sabe guardar: a primeira linha é o
 * cabeçalho e só ela, cada célula tem um parágrafo, nenhuma é mesclada e a
 * coluna tem um alinhamento só. Muda apenas o que está fora disso, para o
 * cursor ficar onde está. */
function normalizeTable(tr: Transaction, table: ProseNode, pos: number): void {
  const { paragraph, table: tableType, tableCell, tableHeader, tableRow } = table.type.schema.nodes;
  const map = TableMap.get(table);
  const cellAt = (row: number, col: number) => map.map[row * map.width + col]!;
  const aligns = Array.from({ length: map.width }, (_, col) => {
    for (let row = 0; row < map.height; row += 1) {
      const align = table.nodeAt(cellAt(row, col))?.attrs.align;
      if (align) return align as Align;
    }
    return null;
  });
  const attrs = (col: number) => ({ align: aligns[col], colspan: 1, colwidth: null, rowspan: 1 });
  const typeOf = (row: number) => (row === 0 ? tableHeader! : tableCell!);
  const single = (cell: ProseNode) => cell.childCount === 1 && cell.child(0).type === paragraph;

  if (map.problems || map.map.length !== new Set(map.map).size) {
    // Com célula mesclada, cada texto fica na coluna em que aparece, e o resto
    // do espaço dela vira célula vazia.
    const seen = new Set<number>([0]);
    const rows = Array.from({ length: map.height }, (_, row) =>
      tableRow!.create(
        null,
        Array.from({ length: map.width }, (_, col) => {
          const at = cellAt(row, col);
          const cell = seen.has(at) ? null : table.nodeAt(at);
          seen.add(at);
          return typeOf(row).create(attrs(col), cell ? mergedParagraph(cell) : paragraph!.create());
        }),
      ),
    );
    const inside = tr.selection.from > pos && tr.selection.from < pos + table.nodeSize;
    tr.replaceWith(pos, pos + table.nodeSize, tableType!.create(table.attrs, rows));
    if (inside) tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1), 1));
    return;
  }

  for (let index = map.map.length - 1; index >= 0; index -= 1) {
    const row = Math.floor(index / map.width);
    const col = index % map.width;
    const cell = table.nodeAt(map.map[index]!)!;
    const at = pos + 1 + map.map[index]!;
    if (!single(cell)) {
      const inside = tr.selection.from > at && tr.selection.from < at + cell.nodeSize;
      const merged = mergedParagraph(cell);
      tr.replaceWith(at + 1, at + cell.nodeSize - 1, merged);
      if (inside) tr.setSelection(TextSelection.near(tr.doc.resolve(at + merged.nodeSize), -1));
    }
    if (cell.type !== typeOf(row) || (cell.attrs.align ?? null) !== aligns[col]) {
      tr.setNodeMarkup(at, typeOf(row), attrs(col));
    }
  }
}

const TableRules = Extension.create({
  name: "editorTableRules",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        appendTransaction(transactions, _before, state) {
          if (!transactions.some((one) => one.docChanged)) return null;
          const found: Array<{ node: ProseNode; pos: number }> = [];
          state.doc.descendants((node, pos) => {
            if (node.type.name !== "table") return !node.isTextblock;
            found.push({ node, pos });
            return false;
          });
          const { tr } = state;
          // Da última para a primeira: as posições das outras não se movem.
          for (const { node, pos } of found.reverse()) normalizeTable(tr, node, pos);
          return tr.docChanged ? tr : null;
        },
        props: {
          // O leitor mostra `<br>` como texto: numa célula colada, a quebra
          // vira espaço.
          transformPastedHTML(html) {
            if (!/<t[dh][\s>]/i.test(html)) return html;
            const { body } = new DOMParser().parseFromString(html, "text/html");
            for (const line of body.querySelectorAll("td br, th br")) line.replaceWith(" ");
            return body.innerHTML;
          },
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    return {
      // Enter desce; na última linha, cria outra. As setas e o Tab são os da
      // extensão de tabela.
      Enter: () => {
        const context = tableContext(this.editor);
        if (!context) return false;
        if (context.row === context.rowCount - 1) this.editor.commands.addRowAfter();
        return goToCell(this.editor, context.row + 1, context.col);
      },
      // O leitor mostra `<br>` como texto: não há quebra de linha na célula.
      "Shift-Enter": () => inTable(this.editor),
      "Mod-Enter": () => inTable(this.editor),
    };
  },
});

/** Alinha a coluna inteira da célula atual. */
export function alignTableColumn(editor: Editor, align: Align): boolean {
  const context = tableContext(editor);
  if (!context) return false;
  const map = TableMap.get(context.table);
  const { tr } = editor.state;
  for (let row = 0; row < context.rowCount; row += 1) {
    const at = map.positionAt(row, context.col, context.table);
    tr.setNodeMarkup(context.pos + 1 + at, undefined, { ...context.table.nodeAt(at)!.attrs, align });
  }
  editor.view.dispatch(tr);
  return true;
}

/** A tabela nova: 3 por 3, com cabeçalho. */
export function defaultTable(schema: Schema): ProseNode {
  const { paragraph, table, tableCell, tableHeader, tableRow } = schema.nodes;
  const row = (type: NodeType) =>
    tableRow!.create(null, Array.from({ length: 3 }, () => type.create(null, paragraph!.create())));
  return table!.create(null, [row(tableHeader!), row(tableCell!), row(tableCell!)]);
}

/** Insere a tabela de 3 por 3 depois do bloco do cursor, ou no lugar dele se
 * for um parágrafo vazio, e põe o cursor na primeira célula. */
export function insertDefaultTable(editor: Editor): boolean {
  const { doc, schema, selection, tr } = editor.state;
  const { paragraph } = schema.nodes;
  const { $to } = selection;
  const block = $to.depth > 0 ? $to.node(1) : null;
  const end = block ? $to.after(1) : selection.to;
  const start = block?.type === paragraph && block.childCount === 0 ? $to.before(1) : end;
  tr.replaceWith(start, Math.min(end, doc.content.size), defaultTable(schema));
  tr.setSelection(TextSelection.near(tr.doc.resolve(start + 1), 1)).scrollIntoView();
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

/** Acrescenta uma coluna no fim da tabela atual e leva o cursor a ela. */
export function addColumnAtEnd(editor: Editor): boolean {
  const context = tableContext(editor);
  if (!context) return false;
  goToCell(editor, context.row, context.colCount - 1);
  editor.commands.addColumnAfter();
  return goToCell(editor, context.row, context.colCount);
}

/** Acrescenta uma linha no fim da tabela atual e leva o cursor a ela. */
export function addRowAtEnd(editor: Editor): boolean {
  const context = tableContext(editor);
  if (!context) return false;
  goToCell(editor, context.rowCount - 1, context.col);
  editor.commands.addRowAfter();
  return goToCell(editor, context.rowCount, context.col);
}

export const tableExtensions = [
  TableWithPipes.configure({ renderWrapper: true, resizable: false }),
  TableRow,
  TableCell,
  TableHeader,
  TableRules,
];
