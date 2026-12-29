import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { describe, expect, it } from "vitest";

import {
  applyLink,
  computeSelectionBarPosition,
  existingLinkHref,
  isSelectionBarVisible,
  normalizeLinkHref,
  removeLink,
  selectionFormats,
  toggleFormat,
} from "~/lib/editor-format";
import { linksAsText, wikilinkExtension } from "~/lib/editor-mention";
import { tableExtensions } from "~/lib/editor-table";
import { fitsVisual, restoreWikilinks } from "~/lib/visual-fit";

const env = { pagePath: "notes/page.md", project: "beta", workspace: "default" };

function mount(source: string) {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content: source,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, wikilinkExtension(env), ...tableExtensions],
  });
  // O nó `[[link]]` nasce na primeira transação (appendTransaction), como no
  // MarkdownEditor, que despacha uma ao criar.
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 1)));
  return { editor, element };
}

function serialize(editor: Editor): string {
  return restoreWikilinks(editor.markdown!.serialize(linksAsText(editor.getJSON())));
}

function close({ editor, element }: ReturnType<typeof mount>): void {
  editor.destroy();
  element.remove();
}

/** Posição do primeiro texto igual a `needle`. */
function textPos(editor: Editor, needle: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0 || !node.isText || !node.text) return true;
    const at = node.text.indexOf(needle);
    if (at >= 0) found = pos + at;
    return true;
  });
  if (found < 0) throw new Error(`texto não encontrado: ${needle}`);
  return found;
}

function select(editor: Editor, needle: string): void {
  const from = textPos(editor, needle);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, from + needle.length)));
}

function selectRange(editor: Editor, from: number, to: number): void {
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from, to)));
}

function nodePos(editor: Editor, type: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === type) found = pos;
    return true;
  });
  if (found < 0) throw new Error(`nó não encontrado: ${type}`);
  return found;
}

function write(source: string, action: (editor: Editor) => void): string {
  const mounted = mount(source);
  try {
    action(mounted.editor);
    return serialize(mounted.editor);
  } finally {
    close(mounted);
  }
}

function fits(source: string, written: string): boolean {
  return fitsVisual(source, written, env);
}

describe("editor-format: normalizeLinkHref", () => {
  it.each([
    ["https://exemplo.com", "https://exemplo.com"],
    ["http://exemplo.com/a", "http://exemplo.com/a"],
    ["mailto:alguem@exemplo.com", "mailto:alguem@exemplo.com"],
    ["./outra.md", "./outra.md"],
    ["../outra.md", "../outra.md"],
    ["/raiz/outra.md", "/raiz/outra.md"],
    ["#âncora", "#âncora"],
    ["notes/outra.md", "notes/outra.md"],
    ["beta:notes/outra.md", "beta:notes/outra.md"],
    ["exemplo.com", "https://exemplo.com"],
    ["exemplo.com/caminho?x=1", "https://exemplo.com/caminho?x=1"],
    ["www.exemplo.com", "https://www.exemplo.com"],
    ["exemplo.com:8080/a", "https://exemplo.com:8080/a"],
    ["  https://exemplo.com  ", "https://exemplo.com"],
  ])("aceita %j", (raw, expected) => {
    expect(normalizeLinkHref(raw)).toBe(expected);
  });

  it.each(["javascript:alert(1)", "data:text/html,<b>x</b>", "vbscript:msgbox(1)", "ftp://exemplo.com", "java\tscript:alert(1)", "javascript&#58;alert(1)", "&#106;avascript:alert(1)", "javascript&colon;alert(1)", "https://a.com/x)y", "", "   ", "com espaço"])(
    "recusa %j",
    (raw) => {
      expect(normalizeLinkHref(raw)).toBeNull();
    },
  );
});

describe("editor-format: posição da barra", () => {
  const wrap = { bottom: 400, height: 400, left: 0, right: 600, top: 0, width: 600 };
  it("fica acima e centrada na seleção", () => {
    expect(
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: 120, height: 20, left: 200, right: 300, top: 100, width: 100 }, view: wrap, wrap }),
    ).toEqual({ below: false, left: 150, top: 56 });
  });
  it("vai para baixo quando não há espaço em cima", () => {
    expect(
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: 20, height: 20, left: 200, right: 300, top: 0, width: 100 }, view: wrap, wrap }),
    ).toEqual({ below: true, left: 150, top: 28 });
  });
  it("gruda nas bordas do painel", () => {
    expect(
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: 120, height: 20, left: 0, right: 20, top: 100, width: 20 }, view: wrap, wrap }),
    ).toEqual({ below: false, left: 0, top: 56 });
    expect(
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: 120, height: 20, left: 580, right: 600, top: 100, width: 20 }, view: wrap, wrap }),
    ).toEqual({ below: false, left: 400, top: 56 });
  });
  it("com a página rolada, conta pelo que está à vista", () => {
    // A página começa 1000 acima da vista; a seleção está colada no topo visível.
    const rolled = { ...wrap, bottom: 1400, height: 2400, top: -1000 };
    const at = (top: number) =>
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: top + 20, height: 20, left: 200, right: 300, top, width: 100 }, view: wrap, wrap: rolled });
    expect(at(10)).toEqual({ below: true, left: 150, top: 1038 });
    expect(at(200)).toEqual({ below: false, left: 150, top: 1156 });
    expect(at(-40)).toBeNull();
  });
  it("some quando a seleção está fora da vista", () => {
    expect(
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: -10, height: 20, left: 200, right: 300, top: -30, width: 100 }, view: wrap, wrap }),
    ).toBeNull();
    expect(
      computeSelectionBarPosition({ barHeight: 36, barWidth: 200, selection: { bottom: 420, height: 20, left: 200, right: 300, top: 400, width: 100 }, view: wrap, wrap }),
    ).toBeNull();
  });
});

describe("editor-format: visibilidade", () => {
  it("cursor vazio não mostra", () => {
    const mounted = mount("Texto.\n");
    try {
      expect(isSelectionBarVisible(mounted.editor)).toBe(false);
      select(mounted.editor, "Texto");
      expect(isSelectionBarVisible(mounted.editor)).toBe(true);
    } finally {
      close(mounted);
    }
  });

  it("bloco de código não mostra", () => {
    const mounted = mount("```\ncode\n```\n");
    try {
      select(mounted.editor, "code");
      expect(isSelectionBarVisible(mounted.editor)).toBe(false);
    } finally {
      close(mounted);
    }
  });

  it("composição de acento não mostra", () => {
    const mounted = mount("Texto.\n");
    try {
      select(mounted.editor, "Texto");
      expect(isSelectionBarVisible(mounted.editor, { composing: true })).toBe(false);
    } finally {
      close(mounted);
    }
  });

  it("wikilink selecionado sozinho não mostra", () => {
    const mounted = mount("Veja [[a]] agora.\n");
    try {
      const pos = nodePos(mounted.editor, "wikilink");
      mounted.editor.view.dispatch(mounted.editor.state.tr.setSelection(NodeSelection.create(mounted.editor.state.doc, pos)));
      expect(isSelectionBarVisible(mounted.editor)).toBe(false);
    } finally {
      close(mounted);
    }
  });

  it("várias células selecionadas não mostram", () => {
    const mounted = mount("| A | B |\n|---|---|\n| um | dois |\n");
    try {
      const cells: number[] = [];
      mounted.editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "tableCell" || node.type.name === "tableHeader") cells.push(pos);
        return true;
      });
      const selection = CellSelection.create(mounted.editor.state.doc, cells[0]!, cells[3]!);
      mounted.editor.view.dispatch(mounted.editor.state.tr.setSelection(selection));
      expect(mounted.editor.state.selection).toBeInstanceOf(CellSelection);
      expect(isSelectionBarVisible(mounted.editor)).toBe(false);
    } finally {
      close(mounted);
    }
  });
});

describe("editor-format: formatos em parágrafo, título, lista e célula", () => {
  it("negrito liga e desliga com o Markdown esperado", () => {
    const source = "Os preços são altos.\n";
    expect(write(source, (editor) => { select(editor, "preços"); toggleFormat(editor, "bold"); })).toBe("Os **preços** são altos.");
    expect(write(source, (editor) => { select(editor, "preços"); toggleFormat(editor, "bold"); toggleFormat(editor, "bold"); })).toBe("Os preços são altos.");
  });

  it("itálico e riscado ligam com o Markdown esperado", () => {
    expect(write("Os preços são altos.\n", (editor) => { select(editor, "preços"); toggleFormat(editor, "italic"); })).toBe("Os *preços* são altos.");
    expect(write("Os preços são altos.\n", (editor) => { select(editor, "preços"); toggleFormat(editor, "strike"); })).toBe("Os ~~preços~~ são altos.");
  });

  it("código liga com o Markdown esperado", () => {
    expect(write("Os preços são altos.\n", (editor) => { select(editor, "preços"); toggleFormat(editor, "code"); })).toBe("Os `preços` são altos.");
  });

  it("título e lista aceitam os formatos", () => {
    expect(write("# Os preços\n", (editor) => { select(editor, "preços"); toggleFormat(editor, "bold"); })).toBe("# Os **preços**\n\n");
    expect(write("- Os preços\n", (editor) => { select(editor, "preços"); toggleFormat(editor, "italic"); })).toBe("- Os *preços*\n\n");
    expect(write("| A |\n|---|\n| preços |\n", (editor) => { select(editor, "preços"); toggleFormat(editor, "bold"); })).toBe("\n| A          |\n| ---------- |\n| **preços** |\n\n\n");
  });

  it("cada formato gravado volta igual e cabe no visual", () => {
    const source = "Os preços são altos.\n";
    for (const format of ["bold", "italic", "strike", "code"] as const) {
      const written = write(source, (editor) => { select(editor, "preços"); toggleFormat(editor, format); });
      const reopened = write(written, () => {});
      expect(reopened, format).toBe(written);
      expect(fits(written, reopened), format).toBe(true);
    }
  });

  it("seleção que cruza um [[link]] mantém o link e o formato", () => {
    const source = "Antes [[a]] depois.\n";
    const written = write(source, (editor) => {
      const wiki = nodePos(editor, "wikilink");
      selectRange(editor, wiki - 6, wiki + 8);
      toggleFormat(editor, "bold");
    });
    expect(written).toContain("[[a]]");
    const reopened = write(written, () => {});
    expect(reopened).toBe(written);
    expect(fits(written, reopened)).toBe(true);
    expect(source).toBe("Antes [[a]] depois.\n");
  });

  it("desfazer num passo volta ao texto original", () => {
    const mounted = mount("Os preços são altos.\n");
    try {
      select(mounted.editor, "preços");
      toggleFormat(mounted.editor, "bold");
      expect(serialize(mounted.editor)).toBe("Os **preços** são altos.");
      mounted.editor.commands.undo();
      expect(serialize(mounted.editor)).toBe("Os preços são altos.");
    } finally {
      close(mounted);
    }
  });

  it("código junto com outro formato desabilita os botões", () => {
    const mounted = mount("Os **preços** e `código`.\n");
    try {
      select(mounted.editor, "preços");
      expect(selectionFormats(mounted.editor).code.disabled).toBe(true);
      select(mounted.editor, "código");
      const formats = selectionFormats(mounted.editor);
      expect(formats.code.disabled).toBe(false);
      expect(formats.bold.disabled).toBe(true);
      expect(formats.italic.disabled).toBe(true);
      expect(formats.strike.disabled).toBe(true);
      expect(formats.link.disabled).toBe(true);
    } finally {
      close(mounted);
    }
  });
});

describe("editor-format: link", () => {
  it("cria o link, completa https:// e mostra o endereço", () => {
    const written = write("Os preços são altos.\n", (editor) => {
      select(editor, "preços");
      expect(applyLink(editor, "exemplo.com")).toEqual({ href: "https://exemplo.com", ok: true });
    });
    expect(written).toBe("Os [preços](https://exemplo.com) são altos.");
    const reopened = write(written, () => {});
    expect(reopened).toBe(written);
    expect(fits(written, reopened)).toBe(true);
  });

  it("troca o link inteiro quando a seleção cobre só parte dele", () => {
    const mounted = mount("Os [preços](https://antigo.test) são altos.\n");
    try {
      select(mounted.editor, "pre");
      expect(existingLinkHref(mounted.editor)).toBe("https://antigo.test");
      expect(applyLink(mounted.editor, "novo.test").ok).toBe(true);
      expect(serialize(mounted.editor)).toBe("Os [preços](https://novo.test) são altos.");
    } finally {
      close(mounted);
    }
  });

  it("um link com parte em negrito é trocado e removido inteiro", () => {
    const source = "Veja [ver **preços** aqui](https://a.com) e [outro](https://b.com).\n";
    const swapped = mount(source);
    try {
      select(swapped.editor, "preços");
      expect(existingLinkHref(swapped.editor)).toBe("https://a.com");
      applyLink(swapped.editor, "c.com");
      expect(serialize(swapped.editor)).toBe("Veja [ver **preços** aqui](https://c.com) e [outro](https://b.com).");
    } finally {
      close(swapped);
    }
    const removed = mount(source);
    try {
      select(removed.editor, "aqui");
      removeLink(removed.editor);
      expect(serialize(removed.editor)).toBe("Veja ver **preços** aqui e [outro](https://b.com).");
    } finally {
      close(removed);
    }
  });

  it("remove o link e mantém o texto", () => {
    const written = write("Os [preços](https://exemplo.test) são altos.\n", (editor) => {
      select(editor, "preços");
      removeLink(editor);
    });
    expect(written).toBe("Os preços são altos.");
  });

  it("recusa javascript: e data: sem mudar o texto", () => {
    const mounted = mount("Os preços são altos.\n");
    try {
      select(mounted.editor, "preços");
      expect(applyLink(mounted.editor, "javascript:alert(1)")).toEqual({ ok: false });
      expect(applyLink(mounted.editor, "data:text/html,<b>x</b>")).toEqual({ ok: false });
      expect(serialize(mounted.editor)).toBe("Os preços são altos.");
    } finally {
      close(mounted);
    }
  });

  it("link relativo e mailto ficam como digitados", () => {
    expect(write("Veja a nota.\n", (editor) => { select(editor, "nota"); applyLink(editor, "./outra.md"); })).toBe("Veja a [nota](./outra.md).");
    expect(write("Fale com a gente.\n", (editor) => { select(editor, "gente"); applyLink(editor, "mailto:oi@exemplo.com"); })).toBe("Fale com a [gente](mailto:oi@exemplo.com).");
  });
});
