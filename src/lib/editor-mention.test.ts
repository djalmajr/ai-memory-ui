import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it, vi } from "vitest";

import { tableExtensions } from "~/lib/editor-table";
import {
  buildWikilinkTarget,
  filterMentionPages,
  insertWikilinkPick,
  tiptapMentionAdapter,
  wikilinkAttrsFor,
  wikilinkExtension,
  wikilinkForMention,
  type MentionEnv,
} from "~/lib/editor-mention";
import { restoreWikilinks } from "~/lib/visual-fit";
import type { MentionChoice } from "~/lib/assistant-mentions";

// O jsdom não tem `getClientRects` no `Range`: o desfazer rola até a
// seleção e chama o método no trecho do cursor.
Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};

const env = { pagePath: "notes/page.md", project: "alpha", workspace: "default" };

function makeEditor(content: string, extensionEnv: MentionEnv = env): { editor: Editor; element: HTMLDivElement } {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, wikilinkExtension(extensionEnv), ...tableExtensions],
  });
  return { editor, element };
}

function written(editor: Editor): string {
  return restoreWikilinks(editor.getMarkdown()).trim();
}

function destroy({ editor, element }: { editor: Editor; element: HTMLDivElement }) {
  editor.destroy();
  element.remove();
}

function hasWikilink(editor: Editor): boolean {
  let found = false;
  editor.state.doc.descendants((node) => {
    if (node.type.name === "wikilink") found = true;
    return !found;
  });
  return found;
}

function placeAfterWikilink(editor: Editor): number {
  let pos = -1;
  editor.state.doc.descendants((node, at) => {
    if (node.type.name === "wikilink") pos = at + 1;
    return pos === -1;
  });
  if (pos === -1) throw new Error("sem wikilink no documento");
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
  return pos;
}

const choice = (workspace: string, project: string, path: string, label = "Título"): MentionChoice => ({
  detail: `${workspace}/${project}`,
  label,
  mention: { label, path, project, workspace },
  value: JSON.stringify([workspace, project, path]),
});

afterEach(() => vi.restoreAllMocks());

describe("editor-mention: ida e volta", () => {
  it.each([
    "[[a.md]]",
    "[[a.md|b]]",
    "[[alpha:a.md]]",
    "[[default/alpha:a.md|b]]",
    "[[a_b/c.md]]",
  ])("%s volta igual e vira nó", (source) => {
    const made = makeEditor(`Veja ${source} agora.`);
    try {
      expect(written(made.editor)).toBe(`Veja ${source} agora.`);
      expect(hasWikilink(made.editor)).toBe(true);
    } finally {
      destroy(made);
    }
  });

  it("em título, lista e negrito", () => {
    const made = makeEditor("# Título [[a.md|rótulo]]\n\n- item [[b.md]]\n\n**[[c.md|negrito]]**\n");
    try {
      const out = written(made.editor);
      expect(out).toContain("# Título [[a.md|rótulo]]");
      expect(out).toContain("- item [[b.md]]");
      // O MarkdownManager aplica marcas só em nós de texto: o negrito em
      // volta do nó some na leitura, mas o link volta — e o encaixe do
      // visual então trava a página em vez de perder o negrito.
      expect(out).toContain("[[c.md|negrito]]");
      expect(hasWikilink(made.editor)).toBe(true);
    } finally {
      destroy(made);
    }
  });

  it("em célula de tabela, [[a.md\\|rótulo]] volta igual", () => {
    const made = makeEditor("| A |\n|---|\n| [[notes/a.md\\|rótulo]] |\n");
    try {
      expect(written(made.editor)).toContain("[[notes/a.md\\|rótulo]]");
      expect(hasWikilink(made.editor)).toBe(true);
    } finally {
      destroy(made);
    }
  });

  it("em código fica texto, no trecho e no bloco", () => {
    const made = makeEditor("Use `[[a.md]]` aqui.\n\n```\n[[b.md]]\n```\n");
    try {
      expect(written(made.editor)).toContain("`[[a.md]]`");
      expect(written(made.editor)).toContain("[[b.md]]");
      expect(hasWikilink(made.editor)).toBe(false);
    } finally {
      destroy(made);
    }
  });

  it("o que não resolve continua texto comum", () => {
    const made = makeEditor("Veja [[https://exemplo.test]] e [[../fora.md]].");
    try {
      expect(written(made.editor)).toContain("[[https://exemplo.test]]");
      expect(written(made.editor)).toContain("[[../fora.md]]");
      expect(hasWikilink(made.editor)).toBe(false);
    } finally {
      destroy(made);
    }
  });

  it("sem workspace e projeto, [[…]] continua texto", () => {
    const made = makeEditor("Veja [[a.md]].", { project: "alpha" });
    try {
      expect(written(made.editor)).toBe("Veja [[a.md]].");
      expect(hasWikilink(made.editor)).toBe(false);
    } finally {
      destroy(made);
    }
  });
});

describe("editor-mention: alvo e rótulo", () => {
  it("o alvo certo para mesmo projeto, outro projeto, outro workspace e projeto com /", () => {
    expect(buildWikilinkTarget({ path: "notes/a.md", project: "alpha", workspace: "default" }, env)).toBe("notes/a.md");
    expect(buildWikilinkTarget({ path: "notes/a.md", project: "beta", workspace: "default" }, env)).toBe("beta:notes/a.md");
    expect(buildWikilinkTarget({ path: "notes/a.md", project: "beta", workspace: "other" }, env)).toBe("other/beta:notes/a.md");
    expect(buildWikilinkTarget({ path: "notes/a.md", project: "app/web", workspace: "default" }, env)).toBe("default/app/web:notes/a.md");
  });

  it("grava com o título, e sem rótulo quando ele não cabe", () => {
    const mention = { label: "Preços do mês", path: "notes/precos.md", project: "alpha", workspace: "default" };
    expect(wikilinkForMention(mention, env)).toBe("[[notes/precos.md|Preços do mês]]");
    for (const label of ["Com | separador", "Com ] colchete", "Com [ colchete", "Com\nquebra", "notes/precos.md", ""]) {
      expect(wikilinkForMention({ ...mention, label }, env)).toBe("[[notes/precos.md]]");
    }
    expect(wikilinkForMention({ ...mention, project: "beta" }, env)).toBe("[[beta:notes/precos.md|Preços do mês]]");
  });

  it("só entra na lista a página que o link alcança, sem a própria página", () => {
    const pages = [
      choice("default", "alpha", "notes/a.md", "A"),
      choice("default", "alpha", "notes/page.md", "A própria"),
      choice("default", "beta", "notes/b.md", "B"),
      choice("default", "alpha", "../fora.md", "Fora"),
      choice("other", "gamma", "notes/g.md", "G"),
    ];
    expect(filterMentionPages(pages, env).map(({ mention }) => mention.path)).toEqual(["notes/a.md", "notes/b.md", "notes/g.md"]);
  });

  it("wikilinkAttrsFor mostra o rótulo ou o alvo", () => {
    expect(wikilinkAttrsFor("notes/a.md|rótulo", env)?.label).toBe("rótulo");
    expect(wikilinkAttrsFor("beta:notes/a.md", env)?.label).toBe("beta:notes/a.md");
    expect(wikilinkAttrsFor("https://exemplo.test", env)).toBeNull();
  });
});

describe("editor-mention: escolher e apagar", () => {
  it("escolher insere o nó com espaço depois, e desfazer tira", () => {
    const made = makeEditor("Texto @pre");
    try {
      editorFocus(made.editor);
      const attrs = wikilinkAttrsFor("notes/precos.md", env)!;
      insertWikilinkPick(made.editor, { end: 10, start: 6 }, attrs);
      expect(written(made.editor)).toBe("Texto [[notes/precos.md]]");
      expect(hasWikilink(made.editor)).toBe(true);
      // O espaço entra depois do nó e o cursor fica depois dele.
      expect(made.editor.state.selection.from).toBe(made.editor.state.doc.content.size - 1);
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("Texto @pre");
    } finally {
      destroy(made);
    }
  });

  it("Backspace encostado no link o apaga inteiro, e desfazer devolve", () => {
    const made = makeEditor("Veja [[a.md|rótulo]] agora.");
    try {
      placeAfterWikilink(made.editor);
      made.editor.view.dom.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }),
      );
      expect(hasWikilink(made.editor)).toBe(false);
      expect(written(made.editor)).toBe("Veja  agora.");
      made.editor.commands.undo();
      expect(hasWikilink(made.editor)).toBe(true);
    } finally {
      destroy(made);
    }
  });

  it("clique no link seleciona sem sair; Cmd+clique abre em outra aba", () => {
    const made = makeEditor("Veja [[notes/a.md|rótulo]] agora.");
    try {
      const link = made.editor.view.dom.querySelector<HTMLAnchorElement>("a.wikilink")!;
      expect(link.textContent).toBe("rótulo");
      expect(link.title).toBe("notes/a.md");
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      expect(made.editor.state.selection.from).toBe(6);
      const opened = vi.spyOn(window, "open").mockReturnValue(null);
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, metaKey: true }));
      expect(opened).toHaveBeenCalledWith(expect.stringContaining("/s/default/alpha/pages/notes/a.md"), "_blank", "noopener");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-mention: adaptador", () => {
  it("textBefore não lê dentro de código", () => {
    const made = makeEditor("Use `a@b` texto.");
    try {
      made.editor.view.dom.focus();
      const adapter = tiptapMentionAdapter(() => made.editor);
      // Cursor depois do "@" dentro do trecho de código.
      let pos = -1;
      made.editor.state.doc.descendants((node, at) => {
        if (pos === -1 && node.isText && node.text!.includes("@")) pos = at + 1 + node.text!.indexOf("@") + 1;
        return pos === -1;
      });
      expect(pos).not.toBe(-1);
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, pos)));
      expect(adapter.textBefore(20)).toBeNull();
    } finally {
      destroy(made);
    }
  });
});

function editorFocus(editor: Editor) {
  editor.view.dom.focus();
}
