import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";

import {
  applySlashPick,
  filterSlashBlocks,
  isSlashBlockContext,
  normalizeSearch,
  slashBlocks,
  slashHintExtension,
  type SlashBlockId,
} from "~/lib/editor-blocks";
import { linksAsText, tiptapMentionAdapter, wikilinkExtension } from "~/lib/editor-mention";
import { tableExtensions } from "~/lib/editor-table";
import { taskExtensions } from "~/lib/editor-tasks";
import { fitsVisual, restoreWikilinks } from "~/lib/visual-fit";

// O jsdom não tem `getClientRects` no `Range`: o desfazer rola até a
// seleção e chama o método no trecho do cursor.
Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};

function makeEditor(content: string, hint = false): { editor: Editor; element: HTMLDivElement } {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, wikilinkExtension({ project: "alpha", workspace: "default" }), ...(hint ? [slashHintExtension()] : []), ...taskExtensions, ...tableExtensions],
  });
  return { editor, element };
}

function destroy(made: { editor: Editor; element: HTMLDivElement }) {
  made.editor.destroy();
  made.element.remove();
}

function written(editor: Editor): string {
  return restoreWikilinks(editor.markdown!.serialize(linksAsText(editor.getJSON()))).trim();
}

/** Digita `/consulta` no começo do bloco e deixa o cursor depois dela. */
function typeSlash(editor: Editor, query: string): { end: number; start: number } {
  editor.view.dom.focus();
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)));
  editor.view.dispatch(editor.state.tr.insertText(`/${query}`));
  return { end: editor.state.selection.from, start: 1 };
}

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

afterEach(() => {
  document.body.innerHTML = "";
});

describe("editor-blocks: filtro", () => {
  it("lista as onze opções na ordem do menu", () => {
    expect(slashBlocks().map((block) => block.id)).toEqual([
      "text",
      "h1",
      "h2",
      "h3",
      "bulletList",
      "orderedList",
      "taskList",
      "blockquote",
      "codeBlock",
      "table",
      "horizontalRule",
    ]);
  });

  it("apelidos todo, tarefa e checkbox encontram a lista de tarefas", () => {
    for (const alias of ["todo", "tarefa", "checkbox"]) {
      expect(filterSlashBlocks(alias).map((block) => block.id)).toEqual(["taskList"]);
    }
  });

  it("filtra por parte do nome, sem maiúsculas nem acentos", () => {
    const pt = [
      { aliases: [], id: "text" as SlashBlockId, label: "Texto", value: "text" as SlashBlockId },
      { aliases: ["h2"], id: "h2" as SlashBlockId, label: "Título 2", value: "h2" as SlashBlockId },
      { aliases: [], id: "codeBlock" as SlashBlockId, label: "Código", value: "codeBlock" as SlashBlockId },
    ];
    expect(filterSlashBlocks("titulo", pt).map((block) => block.id)).toEqual(["h2"]);
    expect(filterSlashBlocks("TITULO", pt).map((block) => block.id)).toEqual(["h2"]);
    expect(filterSlashBlocks("codigo", pt).map((block) => block.id)).toEqual(["codeBlock"]);
    expect(filterSlashBlocks("código", pt).map((block) => block.id)).toEqual(["codeBlock"]);
    expect(normalizeSearch("Título")).toBe("titulo");
  });

  it("apelidos h1, h2 e h3 encontram os títulos", () => {
    expect(filterSlashBlocks("h2").map((block) => block.id)).toEqual(["h2"]);
    expect(filterSlashBlocks("h").map((block) => block.id)).toEqual(["h1", "h2", "h3", "taskList"]);
  });

  it("consulta vazia devolve tudo e sem resultado devolve nada", () => {
    expect(filterSlashBlocks("")).toHaveLength(11);
    expect(filterSlashBlocks("zzzz")).toEqual([]);
  });
});

describe("editor-blocks: aplicar", () => {
  it.each([
    ["text", ""],
    ["bulletList", "-"],
    ["orderedList", "1."],
    ["taskList", "- [ ]"],
    ["blockquote", ">"],
    ["codeBlock", "```\n\n```"],
    ["horizontalRule", "---"],
  ] as Array<[SlashBlockId, string]>)("em bloco vazio, %s grava o Markdown esperado e cabe no visual", (id, expected) => {
    const made = makeEditor("");
    try {
      const match = typeSlash(made.editor, "");
      expect(applySlashPick(made.editor, match, id)).toBe(true);
      expect(written(made.editor)).toBe(expected);
      expect(fitsVisual(expected, written(made.editor))).toBe(true);
    } finally {
      destroy(made);
    }
  });

  // O serializador do TipTap não grava título vazio (volta `""`); o bloco
  // existe no documento, e com texto o Markdown é o esperado.
  it.each([
    ["h1", 1],
    ["h2", 2],
    ["h3", 3],
  ] as Array<[SlashBlockId, number]>)(
    "em bloco vazio, %s vira título de nível %i no documento",
    (id, level) => {
      const made = makeEditor("");
      try {
        const match = typeSlash(made.editor, "");
        expect(applySlashPick(made.editor, match, id)).toBe(true);
        expect(made.editor.state.doc.child(0).type.name).toBe("heading");
        expect(made.editor.state.doc.child(0).attrs.level).toBe(level);
        // O Markdown esperado com texto é conferido no teste "mantém o
        // texto que já havia no bloco"; o vazio não tem texto para gravar.
        expect(written(made.editor)).toBe("");
      } finally {
        destroy(made);
      }
    },
  );

  it("em bloco vazio, tabela grava 3 por 3 com cabeçalho e cursor na primeira célula", () => {
    const made = makeEditor("");
    try {
      const match = typeSlash(made.editor, "tab");
      expect(applySlashPick(made.editor, match, "table")).toBe(true);
      expect(tableRows(written(made.editor))).toEqual([" |  | ", "--- | --- | ---", " |  | ", " |  | "]);
      expect(written(made.editor)).toMatch(/^\|.*\|.*\|.*\|$/m);
      expect(made.editor.state.selection.$from.parent.type.name).toBe("paragraph");
      expect(made.editor.state.selection.$from.node(-1).type.name).toBe("tableHeader");
    } finally {
      destroy(made);
    }
  });

  it.each([
    ["text", "depois"],
    ["h1", "# depois"],
    ["h2", "## depois"],
    ["h3", "### depois"],
    ["bulletList", "- depois"],
    ["orderedList", "1. depois"],
    ["taskList", "- [ ] depois"],
    ["blockquote", "> depois"],
    ["codeBlock", "```\ndepois\n```"],
    ["horizontalRule", "---\n\ndepois"],
  ] as Array<[SlashBlockId, string]>)("mantém o texto que já havia no bloco: %s", (id, expected) => {
    const made = makeEditor("depois");
    try {
      const match = typeSlash(made.editor, "x");
      expect(applySlashPick(made.editor, match, id)).toBe(true);
      expect(written(made.editor)).toBe(expected);
      expect(fitsVisual(expected, written(made.editor))).toBe(true);
    } finally {
      destroy(made);
    }
  });

  it("na tabela com texto, o texto fica no parágrafo e a tabela entra depois", () => {
    const made = makeEditor("depois");
    try {
      const match = typeSlash(made.editor, "tab");
      expect(applySlashPick(made.editor, match, "table")).toBe(true);
      expect(written(made.editor).startsWith("depois")).toBe(true);
      expect(tableRows(written(made.editor))).toHaveLength(4);
      expect(made.editor.state.selection.$from.node(-1).type.name).toBe("tableHeader");
    } finally {
      destroy(made);
    }
  });

  it.each([
    ["codeBlock", "```\nver [[a.md|A]] já\n```"],
    ["h2", "## ver [[a.md|A]] já"],
    ["bulletList", "- ver [[a.md|A]] já"],
  ] as Array<[SlashBlockId, string]>)("%s mantém um link que já estava no bloco", (id, expected) => {
    const made = makeEditor("ver [[a.md|A]] já");
    try {
      applySlashPick(made.editor, typeSlash(made.editor, "x"), id);
      expect(written(made.editor)).toBe(expected);
    } finally {
      destroy(made);
    }
  });

  it("dentro de citação, vira título sem criar outra citação", () => {
    const made = makeEditor("> depois");
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 2)));
      made.editor.view.dispatch(made.editor.state.tr.insertText("/h2"));
      const match = { end: made.editor.state.selection.from, start: 2 };
      expect(applySlashPick(made.editor, match, "h2")).toBe(true);
      expect(written(made.editor)).toBe("> ## depois");
    } finally {
      destroy(made);
    }
  });

  it("tarefa pelo / vira taskItem desmarcado, com caixa no documento", () => {
    const made = makeEditor("");
    try {
      const match = typeSlash(made.editor, "tarefa");
      expect(applySlashPick(made.editor, match, "taskList")).toBe(true);
      expect(made.editor.state.doc.child(0).type.name).toBe("taskList");
      expect(made.editor.state.doc.child(0).child(0).attrs.checked).toBe(false);
      expect(made.editor.state.doc.child(0).child(0).type.name).toBe("taskItem");
      expect(written(made.editor)).toBe("- [ ]");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("/tarefa");
    } finally {
      destroy(made);
    }
  });

  it("escolher é um passo só: um desfazer devolve o que foi digitado", () => {
    const made = makeEditor("");
    try {
      const match = typeSlash(made.editor, "h2");
      applySlashPick(made.editor, match, "h2");
      expect(made.editor.state.doc.child(0).type.name).toBe("heading");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("/h2");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-blocks: onde abre", () => {
  const context = (content: string, pos: number) => {
    const made = makeEditor(content);
    made.editor.view.dom.focus();
    made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, pos)));
    return made;
  };

  it("abre em parágrafo, título e dentro de citação", () => {
    for (const [content, pos] of [
      ["", 1],
      ["# Título", 3],
      ["> texto", 2],
    ] as const) {
      const made = context(content, pos);
      try {
        expect(isSlashBlockContext(made.editor.state)).toBe(true);
        made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.atStart(made.editor.state.doc)).insertText("/"));
        expect(tiptapMentionAdapter(() => made.editor, isSlashBlockContext).textBefore(20)!.text).toBe("\n/");
      } finally {
        destroy(made);
      }
    }
  });

  it("não abre em lista, célula, código nem em código inline", () => {
    const cases: Array<[string, number]> = [
      ["- item", 3],
      ["| A |\n|---|\n| 1 |", 12],
      ["```\ncode\n```", 5],
      ["Use `abc` aqui.", 8],
    ];
    for (const [content, pos] of cases) {
      const made = context(content, pos);
      try {
        made.editor.view.dispatch(made.editor.state.tr.insertText("/"));
        // Em código nada é lido; em lista e célula, o começo não lê como `/`.
        expect(tiptapMentionAdapter(() => made.editor, isSlashBlockContext).textBefore(20)?.text ?? "").not.toContain("\n/");
      } finally {
        destroy(made);
      }
    }
  });

  it("o adaptador de barra não lê texto dentro de código", () => {
    const made = makeEditor("Use `a/b` aqui.");
    try {
      made.editor.view.dom.focus();
      let pos = -1;
      made.editor.state.doc.descendants((node, at) => {
        if (pos === -1 && node.isText && node.marks.some((mark) => mark.type.name === "code")) {
          pos = at + 1 + node.text!.indexOf("/") + 1;
        }
        return pos === -1;
      });
      expect(pos).not.toBe(-1);
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, pos)));
      expect(tiptapMentionAdapter(() => made.editor, isSlashBlockContext).textBefore(20)).toBeNull();
    } finally {
      destroy(made);
    }
  });
});

describe("editor-blocks: dica", () => {
  const hinted = (made: { element: HTMLDivElement }) => made.element.querySelector("[data-slash-hint]");

  it("aparece só no parágrafo vazio com o cursor, e não entra no texto gravado", () => {
    const made = makeEditor("", true);
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 1)));
      expect(hinted(made)).not.toBeNull();
      expect(hinted(made)!.getAttribute("data-slash-hint")).toBeTruthy();
      expect(written(made.editor)).toBe("");
      made.editor.view.dispatch(made.editor.state.tr.insertText("x"));
      expect(hinted(made)).toBeNull();
    } finally {
      destroy(made);
    }
  });

  it("não aparece em título, lista ou citação, nem no visual travado", () => {
    for (const [content, pos] of [
      ["# Título", 2],
      ["- item", 3],
      ["> texto", 2],
    ] as const) {
      const made = makeEditor(content, true);
      try {
        made.editor.view.dom.focus();
        made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, pos)));
        expect(hinted(made), content).toBeNull();
      } finally {
        destroy(made);
      }
    }
    const made = makeEditor("", true);
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 1)));
      expect(hinted(made)).not.toBeNull();
      made.editor.setEditable(false);
      expect(hinted(made)).toBeNull();
      made.editor.setEditable(true);
      expect(hinted(made)).not.toBeNull();
    } finally {
      destroy(made);
    }
  });
});
