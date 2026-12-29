import { Editor } from "@tiptap/core";
import { AllSelection, NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { afterEach, describe, expect, it } from "vitest";

import {
  beginHandleDrag,
  deleteTopLevelBlock,
  dropTargetFromRects,
  isInTrailingEmptyParagraph,
  moveBlock,
  moveTopLevelBlockByIndex,
  moveTopLevelToBoundary,
  topLevelBlocks,
  trailingEmptyParagraphPos,
} from "~/lib/editor-move";
import { linksAsText, wikilinkExtension } from "~/lib/editor-mention";
import { tableExtensions } from "~/lib/editor-table";
import { fitsVisual, restoreWikilinks } from "~/lib/visual-fit";

Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};

function makeEditor(content: string): { editor: Editor; element: HTMLDivElement } {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, wikilinkExtension({ project: "alpha", workspace: "default" }), ...tableExtensions],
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

function textPosition(editor: Editor, needle: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text) {
      const at = node.text.indexOf(needle);
      if (at >= 0) found = pos + at;
    }
    return true;
  });
  if (found < 0) throw new Error(`texto não encontrado: ${needle}`);
  return found;
}

function placeCursor(editor: Editor, needle: string, offset = 0): void {
  const at = textPosition(editor, needle) + offset;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("editor-move: cada tipo de bloco sobe e desce", () => {
  const cases: Array<[string, string, string, string]> = [
    // [nome, bloco, Markdown depois de subir, Markdown depois de descer]
    ["título", "## Meio", "## Meio\n\nAntes\n\nDepois", "Antes\n\nDepois\n\n## Meio"],
    ["parágrafo", "Meio", "Meio\n\nAntes\n\nDepois", "Antes\n\nDepois\n\nMeio"],
    ["lista", "- um\n- dois", "- um\n- dois\n\nAntes\n\nDepois", "Antes\n\nDepois\n\n- um\n- dois"],
    ["citação", "> cit", "> cit\n\nAntes\n\nDepois", "Antes\n\nDepois\n\n> cit"],
    ["código", "```\ncode\n```", "```\ncode\n```\n\nAntes\n\nDepois", "Antes\n\nDepois\n\n```\ncode\n```"],
    ["divisória", "---", "---\n\nAntes\n\nDepois", "Antes\n\nDepois\n\n---"],
  ];
  for (const [name, block, up, down] of cases) {
    it(`mover ${name} para cima e para baixo grava o Markdown esperado e cabe no visual`, () => {
      const source = `Antes\n\n${block}\n\nDepois`;
      const movedUp = makeEditor(source);
      try {
        expect(moveTopLevelBlockByIndex(movedUp.editor, 1, "up")).not.toBeNull();
        expect(written(movedUp.editor)).toBe(up);
        expect(fitsVisual(up, written(movedUp.editor))).toBe(true);
      } finally {
        destroy(movedUp);
      }
      const movedDown = makeEditor(source);
      try {
        expect(moveTopLevelBlockByIndex(movedDown.editor, 1, "down")).not.toBeNull();
        expect(written(movedDown.editor)).toBe(down);
        expect(fitsVisual(down, written(movedDown.editor))).toBe(true);
      } finally {
        destroy(movedDown);
      }
    });
  }

  it("mover a tabela grava os blocos na ordem nova e cabe no visual", () => {
    const source = "Antes\n\n| A |\n|---|\n| 1 |\n\nDepois";
    const moved = makeEditor(source);
    try {
      expect(moveTopLevelBlockByIndex(moved.editor, 1, "up")).not.toBeNull();
      const types = Array.from({ length: moved.editor.state.doc.childCount }, (_, i) => moved.editor.state.doc.child(i).type.name);
      expect(types[0]).toBe("table");
      expect(moved.editor.state.doc.child(1).textContent).toBe("Antes");
      expect(moved.editor.state.doc.child(2).textContent).toBe("Depois");
      // O serializador da tabela põe uma linha em branco extra ao redor
      // dela (pré-existente, em `renderTableMarkdown`): a ordem e o HTML
      // do leitor é o que se prova aqui, não a quebra exata.
      const expected = "| A   |\n| --- |\n| 1   |\n\nAntes\n\nDepois";
      expect(fitsVisual(expected, written(moved.editor))).toBe(true);
      // A ordem no Markdown: tabela antes de "Depois".
      expect(written(moved.editor).indexOf("| 1 |")).toBeLessThan(written(moved.editor).indexOf("Depois"));
    } finally {
      destroy(moved);
    }
  });
});

describe("editor-move: começo, fim e o parágrafo vazio do fim", () => {
  it("o primeiro bloco não sobe e o último não desce, sem mudar o texto", () => {
    const made = makeEditor("# T\n\nUm\n\nDois");
    try {
      expect(moveTopLevelBlockByIndex(made.editor, 0, "up")).toBeNull();
      expect(moveTopLevelBlockByIndex(made.editor, 2, "down")).toBeNull();
      expect(written(made.editor)).toBe("# T\n\nUm\n\nDois");
    } finally {
      destroy(made);
    }
  });

  it("o parágrafo vazio do fim não conta como último nem vira linha vazia", () => {
    const source = "# T\n\n| A |\n|---|\n| 1 |";
    const made = makeEditor(source);
    try {
      // O dispatch vazio é o que o MarkdownEditor faz ao criar: o
      // TrailingNode põe o parágrafo vazio no fim da página.
      made.editor.view.dispatch(made.editor.state.tr.setMeta("addToHistory", false));
      const last = made.editor.state.doc.child(made.editor.state.doc.childCount - 1);
      expect([last.type.name, last.childCount]).toEqual(["paragraph", 0]);
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(2);
      expect(moveTopLevelBlockByIndex(made.editor, 1, "down")).toBeNull();
      expect(moveTopLevelBlockByIndex(made.editor, 1, "up")).not.toBeNull();
      expect(made.editor.state.doc.child(0).type.name).toBe("table");
      // Mover não cria bloco novo: segue um bloco que conta mais o vazio.
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(2);
      expect([last.type.name, last.childCount]).toEqual(["paragraph", 0]);
      expect(fitsVisual("| A   |\n| --- |\n| 1   |\n\n# T", written(made.editor))).toBe(true);
    } finally {
      destroy(made);
    }
  });

  it("uma página que termina em lista também guarda o vazio no fim", () => {
    const made = makeEditor("# T\n\n- um\n- dois");
    try {
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(2);
      expect(moveTopLevelBlockByIndex(made.editor, 1, "down")).toBeNull();
      expect(moveTopLevelBlockByIndex(made.editor, 1, "up")).not.toBeNull();
      expect(written(made.editor)).toBe("- um\n- dois\n\n# T");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: seleção de vários blocos e cursor", () => {
  it("seleção que cruza blocos move todos juntos, um lugar", () => {
    const up = makeEditor("# T\n\nUm\n\nDois\n\nTrês");
    try {
      const from = textPosition(up.editor, "Um");
      const to = textPosition(up.editor, "Dois") + 2;
      up.editor.view.dispatch(up.editor.state.tr.setSelection(TextSelection.create(up.editor.state.doc, from, to)));
      expect(moveBlock(up.editor, "up")).not.toBeNull();
      expect(written(up.editor)).toBe("Um\n\nDois\n\n# T\n\nTrês");
    } finally {
      destroy(up);
    }
    const down = makeEditor("# T\n\nUm\n\nDois\n\nTrês");
    try {
      const from = textPosition(down.editor, "Um");
      const to = textPosition(down.editor, "Dois") + 2;
      down.editor.view.dispatch(down.editor.state.tr.setSelection(TextSelection.create(down.editor.state.doc, from, to)));
      expect(moveBlock(down.editor, "down")).not.toBeNull();
      expect(written(down.editor)).toBe("# T\n\nTrês\n\nUm\n\nDois");
    } finally {
      destroy(down);
    }
  });

  it("o cursor continua no mesmo ponto do texto", () => {
    const made = makeEditor("Antes\n\nMeio\n\nDepois");
    try {
      placeCursor(made.editor, "Meio", 2);
      const before = made.editor.state.selection.from;
      expect(moveBlock(made.editor, "up")).not.toBeNull();
      const after = made.editor.state.selection.from;
      // O bloco subiu um parágrafo (6 caracteres + 2 de borda).
      expect(after).toBeLessThan(before);
      expect(made.editor.state.doc.textBetween(after - 2, after + 2)).toContain("ei");
    } finally {
      destroy(made);
    }
  });

  it("um desfazer devolve a troca num passo", () => {
    const made = makeEditor("Antes\n\nMeio\n\nDepois");
    try {
      placeCursor(made.editor, "Meio");
      moveBlock(made.editor, "up");
      expect(written(made.editor)).toBe("Meio\n\nAntes\n\nDepois");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("Antes\n\nMeio\n\nDepois");
    } finally {
      destroy(made);
    }
  });

  it("digitar e mover são passos separados: um desfazer tira só o movimento", () => {
    const made = makeEditor("Antes\n\nMeio\n\nDepois");
    try {
      placeCursor(made.editor, "Meio", 4);
      made.editor.view.dispatch(made.editor.state.tr.insertText("!"));
      moveBlock(made.editor, "up");
      expect(written(made.editor)).toBe("Meio!\n\nAntes\n\nDepois");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("Antes\n\nMeio!\n\nDepois");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: item de lista", () => {
  it("item aninhado sobe e desce dentro da própria lista", () => {
    const source = "- pai\n  - filho um\n  - filho dois\n\nDepois";
    const up = makeEditor(source);
    try {
      placeCursor(up.editor, "filho dois");
      const result = moveBlock(up.editor, "up");
      expect(result?.kind).toBe("item");
      expect(written(up.editor)).toBe("- pai\n  - filho dois\n  - filho um\n\nDepois");
      expect(fitsVisual("- pai\n  - filho dois\n  - filho um\n\nDepois", written(up.editor))).toBe(true);
      // O cursor segue no item movido.
      expect(up.editor.state.doc.textBetween(up.editor.state.selection.from, up.editor.state.selection.from + 5)).toBe("filho");
    } finally {
      destroy(up);
    }
    const down = makeEditor(source);
    try {
      placeCursor(down.editor, "filho um");
      expect(moveBlock(down.editor, "down")?.kind).toBe("item");
      expect(written(down.editor)).toBe("- pai\n  - filho dois\n  - filho um\n\nDepois");
    } finally {
      destroy(down);
    }
  });

  it("item sem vizinho não sai da lista nem move o item para fora", () => {
    const source = "- pai\n  - filho um\n  - filho dois\n\nDepois";
    const made = makeEditor(source);
    try {
      placeCursor(made.editor, "filho um");
      expect(moveBlock(made.editor, "up")).toBeNull();
      expect(written(made.editor)).toBe(source);
    } finally {
      destroy(made);
    }
  });

  it("item do primeiro nível sem vizinho move a lista inteira", () => {
    const source = "Antes\n\n- um\n- dois\n\nDepois";
    const made = makeEditor(source);
    try {
      placeCursor(made.editor, "dois");
      const result = moveBlock(made.editor, "down");
      expect(result?.kind).toBe("top");
      expect(written(made.editor)).toBe("Antes\n\nDepois\n\n- um\n- dois");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: destino pela altura na tela", () => {
  const blocks = [
    { height: 20, top: 10 },
    { height: 40, top: 50 },
    { height: 20, top: 120 },
  ];
  it("acima do meio cai antes, abaixo cai depois, entre blocos cai entre eles", () => {
    expect(dropTargetFromRects(blocks, 15)).toBe(0);
    expect(dropTargetFromRects(blocks, 25)).toBe(1);
    expect(dropTargetFromRects(blocks, 35)).toBe(1); // espaço entre o 1º e o 2º
    expect(dropTargetFromRects(blocks, 60)).toBe(1);
    expect(dropTargetFromRects(blocks, 80)).toBe(2);
    expect(dropTargetFromRects(blocks, 110)).toBe(2); // espaço entre o 2º e o 3º
    expect(dropTargetFromRects(blocks, 125)).toBe(2);
    expect(dropTargetFromRects(blocks, 135)).toBe(3);
    expect(dropTargetFromRects(blocks, 999)).toBe(3);
    expect(dropTargetFromRects(blocks, 0)).toBe(0);
  });

  it("soltar dentro da tabela cai antes ou depois dela, nunca dentro", () => {
    const made = makeEditor("Antes\n\n| A |\n|---|\n| 1 |\n\nDepois");
    try {
      // A conta é pela altura: o meio da tabela é o destino da borda.
      expect(dropTargetFromRects([{ height: 20, top: 0 }, { height: 60, top: 30 }, { height: 20, top: 100 }], 50)).toBe(1);
      expect(dropTargetFromRects([{ height: 20, top: 0 }, { height: 60, top: 30 }, { height: 20, top: 100 }], 70)).toBe(2);
      expect(moveTopLevelToBoundary(made.editor, 0, 2)).not.toBeNull();
      expect(made.editor.state.doc.child(0).type.name).toBe("table");
      expect(made.editor.state.doc.child(1).textContent).toBe("Antes");
      expect(written(made.editor)).toContain("Antes");
    } finally {
      destroy(made);
    }
  });

  it("soltar no mesmo lugar não muda nada", () => {
    const made = makeEditor("Antes\n\nMeio\n\nDepois");
    try {
      expect(moveTopLevelToBoundary(made.editor, 1, 1)).toBeNull();
      expect(moveTopLevelToBoundary(made.editor, 1, 2)).toBeNull();
      expect(written(made.editor)).toBe("Antes\n\nMeio\n\nDepois");
    } finally {
      destroy(made);
    }
  });

  it("soltar depois do último bloco vai antes do parágrafo vazio do fim", () => {
    const made = makeEditor("# T\n\nMeio\n\n| A |\n|---|\n| 1 |");
    try {
      made.editor.view.dispatch(made.editor.state.tr.setMeta("addToHistory", false));
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(3);
      expect(trailingEmptyParagraphPos(made.editor.state.doc)).not.toBeNull();
      expect(moveTopLevelToBoundary(made.editor, 1, 3)).not.toBeNull();
      expect(made.editor.state.doc.child(1).type.name).toBe("table");
      expect(made.editor.state.doc.child(2).textContent).toBe("Meio");
      // O vazio do fim continua um bloco só, sem linha nova no Markdown.
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(3);
      const last = made.editor.state.doc.child(made.editor.state.doc.childCount - 1);
      expect([last.type.name, last.childCount]).toEqual(["paragraph", 0]);
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: listas vizinhas criadas se juntam", () => {
  it("mover o parágrafo entre duas listas do mesmo tipo junta as listas, num passo, com os itens na ordem", () => {
    const source = "- a\n- b\n\nMeio\n\n- c\n- d";
    const made = makeEditor(source);
    try {
      placeCursor(made.editor, "Meio");
      const result = moveBlock(made.editor, "down");
      expect(result).not.toBeNull();
      expect(result?.total).toBe(2);
      expect(written(made.editor)).toBe("- a\n- b\n- c\n- d\n\nMeio");
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(2);
      expect(made.editor.state.doc.child(0).type.name).toBe("bulletList");
      expect(made.editor.state.doc.child(0).childCount).toBe(4);
      made.editor.commands.undo();
      expect(written(made.editor)).toBe(source);
    } finally {
      destroy(made);
    }
  });

  it("lista solta entre duas do mesmo tipo: as três viram uma, num passo", () => {
    const made = makeEditor("- a\n\nP\n\n- b\n\nQ\n\n- c");
    try {
      const { doc, tr } = made.editor.state;
      // Tira o P: a e b ficam vizinhas antigas; levar c para o meio cria duas bordas.
      made.editor.view.dispatch(tr.delete(doc.child(0).nodeSize, doc.child(0).nodeSize + doc.child(1).nodeSize));
      expect(moveTopLevelToBoundary(made.editor, 3, 1)).not.toBeNull();
      expect(written(made.editor)).toBe("- a\n- c\n- b\n\nQ");
      made.editor.commands.undo();
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(4);
    } finally {
      destroy(made);
    }
  });

  it("tirar uma lista do meio de duas junta as duas e leva ela inteira ao destino", () => {
    const made = makeEditor("- a\n\n1. x\n\n- b\n\nP\n\n- c");
    try {
      expect(moveTopLevelToBoundary(made.editor, 1, 4)).toMatchObject({ toPosition: 3, total: 4 });
      expect(written(made.editor)).toBe("- a\n- b\n\nP\n\n1. x\n\n- c");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("- a\n\n1. x\n\n- b\n\nP\n\n- c");
    } finally {
      destroy(made);
    }
  });

  it("um movimento que cria duas vizinhanças junta as duas", () => {
    const made = makeEditor("- a\n\nQ\n\n- b\n\nP\n\nR\n\n- c");
    try {
      // Q sai: a e x (inserida no lugar) já eram vizinhas; levar x para antes de c cria a+b e x+c.
      const { doc, tr } = made.editor.state;
      const { bulletList, listItem, paragraph } = made.editor.state.schema.nodes;
      const x = bulletList!.create(null, [listItem!.create(null, [paragraph!.create(null, made.editor.state.schema.text("x"))])]);
      const start = doc.child(0).nodeSize;
      made.editor.view.dispatch(tr.replaceWith(start, start + doc.child(1).nodeSize, x));
      expect(moveTopLevelToBoundary(made.editor, 1, 5)).toMatchObject({ toPosition: 4, total: 4 });
      expect(written(made.editor)).toBe("- a\n- b\n\nP\n\nR\n\n- x\n- c");
    } finally {
      destroy(made);
    }
  });

  it("duas listas que já eram vizinhas trocam de lugar sem se juntar", () => {
    const made = makeEditor("- a\n\nP\n\n- b");
    try {
      const { doc, tr } = made.editor.state;
      made.editor.view.dispatch(tr.delete(doc.child(0).nodeSize, doc.child(0).nodeSize + doc.child(1).nodeSize));
      expect(moveTopLevelBlockByIndex(made.editor, 1, "up")).toMatchObject({ toPosition: 1, total: 2 });
      expect(topLevelBlocks(made.editor.state.doc).map(({ node }) => node.textContent)).toEqual(["b", "a"]);
    } finally {
      destroy(made);
    }
  });

  it("listas numeradas vizinhas também se juntam", () => {
    const source = "1. um\n2. dois\n\nMeio\n\n1. três\n2. quatro";
    const made = makeEditor(source);
    try {
      placeCursor(made.editor, "Meio");
      expect(moveBlock(made.editor, "down")).not.toBeNull();
      expect(written(made.editor)).toBe("1. um\n2. dois\n3. três\n4. quatro\n\nMeio");
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(2);
    } finally {
      destroy(made);
    }
  });

  it("vizinhança que já existia não é mexida nem impede outro movimento", () => {
    const made = makeEditor("- a\n- b\n\nDepois");
    try {
      const { bulletList, listItem, paragraph } = made.editor.state.schema.nodes;
      const second = bulletList!.create(null, [
        listItem!.create(null, [paragraph!.create(null, made.editor.state.schema.text("c"))]),
      ]);
      const first = topLevelBlocks(made.editor.state.doc)[0]!;
      made.editor.view.dispatch(made.editor.state.tr.insert(first.pos + first.node.nodeSize, second));
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(3);
      expect(made.editor.state.doc.child(1).type.name).toBe("bulletList");
      // Mover "Depois" para cima não junta as listas que já eram vizinhas.
      placeCursor(made.editor, "Depois");
      expect(moveBlock(made.editor, "up")).not.toBeNull();
      expect(made.editor.state.doc.child(1).textContent).toBe("Depois");
      expect(made.editor.state.doc.child(0).type.name).toBe("bulletList");
      expect(made.editor.state.doc.child(2).type.name).toBe("bulletList");
      expect(made.editor.state.doc.child(0).childCount).toBe(2);
      expect(made.editor.state.doc.child(2).childCount).toBe(1);
    } finally {
      destroy(made);
    }
  });

  it("vizinhança pré-existente fica intacta quando o movimento cria outra ao lado", () => {
    const made = makeEditor("- a\n- b\n\nDepois");
    try {
      const { bulletList, listItem, paragraph } = made.editor.state.schema.nodes;
      const makeList = (text: string) =>
        bulletList!.create(null, [listItem!.create(null, [paragraph!.create(null, made.editor.state.schema.text(text))])]);
      // Documento: L1(a,b), L2(c), P(Depois), L3(d) — L1 e L2 já vizinhas.
      const first = topLevelBlocks(made.editor.state.doc)[0]!;
      made.editor.view.dispatch(made.editor.state.tr.insert(first.pos + first.node.nodeSize, makeList("c")));
      const last = topLevelBlocks(made.editor.state.doc)[2]!;
      made.editor.view.dispatch(made.editor.state.tr.insert(last.pos + last.node.nodeSize, makeList("d")));
      expect(topLevelBlocks(made.editor.state.doc)).toHaveLength(4);
      // Mover "d" para cima põe L3 ao lado de L2: só essa dupla se junta.
      placeCursor(made.editor, "d");
      expect(moveTopLevelBlockByIndex(made.editor, 3, "up")).not.toBeNull();
      expect(made.editor.state.doc.child(0).type.name).toBe("bulletList");
      expect(made.editor.state.doc.child(0).childCount).toBe(2); // L1 intacta
      expect(made.editor.state.doc.child(1).type.name).toBe("bulletList");
      expect(made.editor.state.doc.child(1).childCount).toBe(2); // L2 + L3
      expect(made.editor.state.doc.child(1).textContent).toBe("cd");
    } finally {
      destroy(made);
    }
  });

  it("listas de tipos diferentes podem ficar vizinhas sem juntar", () => {
    const source = "- a\n\nMeio\n\n1. um";
    const made = makeEditor(source);
    try {
      placeCursor(made.editor, "Meio");
      expect(moveBlock(made.editor, "down")).not.toBeNull();
      expect(written(made.editor)).toBe("- a\n\n1. um\n\nMeio");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: apagar e arrastar pela alça", () => {
  it("apagar remove o bloco num passo e um desfazer devolve", () => {
    const made = makeEditor("# T\n\nMeio\n\nDepois");
    try {
      expect(deleteTopLevelBlock(made.editor, 1)).toBe(true);
      expect(written(made.editor)).toBe("# T\n\nDepois");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("# T\n\nMeio\n\nDepois");
    } finally {
      destroy(made);
    }
  });

  it("beginHandleDrag seleciona o bloco e liga view.dragging", () => {
    const made = makeEditor("Antes\n\nMeio\n\nDepois");
    try {
      expect(beginHandleDrag(made.editor, 1)).toBe(true);
      expect(made.editor.view.dragging).not.toBeNull();
      expect(made.editor.view.dragging!.move).toBe(true);
      expect(made.editor.state.selection.from).toBe(topLevelBlocks(made.editor.state.doc)[1]!.pos);
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: mesmo nó repetido", () => {
  it("o mesmo objeto de parágrafo duas vezes não confunde o movimento nem o cursor", () => {
    const made = makeEditor("Depois");
    try {
      const { paragraph } = made.editor.state.schema.nodes;
      const repeated = paragraph!.create(null, [made.editor.state.schema.text("X")]);
      made.editor.view.dispatch(made.editor.state.tr.insert(0, repeated));
      made.editor.view.dispatch(made.editor.state.tr.insert(0, repeated));
      expect(made.editor.state.doc.child(0)).toBe(made.editor.state.doc.child(1));
      // Cursor no segundo X, que desce depois de "Depois".
      const secondX = textPosition(made.editor, "X") + 4; // segundo X começa após o primeiro bloco
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, secondX)));
      expect(moveTopLevelBlockByIndex(made.editor, 1, "down")).not.toBeNull();
      expect(written(made.editor)).toBe("X\n\nDepois\n\nX");
      // O cursor segue no X que foi movido: o último bloco, não o primeiro.
      expect(made.editor.state.selection.from).toBeGreaterThan(textPosition(made.editor, "Depois"));
      expect(made.editor.state.doc.textBetween(made.editor.state.selection.from - 1, made.editor.state.selection.from + 1)).toContain("X");
    } finally {
      destroy(made);
    }
  });

  it("mover o bloco seguinte a dois iguais leva ele, e não um dos iguais", () => {
    const made = makeEditor("Depois");
    try {
      const { paragraph } = made.editor.state.schema.nodes;
      const repeated = paragraph!.create(null, [made.editor.state.schema.text("X")]);
      made.editor.view.dispatch(made.editor.state.tr.insert(0, [repeated, repeated]));
      expect(moveTopLevelBlockByIndex(made.editor, 2, "up")).toMatchObject({ toPosition: 2, total: 3 });
      expect(written(made.editor)).toBe("X\n\nDepois\n\nX");
    } finally {
      destroy(made);
    }
  });

  it("a mesma lista duas vezes se junta sem perder nem repetir item", () => {
    const made = makeEditor("- a\n\nMeio\n\nFim");
    try {
      const { doc, tr } = made.editor.state;
      made.editor.view.dispatch(tr.insert(doc.child(0).nodeSize + doc.child(1).nodeSize, doc.child(0)));
      expect(moveTopLevelBlockByIndex(made.editor, 1, "down")).toMatchObject({ toPosition: 2, total: 3 });
      expect(written(made.editor)).toBe("- a\n- a\n\nMeio\n\nFim");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: seleções especiais", () => {
  it("CellSelection na tabela que se move continua CellSelection", () => {
    const made = makeEditor("Antes\n\n| A |\n|---|\n| 1 |\n\nDepois");
    try {
      const cells: number[] = [];
      made.editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "tableHeader" || node.type.name === "tableCell") cells.push(pos);
        return true;
      });
      made.editor.view.dispatch(
        made.editor.state.tr.setSelection(CellSelection.create(made.editor.state.doc, cells[0]!, cells[1]!)),
      );
      expect(moveBlock(made.editor, "up")).not.toBeNull();
      expect(made.editor.state.doc.child(0).type.name).toBe("table");
      expect(made.editor.state.selection).toBeInstanceOf(CellSelection);
    } finally {
      destroy(made);
    }
  });

  it("NodeSelection de [[link]] dentro do parágrafo movido continua no link", () => {
    const made = makeEditor("Antes [[notes/a.md|A]] aqui\n\nMeio\n\nDepois");
    try {
      // O plugin do wikilink materializa o nó na primeira transação.
      made.editor.view.dispatch(made.editor.state.tr.setMeta("addToHistory", false));
      let linkPos = -1;
      made.editor.state.doc.descendants((node, pos) => {
        if (linkPos < 0 && node.type.name === "wikilink") linkPos = pos;
        return true;
      });
      expect(linkPos).toBeGreaterThanOrEqual(0);
      made.editor.view.dispatch(made.editor.state.tr.setSelection(NodeSelection.create(made.editor.state.doc, linkPos)));
      expect(moveBlock(made.editor, "down")).not.toBeNull();
      expect(written(made.editor)).toBe("Meio\n\nAntes [[notes/a.md|A]] aqui\n\nDepois");
      expect(made.editor.state.selection).toBeInstanceOf(NodeSelection);
      expect((made.editor.state.selection as NodeSelection).node.type.name).toBe("wikilink");
    } finally {
      destroy(made);
    }
  });

  it("AllSelection não move e continua AllSelection", () => {
    const made = makeEditor("Antes\n\nMeio\n\nDepois");
    try {
      made.editor.view.dispatch(made.editor.state.tr.setSelection(new AllSelection(made.editor.state.doc)));
      expect(moveBlock(made.editor, "up")).toBeNull();
      expect(made.editor.state.selection).toBeInstanceOf(AllSelection);
      expect(written(made.editor)).toBe("Antes\n\nMeio\n\nDepois");
    } finally {
      destroy(made);
    }
  });

  it("seleção de trás para a frente move e continua de trás para a frente", () => {
    const made = makeEditor("Topo\n\nUm\n\nDois\n\nFim");
    try {
      const from = textPosition(made.editor, "Dois");
      const to = textPosition(made.editor, "Um");
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, from, to)));
      expect(made.editor.state.selection.anchor).toBeGreaterThan(made.editor.state.selection.head);
      expect(moveBlock(made.editor, "up")).not.toBeNull();
      expect(written(made.editor)).toBe("Um\n\nDois\n\nTopo\n\nFim");
      expect(made.editor.state.selection.anchor).toBeGreaterThan(made.editor.state.selection.head);
      expect(made.editor.state.doc.textBetween(made.editor.state.selection.head, made.editor.state.selection.head + 2)).toBe("Um");
    } finally {
      destroy(made);
    }
  });
});

describe("editor-move: cursor no parágrafo vazio do fim", () => {
  it("não move nada e não é bloco para a alça", () => {
    const made = makeEditor("# T\n\n- um");
    try {
      made.editor.view.dispatch(made.editor.state.tr.setMeta("addToHistory", false));
      const trailing = trailingEmptyParagraphPos(made.editor.state.doc);
      expect(trailing).not.toBeNull();
      expect(isInTrailingEmptyParagraph(made.editor.state.doc, trailing!)).toBe(true);
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, trailing! + 1)));
      expect(moveBlock(made.editor, "up")).toBeNull();
      expect(moveBlock(made.editor, "down")).toBeNull();
      expect(written(made.editor)).toBe("# T\n\n- um");
    } finally {
      destroy(made);
    }
  });
});
