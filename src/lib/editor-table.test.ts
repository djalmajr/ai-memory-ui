import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";

// jsdom não tem ClipboardEvent; `view.pasteHTML` só o usa como evento.
globalThis.ClipboardEvent ??= class extends Event {
  clipboardData: DataTransfer | null = null;
} as unknown as typeof ClipboardEvent;

import {
  alignTableColumn,
  addColumnAtEnd,
  addRowAtEnd,
  inTable,
  insertDefaultTable,
  tableExtensions,
} from "~/lib/editor-table";
import { restoreWikilinks } from "~/lib/visual-fit";

async function makeEditor(content: string): Promise<{ editor: Editor; element: HTMLDivElement }> {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, ...tableExtensions],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  return { editor, element };
}

function written(editor: Editor): string {
  return restoreWikilinks(editor.getMarkdown()).trim();
}

/** Linhas da tabela sem o preenchimento de alinhamento de colunas (fora do
 * round-trip do brief): cada célula aparada. */
function tableRows(out: string): string[] {
  return out
    .split("\n")
    .filter((line) => line.trim().startsWith("|"))
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim())
        .join(" | "),
    );
}

function destroy({ editor, element }: { editor: Editor; element: HTMLDivElement }) {
  editor.destroy();
  element.remove();
}

function cellPositions(editor: Editor): number[] {
  const positions: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "tableCell" || node.type.name === "tableHeader") positions.push(pos);
    return true;
  });
  return positions;
}

function placeInCell(editor: Editor, index: number) {
  const cellPos = cellPositions(editor)[index]!;
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(cellPos + 1), 1)),
  );
}

function tableJson(editor: Editor) {
  const found: unknown[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "table") found.push(node.toJSON());
    return true;
  });
  return found[0] as {
    content: Array<{
      content: Array<{ attrs: Record<string, unknown>; content?: unknown; type: string }>;
    }>;
  };
}

function keydown(editor: Editor, key: string, shiftKey = false) {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }),
  );
}

function pasteHtml(editor: Editor, html: string) {
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.near(editor.state.doc.resolve(editor.state.doc.content.size), 1),
    ),
  );
  editor.view.pasteHTML(html);
}

function rowsOf(editor: Editor) {
  return tableJson(editor).content.map((row) => row.content.map((cell) => cell.type));
}

describe("editor-table: ida e volta", () => {
  it("tabela simples volta igual, com parágrafo depois dela", async () => {
    const { editor, element } = await makeEditor("# T\n\n| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n");
    try {
      expect(tableRows(written(editor))).toEqual(["A | B", "--- | ---", "1 | 2", "3 | 4"]);
      // O parágrafo para continuar escrevendo aparece quando o cursor entra.
      placeInCell(editor, 0);
      expect(editor.state.doc.lastChild!.type.name).toBe("paragraph");
      expect(tableRows(written(editor))).toEqual(["A | B", "--- | ---", "1 | 2", "3 | 4"]);
    } finally {
      destroy({ editor, element });
    }
  });

  it("alinhamento volta: esquerda, centro e direita", async () => {
    const { editor, element } = await makeEditor("| A | B | C |\n|:---|:---:|---:|\n| 1 | 2 | 3 |\n");
    try {
      const out = written(editor);
      expect(out).toContain(":---");
      expect(out).toContain(":---:");
      expect(out).toContain("---:");
    } finally {
      destroy({ editor, element });
    }
  });

  it("pipe no texto e em código sai escapado e volta igual", async () => {
    const { editor, element } = await makeEditor("| A |\n|---|\n| a \\| b |\n| `x|y` |\n");
    try {
      const out = written(editor);
      expect(out).toContain("a \\| b");
      expect(out).toContain("`x\\|y`");
      expect(out).not.toContain("a | b");
    } finally {
      destroy({ editor, element });
    }
  });

  it("[[caminho\\|rótulo]] numa célula volta igual", async () => {
    const { editor, element } = await makeEditor("| A |\n|---|\n| [[notes/a.md\\|rótulo]] |\n");
    try {
      expect(written(editor)).toContain("[[notes/a.md\\|rótulo]]");
    } finally {
      destroy({ editor, element });
    }
  });

  it("célula vazia e coluna só voltam", async () => {
    const { editor, element } = await makeEditor("| A |\n|---|\n|  |\n| 1 |\n");
    try {
      expect(tableRows(written(editor))).toEqual(["A", "---", "", "1"]);
      expect(tableJson(editor).content).toHaveLength(3);
    } finally {
      destroy({ editor, element });
    }
  });

  it("tabela como último bloco não ganha texto no Markdown", async () => {
    const { editor, element } = await makeEditor("| A |\n|---|\n| 1 |\n");
    try {
      expect(tableRows(written(editor))).toEqual(["A", "---", "1"]);
    } finally {
      destroy({ editor, element });
    }
  });

  it("tabela dentro de lista volta com a tabela", async () => {
    const { editor, element } = await makeEditor("- item\n\n  | A |\n  |---|\n  | 1 |\n");
    try {
      const out = written(editor);
      expect(tableRows(out)).toEqual(["A", "---", "1"]);
      expect(out).toContain("item");
    } finally {
      destroy({ editor, element });
    }
  });
});

/** O texto de cada célula, linha por linha. */
function texts(editor: Editor, at = 0): string[][] {
  const tables: string[][][] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name !== "table") return true;
    const rows: string[][] = [];
    node.forEach((row) => {
      const cells: string[] = [];
      row.forEach((cell) => cells.push(cell.textContent));
      rows.push(cells);
    });
    tables.push(rows);
    return false;
  });
  return tables[at]!;
}

async function withEditor(content: string, run: (editor: Editor) => void) {
  const made = await makeEditor(content);
  try {
    run(made.editor);
  } finally {
    destroy(made);
  }
}

const cellText = (editor: Editor) => editor.state.selection.$from.parent.textContent;

describe("editor-table: o que muda de lugar ou se perde sem querer", () => {
  it("célula mesclada: cada texto fica na coluna em que aparecia", () =>
    withEditor("Texto.\n", (editor) => {
      pasteHtml(
        editor,
        '<table><tr><th colspan="2">Nome</th><th>Total</th></tr><tr><td rowspan="2">Ana</td><td>a</td><td>1</td></tr><tr><td>b</td><td>2</td></tr></table>',
      );
      expect(texts(editor)).toEqual([
        ["Nome", "", "Total"],
        ["Ana", "a", "1"],
        ["", "b", "2"],
      ]);
      expect(rowsOf(editor)[0]).toEqual(["tableHeader", "tableHeader", "tableHeader"]);
    }));

  it("quebra de linha numa célula colada vira espaço; a que já estava no arquivo fica", async () => {
    await withEditor("Texto.\n", (editor) => {
      pasteHtml(editor, "<table><tr><th>A</th></tr><tr><td>um<br>dois</td></tr></table>");
      expect(texts(editor)).toEqual([["A"], ["um dois"]]);
    });
    await withEditor("| A |\n|---|\n| um<br>dois |\n", (editor) => {
      expect(written(editor)).toContain("| um<br>dois |");
    });
  });

  it("vários parágrafos colados numa célula: o texto fica nela, com o cursor", () =>
    withEditor("| A | B |\n|---|---|\n| 1 | 2 |\n", (editor) => {
      placeInCell(editor, 2);
      editor.view.pasteHTML("<p>um</p><p>dois</p>");
      expect(texts(editor)[1]![0]).toContain("um dois");
      expect(cellText(editor)).toContain("dois");
    }));

  it("tabela dentro de lista segue a mesma regra", () =>
    withEditor("- item\n\n  | A |\n  |---|\n  | 1 |\n  | 2 |\n", (editor) => {
      placeInCell(editor, 0);
      editor.commands.deleteRow();
      expect(rowsOf(editor)).toEqual([["tableHeader"], ["tableCell"]]);
    }));

  it("apagar o cabeçalho e desfazer devolve a tabela, com o cursor nela", () =>
    withEditor("| A | B |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n", (editor) => {
      placeInCell(editor, 0);
      const before = texts(editor);
      editor.commands.deleteRow();
      expect(texts(editor)).toEqual([["1", "2"], ["3", "4"]]);
      expect(inTable(editor)).toBe(true);
      editor.commands.undo();
      expect(texts(editor)).toEqual(before);
      expect(rowsOf(editor)).toEqual([
        ["tableHeader", "tableHeader"],
        ["tableCell", "tableCell"],
        ["tableCell", "tableCell"],
      ]);
    }));

  it("linha nova segue o alinhamento da coluna", () =>
    withEditor("| A | B |\n|---|--:|\n| 1 | 2 |\n", (editor) => {
      placeInCell(editor, 0);
      addRowAtEnd(editor);
      expect(tableJson(editor).content.map((row) => row.content[1]!.attrs.align)).toEqual(["right", "right", "right"]);
    }));

  it("espaços dentro de código contam", () =>
    withEditor("| A |\n|---|\n| `a  b` |\n", (editor) => {
      expect(written(editor)).toContain("| `a  b` |");
      placeInCell(editor, 1);
      editor.commands.insertContent({ marks: [{ type: "code" }], text: "c\td", type: "text" });
      expect(written(editor)).toContain("c\td");
    }));

  it("barra antes de `|` em código não se perde ao gravar", () =>
    withEditor("| A |\n|---|\n| b |\n", (editor) => {
      placeInCell(editor, 1);
      editor.commands.insertContent({ marks: [{ type: "code" }], text: "x\\|y", type: "text" });
      expect(written(editor)).toContain("`x\\\\|y`");
    }));
});

describe("editor-table: inserir", () => {
  it("antes de outra tabela, o cursor vai para a nova", () =>
    withEditor("Um.\n\n| Z |\n|---|\n| z |\n", (editor) => {
      editor.commands.setTextSelection(3);
      insertDefaultTable(editor);
      expect(texts(editor, 0)).toHaveLength(3);
      expect(texts(editor, 1)).toEqual([["Z"], ["z"]]);
      editor.commands.insertContent("aqui");
      expect(texts(editor, 0)[0]![0]).toBe("aqui");
    }));

  it("no meio de um parágrafo, entra depois dele, sem partir o texto", () =>
    withEditor("Texto inteiro.\n", (editor) => {
      editor.commands.setTextSelection(4);
      insertDefaultTable(editor);
      expect(editor.state.doc.child(0).textContent).toBe("Texto inteiro.");
      expect(editor.state.doc.child(1).type.name).toBe("table");
    }));

  it("num parágrafo vazio, fica no lugar dele", () =>
    withEditor("", (editor) => {
      insertDefaultTable(editor);
      expect(editor.state.doc.child(0).type.name).toBe("table");
    }));
});

describe("editor-table: colar HTML fora da regra", () => {
  it("colspan e rowspan viram células simples, sem perder texto", async () => {
    const { editor, element } = await makeEditor("Texto.\n");
    try {
      pasteHtml(
        editor,
        '<table><tr><th colspan="2">Cabe</th></tr><tr><td rowspan="2">um</td><td>dois</td></tr></table>',
      );
      const json = tableJson(editor);
      expect(rowsOf(editor)).toEqual([["tableHeader", "tableHeader"], ["tableCell", "tableCell"]]);
      expect(json.content.every((row) => row.content.every((cell) => cell.attrs.colspan === 1 && cell.attrs.rowspan === 1))).toBe(true);
      expect(written(editor)).toContain("Cabe");
      expect(written(editor)).toContain("um");
      expect(written(editor)).toContain("dois");
    } finally {
      destroy({ editor, element });
    }
  });

  it("sem <th>, a primeira linha vira cabeçalho", async () => {
    const { editor, element } = await makeEditor("Texto.\n");
    try {
      pasteHtml(editor, "<table><tr><td>A</td><td>B</td></tr><tr><td>1</td><td>2</td></tr></table>");
      expect(rowsOf(editor)).toEqual([["tableHeader", "tableHeader"], ["tableCell", "tableCell"]]);
    } finally {
      destroy({ editor, element });
    }
  });

  it("dois parágrafos na célula viram um, sem perder texto", async () => {
    const { editor, element } = await makeEditor("Texto.\n");
    try {
      pasteHtml(
        editor,
        "<table><tr><th>A</th></tr><tr><td><p>primeiro</p><p>segundo</p></td></tr></table>",
      );
      const cell = tableJson(editor).content[1]!.content[0]!;
      expect(cell.type).toBe("tableCell");
      expect(written(editor)).toContain("primeiro");
      expect(written(editor)).toContain("segundo");
    } finally {
      destroy({ editor, element });
    }
  });

  it("lista na célula vira texto corrido, sem perder texto", async () => {
    const { editor, element } = await makeEditor("Texto.\n");
    try {
      pasteHtml(
        editor,
        "<table><tr><th>A</th></tr><tr><td><ul><li>um</li><li>dois</li></ul></td></tr></table>",
      );
      expect(written(editor)).toContain("um");
      expect(written(editor)).toContain("dois");
    } finally {
      destroy({ editor, element });
    }
  });
});

describe("editor-table: comandos do menu", () => {
  const SOURCE = "| A | B |\n|---|---|\n| 1 | 2 |\n";
  const open = async () => makeEditor(SOURCE);

  it("insertDefaultTable insere 3x3 com cabeçalho e põe o cursor na primeira célula", async () => {
    const { editor, element } = await makeEditor("Texto.\n");
    try {
      expect(insertDefaultTable(editor)).toBe(true);
      expect(rowsOf(editor)).toEqual([
        ["tableHeader", "tableHeader", "tableHeader"],
        ["tableCell", "tableCell", "tableCell"],
        ["tableCell", "tableCell", "tableCell"],
      ]);
      expect(inTable(editor)).toBe(true);
      expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
    } finally {
      destroy({ editor, element });
    }
  });

  it("addRowBefore e addRowAfter inserem linha na posição", async () => {
    const { editor, element } = await open();
    try {
      placeInCell(editor, 2); // primeira célula de corpo
      expect(editor.commands.addRowBefore()).toBe(true);
      expect(tableJson(editor).content).toHaveLength(3);
      expect(editor.commands.addRowAfter()).toBe(true);
      expect(tableJson(editor).content).toHaveLength(4);
    } finally {
      destroy({ editor, element });
    }
  });

  it("addColumnBefore e addColumnAfter inserem coluna na posição", async () => {
    const { editor, element } = await open();
    try {
      placeInCell(editor, 0);
      expect(editor.commands.addColumnBefore()).toBe(true);
      expect(tableJson(editor).content[0]!.content).toHaveLength(3);
      expect(editor.commands.addColumnAfter()).toBe(true);
      expect(tableJson(editor).content[0]!.content).toHaveLength(4);
    } finally {
      destroy({ editor, element });
    }
  });

  it("alinhar muda a coluna inteira e grava no Markdown", async () => {
    const { editor, element } = await open();
    try {
      placeInCell(editor, 1); // coluna B
      expect(alignTableColumn(editor, "right")).toBe(true);
      const json = tableJson(editor);
      expect(json.content.every((row) => row.content[1]!.attrs.align === "right")).toBe(true);
      expect(written(editor)).toContain("---:");
      expect(alignTableColumn(editor, "center")).toBe(true);
      expect(written(editor)).toContain(":---:");
    } finally {
      destroy({ editor, element });
    }
  });

  it("deleteRow apaga a linha; deleteColumn apaga a coluna; deleteTable apaga a tabela", async () => {
    const { editor, element } = await open();
    try {
      placeInCell(editor, 2);
      expect(editor.commands.deleteRow()).toBe(true);
      expect(tableJson(editor).content).toHaveLength(1);
      expect(editor.commands.deleteColumn()).toBe(true);
      expect(tableJson(editor).content[0]!.content).toHaveLength(1);
      expect(editor.commands.deleteTable()).toBe(true);
      expect(editor.state.doc.toString()).not.toContain("table");
      expect(tableJson(editor)).toBeUndefined();
    } finally {
      destroy({ editor, element });
    }
  });

  it("addColumnAtEnd e addRowAtEnd acrescentam no fim", async () => {
    const { editor, element } = await open();
    try {
      placeInCell(editor, 0);
      expect(addColumnAtEnd(editor)).toBe(true);
      expect(tableJson(editor).content[0]!.content).toHaveLength(3);
      expect(addRowAtEnd(editor)).toBe(true);
      expect(tableJson(editor).content).toHaveLength(3);
    } finally {
      destroy({ editor, element });
    }
  });

  it("apagar a linha de cabeçalho faz a seguinte virar cabeçalho", async () => {
    const { editor, element } = await open();
    try {
      placeInCell(editor, 0);
      expect(editor.commands.deleteRow()).toBe(true);
      expect(rowsOf(editor)).toEqual([["tableHeader", "tableHeader"]]);
    } finally {
      destroy({ editor, element });
    }
  });
});

describe("editor-table: teclado", () => {
  const SOURCE = "| A | B |\n|---|---|\n| 1 | 2 |\n";

  it("Tab anda pelas células e na última cria uma linha", async () => {
    const { editor, element } = await makeEditor(SOURCE);
    try {
      placeInCell(editor, 0);
      keydown(editor, "Tab");
      expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
      expect(cellPositions(editor).length).toBeGreaterThan(0);
      placeInCell(editor, 3); // última célula
      keydown(editor, "Tab");
      expect(tableJson(editor).content).toHaveLength(3);
    } finally {
      destroy({ editor, element });
    }
  });

  it("Shift+Tab volta uma célula", async () => {
    const { editor, element } = await makeEditor(SOURCE);
    try {
      placeInCell(editor, 1);
      const before = editor.state.selection.from;
      keydown(editor, "Tab", true);
      expect(editor.state.selection.from).toBeLessThan(before);
    } finally {
      destroy({ editor, element });
    }
  });

  it("Enter desce para a célula de baixo e na última linha cria uma", async () => {
    const { editor, element } = await makeEditor(SOURCE);
    try {
      placeInCell(editor, 0);
      keydown(editor, "Enter");
      expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
      expect(editor.state.selection.from).toBeGreaterThan(cellPositions(editor)[0]!);
      placeInCell(editor, 2); // primeira linha de corpo
      keydown(editor, "Enter");
      expect(tableJson(editor).content).toHaveLength(3);
    } finally {
      destroy({ editor, element });
    }
  });

  it("Shift+Enter não cria parágrafo na célula", async () => {
    const { editor, element } = await makeEditor(SOURCE);
    try {
      placeInCell(editor, 0);
      keydown(editor, "Enter", true);
      const cell = editor.state.selection.$from.parent;
      expect(cell.type.name).toBe("paragraph");
      expect(editor.state.selection.$from.node(-1).childCount).toBe(1);
    } finally {
      destroy({ editor, element });
    }
  });

  it("Enter fica na mesma coluna, também na linha que ele cria", () =>
    withEditor(SOURCE, (editor) => {
      placeInCell(editor, 1);
      keydown(editor, "Enter");
      expect(cellText(editor)).toBe("2");
      keydown(editor, "Enter");
      editor.commands.insertContent("novo");
      expect(texts(editor)).toEqual([["A", "B"], ["1", "2"], ["", "novo"]]);
    }));

  it("setas no meio do texto não saem da célula", () =>
    withEditor("Antes.\n\n| palavra | outra |\n|---|---|\n\nDepois.\n", (editor) => {
      for (const [index, key] of [[0, "ArrowLeft"], [1, "ArrowRight"]] as const) {
        placeInCell(editor, index);
        const at = editor.state.selection.from + 3;
        editor.commands.setTextSelection(at);
        keydown(editor, key);
        // No jsdom o navegador não move o cursor: basta o editor não o tirar dali.
        expect(editor.state.selection.from).toBe(at);
      }
    }));
});
