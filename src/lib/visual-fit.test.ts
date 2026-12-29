import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";

import { tableExtensions } from "~/lib/editor-table";
import { fitsVisual, restoreWikilinks } from "~/lib/visual-fit";

const env = { project: "beta", workspace: "default" };

/** O round-trip de verdade: TipTap lê e escreve o Markdown, como na tela. */
function roundTrip(source: string): string {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content: source,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, ...tableExtensions],
  });
  try {
    return editor.getMarkdown();
  } finally {
    editor.destroy();
    element.remove();
  }
}

function fits(source: string): boolean {
  return fitsVisual(source, restoreWikilinks(roundTrip(source)), env);
}

describe("visual-fit: cabe", () => {
  it("títulos, listas aninhadas, código, links e texto com _ * < &", () => {
    expect(
      fits("# Título\n\n- um\n  - aninhado\n    - fundo\n- dois\n\n```ts\nconst x = 1 < 2;\n```\n\n[texto](https://exemplo.test)\n\na_b * c < d & e"),
    ).toBe(true);
  });

  it("[[a]] se mantém", () => {
    expect(fits("Veja [[a]] agora.")).toBe(true);
  });

  it("[[a_b/c.md|rótulo]] se mantém", () => {
    expect(fits("Veja [[a_b/c.md|rótulo]] agora.")).toBe(true);
  });

  it("projeto:caminho se mantém", () => {
    expect(fits("Veja [[beta:notes/a.md]] agora.")).toBe(true);
  });
});

describe("visual-fit: tabela cabe", () => {
  it("tabela simples, alinhada e com pipe volta igual", () => {
    expect(fits("# List\n\n| A | B |\n|---|---|\n| 1 | 2 |\n")).toBe(true);
    expect(fits("| A | B |\n|:---|---:|\n| 1 | 2 |\n")).toBe(true);
    expect(fits("| A |\n|---|\n| a \\| b |\n")).toBe(true);
  });
});

describe("visual-fit: lista espaçada cabe", () => {
  it("linha em branco entre os itens vale o mesmo que sem ela", () => {
    expect(fits("- um\n\n- dois\n")).toBe(true);
    expect(fits("- um\n- dois\n")).toBe(true);
    expect(fitsVisual("- um\n\n- dois\n", "- um\n- dois\n", env)).toBe(true);
  });

  it("item com dois parágrafos que o editor junte não cabe", () => {
    expect(fitsVisual("- primeiro\n\n  segundo\n", "- primeiro segundo\n", env)).toBe(false);
    expect(fitsVisual("- primeiro\n\n  segundo\n", "- primeiro\n\n  segundo\n", env)).toBe(true);
  });
});

describe("visual-fit: não cabe", () => {

  it("imagem some", () => {
    expect(fits("# Foto\n\n![alt](imagem.png)\n")).toBe(false);
    expect(fits("![alt](https://a.com/x.png)\n")).toBe(false);
    expect(fits("![](imagem.png)\n")).toBe(false);
    expect(fits("texto ![]() fim\n")).toBe(false);
    expect(fits("[![alt](a.png)](https://b.com)\n")).toBe(false);
  });

  it("- [ ] vira item comum", () => {
    expect(fits("# Tarefas\n\n- [ ] pendente\n- [x] feita\n")).toBe(false);
  });

  it("comentário HTML some", () => {
    expect(fits("# Título\n\n<!-- nota -->\n\nTexto.\n")).toBe(false);
  });

  it("<details> some", () => {
    expect(fits("# Título\n\n<details>\n<summary>Mais</summary>\n\nTexto.\n</details>\n")).toBe(false);
  });

  it("nota de rodapé some", () => {
    expect(fits("Texto.[^1]\n\n[^1]: a nota\n")).toBe(false);
    expect(fits("Texto.[^1]\n\n[^1]: nota com [link](https://exemplo.test) e *ênfase*\n")).toBe(false);
  });

  it("`\\[\\[` literal dentro de bloco de código se mantém", () => {
    expect(fits("```\n\\[\\[a\\]\\]\n```\n")).toBe(true);
    expect(fits("```\n[[a]]\n```\n")).toBe(true);
  });
});

describe("visual-fit: o que não aparece na leitura", () => {
  it("parágrafo quebrado em várias linhas cabe", () => {
    expect(fitsVisual("uma\nfrase", "uma frase", env)).toBe(true);
    expect(fits("Uma frase quebrada\nem duas linhas, com *ênfase*\ne **força**.\n\n- item quebrado\n  em duas linhas\n")).toBe(true);
  });

  it("espaço entre palavras formatadas conta", () => {
    expect(fitsVisual("*a* _b_", "*a* *b*", env)).toBe(true);
    expect(fitsVisual("*a* _b_", "*a*_b_", env)).toBe(false);
  });

  it("célula com espaços seguidos em código cabe", () => {
    expect(fits("| A |\n|---|\n| `a  b` |\n")).toBe(true);
  });

  it("barra antes de `|` em código de célula: o editor lê errado, então não cabe", () => {
    expect(fits(String.raw`| A |
|---|
| ` + "`x" + String.raw`\\|y` + "` |\n")).toBe(false);
  });

  it("espaço entre palavras de um item de lista conta", () => {
    expect(fitsVisual("- **a** *b*", "- **a***b*", env)).toBe(false);
    expect(fitsVisual("- **a** *b*\n\n- c", "- **a** *b*\n- c", env)).toBe(true);
  });

  it("colchete escapado é texto comum, e não nota nem definição", () => {
    expect(fits(String.raw`Texto \[^1] comum.`)).toBe(true);
    expect(fits(String.raw`\[^1]: também comum`)).toBe(true);
    expect(fits("Veja [x][a\\]b].\n\n[a\\]b]: https://exemplo.test\n")).toBe(false);
  });

  it("espaço dentro de bloco de código conta", () => {
    expect(fitsVisual("```\na  b\n```", "```\na b\n```", env)).toBe(false);
    expect(fitsVisual("```\na\n\n\nb\n```", "```\na\nb\n```", env)).toBe(false);
  });

  it("definição de link, também a usada como comentário, não cabe", () => {
    expect(fits("Texto.\n\n[//]: # (nota de quem escreve)\n")).toBe(false);
    expect(fits("Veja [a][um].\n\n[um]: https://exemplo.test\n")).toBe(false);
  });

  it("dado depois da linguagem do bloco de código só cabe se voltar inteiro", () => {
    expect(fitsVisual("```ts title=a.ts\n1\n```", "```ts\n1\n```", env)).toBe(false);
    expect(fits("```mermaid\ngraph TD\n```\n")).toBe(true);
  });

  it("colchete com circunflexo e definição dentro de código não contam", () => {
    expect(fits("Use `[^a-z]` aqui.\n\n```\n[a]: b\n[^1]\n```\n")).toBe(true);
  });
});

describe("visual-fit: texto feito para travar", () => {
  it.each([
    ["crases sem par", "`".repeat(100_000)],
    ["cerca e crases", "```\nx\n```" + "`".repeat(99_990) + "x"],
    ["crases de todo tamanho", Array.from({ length: 440 }, (_, size) => "`".repeat(size + 1)).join(" ")],
    ["links abertos", String.raw`\[\[a`.repeat(16_000)],
    ["notas abertas", "[^a".repeat(33_000)],
  ])("%s, com 100 kB, não trava", (_name, text) => {
    const from = performance.now();
    restoreWikilinks(text);
    fitsVisual(text, text, env);
    expect(performance.now() - from).toBeLessThan(3000);
  });
});

describe("restoreWikilinks", () => {
  it("não mexe em código no meio da frase, nem no que vem depois dele", () => {
    // "~" no lugar da crase, para o texto caber num literal.
    const at = (text: string) => text.replaceAll("~", "`");
    expect(restoreWikilinks(at(String.raw`Antes \~ e \[\[x\]\] com ~\[\[a\]\]~ e \[\[b\_c\]\].`))).toBe(
      at(String.raw`Antes \~ e [[x]] com ~\[\[a\]\]~ e [[b_c]].`),
    );
  });

  it("um link comum com colchetes no texto não vira [[ ]]", () => {
    const text = String.raw`[\[nota\]](https://exemplo.test) e [a](b)`;
    expect(restoreWikilinks(text)).toBe(text);
  });

  it("devolve o escapado do TipTap, com rótulo, escopo e _", () => {
    expect(restoreWikilinks(String.raw`\[\[a\]\]`)).toBe("[[a]]");
    expect(restoreWikilinks(String.raw`\[\[a|b\]\]`)).toBe("[[a|b]]");
    expect(restoreWikilinks(String.raw`\[\[beta:notes/a_b.md\]\]`)).toBe("[[beta:notes/a_b.md]]");
  });

  it("não mexe em código", () => {
    expect(restoreWikilinks("`\\[\\[a\\]\\]`")).toBe("`\\[\\[a\\]\\]`");
    expect(restoreWikilinks("```\n\\[\\[a\\]\\]\n```")).toContain("\\[\\[a\\]\\]");
  });

  it("não mexe em colchete comum", () => {
    expect(restoreWikilinks("[texto](https://exemplo.test) e [solto]")).toBe(
      "[texto](https://exemplo.test) e [solto]",
    );
  });
});
