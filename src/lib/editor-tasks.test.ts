import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";

import { taskExtensions, toggleTaskListAtCursor } from "~/lib/editor-tasks";
import { linksAsText, wikilinkExtension } from "~/lib/editor-mention";
import { tableExtensions } from "~/lib/editor-table";
import { fitsVisual, restoreWikilinks } from "~/lib/visual-fit";

// O jsdom não tem `getClientRects` no `Range`: o desfazer rola até a
// seleção e chama o método no trecho do cursor.
Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};

const env = { project: "beta", workspace: "default" };

function makeEditor(content: string): { editor: Editor; element: HTMLDivElement } {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [
      StarterKit,
      Markdown,
      wikilinkExtension({ project: "beta", workspace: "default" }),
      ...taskExtensions,
      ...tableExtensions,
    ],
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

/** Digita o espaço final que dispara a regra de entrada, como o `handleTextInput` do ProseMirror faz. */
function typeSpace(editor: Editor): boolean {
  const from = editor.state.selection.from;
  return (
    editor.view.someProp("handleTextInput", (f) =>
      f(editor.view, from, from, " ", () => editor.state.tr.insertText(" ", from)),
    ) ?? false
  );
}

function key(editor: Editor, name: string, shift = false) {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name, shiftKey: shift }),
  );
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("editor-tasks: ida e volta", () => {
  it.each([
    ["- [ ] um", "- [ ] um", true],
    ["- [x] um", "- [x] um", true],
    ["- [X] um", "- [x] um", true],
    ["- [ ] um\n- [x] dois\n  - [ ] aninhado", "- [ ] um\n- [x] dois\n  - [ ] aninhado", true],
    ["- um\n- [ ] dois", "- um\n\n- [ ] dois", true],
    ["- [ ] **negrito** `código` [link](https://exemplo.test) [[a]]", "- [ ] **negrito** `código` [link](https://exemplo.test) [[a]]", true],
    ["- [ ] um\n\n  segundo parágrafo", "- [ ] um\n\n  segundo parágrafo", true],
    ["> - [ ] dentro", "> - [ ] dentro", true],
  ])("%s grava %s e cabe no visual", (source, expected, fits) => {
    const made = makeEditor(source);
    try {
      expect(written(made.editor)).toBe(expected);
      expect(fitsVisual(source, written(made.editor), env)).toBe(fits);
    } finally {
      destroy(made);
    }
  });

  it("lista numerada com `[ ]` volta escapado e deixa de caber", () => {
    const made = makeEditor("1. [ ] um");
    try {
      expect(written(made.editor)).toBe("1. \\[ \\] um");
      expect(fitsVisual("1. [ ] um", written(made.editor), env)).toBe(false);
    } finally {
      destroy(made);
    }
  });

  it("tarefa vazia sem texto volta como tarefa vazia e cabe", () => {
    for (const source of ["- [ ]", "- [x]", "- [ ] um\n- [ ]\n- [ ] dois"]) {
      const made = makeEditor(source);
      try {
        const out = written(made.editor);
        expect(out, source).toMatch(/^- \[[ x]\]/m);
        expect(out, source).not.toContain("\\[ \\]");
        expect(fitsVisual(source, out, env), source).toBe(true);
      } finally {
        destroy(made);
      }
    }
  });

  it("tarefa vazia criada no visual, salva e reaberta, volta como tarefa vazia", () => {
    const made = makeEditor("");
    try {
      made.editor.commands.toggleTaskList();
      const first = written(made.editor);
      expect(first).toContain("- [ ]");
      const reopened = makeEditor(first);
      try {
        expect(reopened.editor.state.doc.child(0).type.name).toBe("taskList");
        expect(written(reopened.editor)).toBe(first.trim());
        const checkbox = reopened.element.querySelector('input[type="checkbox"]');
        expect(checkbox).not.toBeNull();
      } finally {
        destroy(reopened);
      }
    } finally {
      destroy(made);
    }
  });
});

describe("editor-tasks: criar digitando", () => {
  it("`[ ] ` e `[x] ` no parágrafo viram tarefa", () => {
    for (const [typed, expected] of [
      ["[ ]", "- [ ]"],
      ["[x]", "- [x]"],
    ] as const) {
      const made = makeEditor("");
      try {
        made.editor.view.dom.focus();
        made.editor.view.dispatch(made.editor.state.tr.insertText(typed));
        expect(typeSpace(made.editor)).toBe(true);
        expect(written(made.editor)).toBe(expected);
      } finally {
        destroy(made);
      }
    }
  });

  it("`[X] ` maiúsculo no parágrafo vira tarefa feita", () => {
    const made = makeEditor("");
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.insertText("[X]"));
      expect(typeSpace(made.editor)).toBe(true);
      expect(written(made.editor)).toBe("- [x]");
    } finally {
      destroy(made);
    }
  });

  it("`- [ ] ` vira tarefa, sem lista dentro de lista", () => {
    const made = makeEditor("");
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.insertText("-"));
      expect(typeSpace(made.editor)).toBe(true); // `- ` vira lista comum
      expect(made.editor.state.doc.child(0).type.name).toBe("bulletList");
      made.editor.view.dispatch(made.editor.state.tr.insertText("[ ]"));
      expect(typeSpace(made.editor)).toBe(true);
      expect(written(made.editor)).toBe("- [ ]");
      expect(made.editor.state.doc.child(0).type.name).toBe("taskList");
    } finally {
      destroy(made);
    }
  });

  it("`- [ ] ` no meio de uma lista de três itens vira só esse item", () => {
    const made = makeEditor("- um\n- dois\n- três");
    try {
      // Fim de "um": Enter abre um item vazio e o `[ ] ` converte só ele;
      // os outros ficam de lista comum.
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 5)));
      key(made.editor, "Enter");
      made.editor.view.dispatch(made.editor.state.tr.insertText("[ ]"));
      expect(typeSpace(made.editor)).toBe(true);
      expect(written(made.editor)).toBe("- um\n\n- [ ] \n\n- dois\n- três");
      expect(made.editor.state.doc.child(0).type.name).toBe("bulletList");
      expect(made.editor.state.doc.child(1).type.name).toBe("taskList");
      expect(made.editor.state.doc.child(2).type.name).toBe("bulletList");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-tasks: editar", () => {
  it("Enter cria outra tarefa desmarcada e Enter na vazia sai da lista", () => {
    const made = makeEditor("- [ ] um\n- [ ] dois");
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 5)));
      key(made.editor, "Enter");
      expect(written(made.editor)).toBe("- [ ] um\n- [ ] \n- [ ] dois");
      const empty = makeEditor("- [ ] ");
      try {
        empty.editor.view.dom.focus();
        empty.editor.view.dispatch(empty.editor.state.tr.setSelection(TextSelection.create(empty.editor.state.doc, 3)));
        key(empty.editor, "Enter");
        expect(empty.editor.state.doc.child(0).type.name).toBe("paragraph");
      } finally {
        destroy(empty);
      }
    } finally {
      destroy(made);
    }
  });

  it("Tab aninha e Shift+Tab desaninha", () => {
    const made = makeEditor("- [ ] um\n- [ ] dois");
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 11)));
      key(made.editor, "Tab");
      expect(written(made.editor)).toBe("- [ ] um\n  - [ ] dois");
      key(made.editor, "Tab", true);
      expect(written(made.editor)).toBe("- [ ] um\n- [ ] dois");
    } finally {
      destroy(made);
    }
  });

  it("duas marcações seguidas são dois passos do desfazer", () => {
    const made = makeEditor("- [ ] um\n- [ ] dois");
    try {
      for (const input of made.element.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')) {
        input.checked = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      expect(written(made.editor)).toBe("- [x] um\n- [x] dois");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("- [x] um\n- [ ] dois");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("- [ ] um\n- [ ] dois");
    } finally {
      destroy(made);
    }
  });

  it("`[ ] ` no segundo parágrafo de um item não toca no primeiro", () => {
    for (const [source, pos, expected] of [
      ["- um\n\n  segundo", 7, "- um\n  - [ ] segundo"],
      ["- um\n- dois\n\n  segundo\n- três", 15, "- um\n- dois\n  - [ ] segundo\n- três"],
    ] as const) {
      const made = makeEditor(source);
      try {
        expect(made.editor.state.doc.resolve(pos).parent.textContent).toBe("segundo");
        expect(made.editor.state.doc.resolve(pos).parentOffset).toBe(0);
        made.editor.view.dispatch(made.editor.state.tr.insertText("[ ]", pos));
        made.editor.commands.setTextSelection(pos + 3);
        typeSpace(made.editor);
        expect(written(made.editor)).toBe(expected);
      } finally {
        destroy(made);
      }
    }
  });

  it("`[ ] ` dentro do texto de uma tarefa é texto", () => {
    const made = makeEditor("- [ ] um");
    try {
      made.editor.view.dispatch(made.editor.state.tr.insertText("[ ]", 3));
      made.editor.commands.setTextSelection(6);
      expect(typeSpace(made.editor)).toBe(false);
      expect(written(made.editor)).toBe("- [ ] \\[ \\]um");
    } finally {
      destroy(made);
    }
  });

  it("clicar na caixa marca e desmarca, num passo do desfazer", () => {
    const made = makeEditor("- [ ] um");
    try {
      const input = made.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      input.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      expect(written(made.editor)).toBe("- [x] um");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("- [ ] um");
      input.checked = false;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      expect(written(made.editor)).toBe("- [ ] um");
    } finally {
      destroy(made);
    }
  });

  it("caixa alcançável por teclado e com nome acessível no idioma da tela", () => {
    const made = makeEditor("- [ ] comprar leite");
    try {
      const input = made.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      expect(input.tabIndex).toBeGreaterThanOrEqual(0);
      input.focus();
      expect(document.activeElement).toBe(input);
      expect(input.getAttribute("aria-label")).toContain("comprar leite");
      const empty = makeEditor("- [ ] ");
      try {
        const emptyInput = empty.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        expect(emptyInput.getAttribute("aria-label")).toBeTruthy();
      } finally {
        destroy(empty);
      }
      const nested = makeEditor("- [ ] \n  - aninhado");
      try {
        const nestedInput = nested.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
        expect(nestedInput.getAttribute("aria-label")).toContain("aninhado");
      } finally {
        destroy(nested);
      }
    } finally {
      destroy(made);
    }
  });

  it("toggleTaskListAtCursor cria tarefa no parágrafo e recusa dentro de célula", () => {
    const made = makeEditor("Texto.");
    try {
      made.editor.view.dom.focus();
      expect(toggleTaskListAtCursor(made.editor)).toBe(true);
      expect(written(made.editor)).toContain("- [ ]");
    } finally {
      destroy(made);
    }
    const table = makeEditor("| A |\n|---|\n| 1 |");
    try {
      let cellPos = -1;
      table.editor.state.doc.descendants((node, pos) => {
        if (cellPos === -1 && (node.type.name === "tableCell" || node.type.name === "tableHeader")) {
          cellPos = pos + 2;
        }
        return cellPos === -1;
      });
      table.editor.view.dom.focus();
      table.editor.view.dispatch(table.editor.state.tr.setSelection(TextSelection.create(table.editor.state.doc, cellPos)));
      const before = written(table.editor);
      expect(toggleTaskListAtCursor(table.editor)).toBe(false);
      expect(written(table.editor)).toBe(before);
      expect(table.editor.state.doc.child(0).type.name).toBe("table");
    } finally {
      destroy(table);
    }
  });

  it("visual travado: a caixa não muda nada", () => {
    const made = makeEditor("- [ ] um");
    try {
      made.editor.setEditable(false);
      const input = made.element.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
      input.checked = true;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      expect(input.checked).toBe(false);
      expect(written(made.editor)).toBe("- [ ] um");
    } finally {
      destroy(made);
    }
  });
});

