import { describe, expect, it } from "vitest";

import { isSafeLinkHref, renderMarkdown, resolveRelativeDocLink, resolveWikilink } from "./markdown";

const ENV = { workspace: "default", project: "scratch", basePath: "" };

describe("scope-overview-health: os hrefs de wikilink e de link relativo usam o prefixo /s/", () => {
  // J11-F2/r9-F10: o href legado `/projects/` funcionava por redirect, mas a
  // UI emite href inconsistente com as rotas de escopo; B2 decide o prefixo
  // `/s/` (a rota do leitor é `/s/$workspace/$project/pages/$`).
  it("resolveWikilink e resolveRelativeDocLink emitem /s/ (não /projects/)", () => {
    expect(resolveWikilink("notes/foo", ENV)?.href).toBe("/s/default/scratch/pages/notes/foo.md");
    expect(
      resolveRelativeDocLink("./x.md", { ...ENV, pagePath: "business/index.md" })?.href,
    ).toBe("/s/default/scratch/pages/business/x.md");
    // Cross-project: o escopo do alvo entra no /s/.
    expect(resolveWikilink("other:notes/x", ENV)?.href).toBe("/s/default/other/pages/notes/x.md");
  });
});

describe("resolveWikilink", () => {
  it("resolves a bare target against the current project and adds .md", () => {
    const r = resolveWikilink("notes/foo", ENV);
    expect(r).toMatchObject({
      href: "/s/default/scratch/pages/notes/foo.md",
      label: "notes/foo",
      workspace: "default",
      project: "scratch",
      path: "notes/foo.md",
    });
  });

  it("keeps an explicit extension and honours an explicit label", () => {
    expect(resolveWikilink("notes/foo.md|the foo", ENV)).toMatchObject({
      href: "/s/default/scratch/pages/notes/foo.md",
      label: "the foo",
    });
  });

  it("honours [[project:path]] and [[workspace/project:path]] scopes", () => {
    expect(resolveWikilink("other:notes/x", ENV)?.href).toBe(
      "/s/default/other/pages/notes/x.md",
    );
    expect(resolveWikilink("ws2/proj2:y", ENV)?.href).toBe(
      "/s/ws2/proj2/pages/y.md",
    );
  });

  it("prefixes the router basePath", () => {
    expect(resolveWikilink("notes/foo", { ...ENV, basePath: "/wiki/web" })?.href).toBe(
      "/wiki/web/s/default/scratch/pages/notes/foo.md",
    );
  });

  it("percent-encodes segments", () => {
    expect(resolveWikilink("notes/a b#frag", ENV)?.href).toBe(
      "/s/default/scratch/pages/notes/a%20b.md",
    );
  });

  it("rejects external, traversal, empty, and context-less targets", () => {
    expect(resolveWikilink("https://example.com", ENV)).toBeNull();
    expect(resolveWikilink("mailto:a@b.c", ENV)).toBeNull();
    expect(resolveWikilink("../etc/passwd", ENV)).toBeNull();
    expect(resolveWikilink("  ", ENV)).toBeNull();
    expect(resolveWikilink("notes/foo", {})).toBeNull();
  });
});

describe("renderMarkdown wikilinks", () => {
  it("renders a wikilink as an anchor with data attributes", () => {
    const html = renderMarkdown("see [[notes/foo]] here", ENV);
    expect(html).toContain('href="/s/default/scratch/pages/notes/foo.md"');
    expect(html).toContain('class="wikilink"');
    expect(html).toContain('data-ws="default"');
    expect(html).toContain('data-proj="scratch"');
    expect(html).toContain('data-path="notes/foo.md"');
    expect(html).toContain(">notes/foo</a>");
  });

  it("sends a directory link to the wiki list, not a page route", () => {
    const html = renderMarkdown("see [_lint/](_lint/) and [_rules/](./_rules/)", {
      ...ENV,
      pagePath: "README.md",
    });
    expect(html).toContain('href="/s/default/scratch?q=_lint%2F"');
    expect(html).toContain('data-q="_lint/"');
    expect(html).toContain('href="/s/default/scratch?q=_rules%2F"');
    expect(html).not.toContain("/pages/_lint");
  });

  it("does not linkify inside fenced or inline code", () => {
    expect(renderMarkdown("```\n[[notes/foo]]\n```", ENV)).not.toContain("<a ");
    expect(renderMarkdown("use `[[notes/foo]]` literally", ENV)).not.toContain("<a ");
  });

  it("does not turn external/malformed targets into wikilinks", () => {
    // The URL may be autolinked by markdown-it, but it must NOT become a
    // wikilink and the brackets stay literal.
    const ext = renderMarkdown("[[https://example.com]]", ENV);
    expect(ext).not.toContain('class="wikilink"');
    expect(ext).toContain("[[");
    // Traversal is rejected outright (no anchor at all).
    expect(renderMarkdown("[[../etc/passwd]]", ENV)).not.toContain("<a ");
  });
});

describe("renderMarkdown linkify", () => {
  it("does not autolink bare domain-like text (e.g. a `.md` filename)", () => {
    // `.md` is a valid ccTLD (Moldova); with linkify-it's fuzzyLink on, the
    // renderer turned "Funcionais.md" into <a href="http://funcionais.md/">.
    // Wikis carry .md filenames / domain-like words in prose constantly, so
    // schema-less autolinking produces false external links.
    const html = renderMarkdown("Requisitos Funcionais.md e veja foo.com depois", ENV);
    expect(html).not.toContain("<a ");
    expect(html).toContain("Funcionais.md");
  });

  it("still linkifies explicit-scheme URLs and opens them in a new tab", () => {
    const html = renderMarkdown("see https://example.com here", ENV);
    expect(html).toContain('href="https://example.com');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noreferrer noopener"');
  });
});

describe("renderMarkdown relative `.md` links", () => {
  const PAGE_ENV = { ...ENV, pagePath: "business/index.md" };

  it("rewrites `./x.md` to the in-app route, resolved against the page dir", () => {
    // Without this, the browser resolves `./rf001…` against the `<base href>`
    // and lands on `/wiki/web/rf001-cadastro.md` (outside the project route).
    const html = renderMarkdown("see [RF001](./rf001-cadastro.md)", PAGE_ENV);
    expect(html).toContain('href="/s/default/scratch/pages/business/rf001-cadastro.md"');
    expect(html).toContain('class="wikilink"');
    expect(html).toContain('data-path="business/rf001-cadastro.md"');
    expect(html).toContain(">RF001</a>");
  });

  it("resolves `../` against the page dir", () => {
    const html = renderMarkdown("[x](../notes/y.md)", PAGE_ENV);
    expect(html).toContain('href="/s/default/scratch/pages/notes/y.md"');
  });

  it("leaves external, non-`.md` and anchor links as plain hrefs", () => {
    expect(renderMarkdown("[e](https://example.com)", PAGE_ENV)).toContain('href="https://example.com');
    expect(renderMarkdown("[img](./pic.png)", PAGE_ENV)).toContain('href="./pic.png"');
    const anchor = renderMarkdown("[a](#sec)", PAGE_ENV);
    expect(anchor).toContain('href="#sec"');
    expect(anchor).not.toContain('class="wikilink"');
  });

  it("does nothing without page context (href stays relative)", () => {
    expect(renderMarkdown("[x](./y.md)", ENV)).toContain('href="./y.md"');
  });

  it("rejects traversal past the project root", () => {
    expect(renderMarkdown("[x](../../etc/passwd.md)", PAGE_ENV)).toContain('href="../../etc/passwd.md"');
  });
});

// E4a: a resposta do assistente é markdown de modelo (entrada não confiável).
// Só http(s), mailto, relativos e as rotas internas reescritas passam; o
// resto perde o href e vira texto.
describe("allowlist de esquemas de link (Markdown)", () => {
  it("[x](javascript:alert(1)) não gera href", () => {
    const html = renderMarkdown("[x](javascript:alert(1))", ENV);
    // O esquema pode aparecer como TEXTO literal; o que não pode é o link.
    expect(html).not.toContain("href=");
    expect(html).not.toContain("<a");
  });

  it("data:, vbscript: e esquemas desconhecidos (ftp:) perdem o href", () => {
    expect(renderMarkdown("[x](data:text/html;base64,PHN2Zz4=)", ENV)).not.toContain("href=");
    expect(renderMarkdown("[x](vbscript:msgbox(1))", ENV)).not.toContain("href=");
    const ftp = renderMarkdown("[x](ftp://example.com/a)", ENV);
    expect(ftp).not.toContain("href=");
    expect(ftp).toContain(">x</a>"); // vira texto, sem href
  });

  it("http, https, mailto, relativos e âncoras seguem com href", () => {
    expect(renderMarkdown("[a](https://example.com)", ENV)).toContain('href="https://example.com');
    expect(renderMarkdown("[b](http://example.com)", ENV)).toContain('href="http://example.com');
    expect(renderMarkdown("[c](mailto:a@b.c)", ENV)).toContain('href="mailto:a@b.c');
    expect(renderMarkdown("[d](./y.md)", ENV)).toContain('href="./y.md"');
    expect(renderMarkdown("[e](/abs/paths)", ENV)).toContain('href="/abs/paths"');
    expect(renderMarkdown("[f](#sec)", ENV)).toContain('href="#sec"');
  });

  it("a sonda remove espaços/controles antes de ler o esquema (bypass java+quebra de linha+script:)", () => {
    // O navegador normaliza espaços dentro de URLs: a sonda de `isSafeLinkHref`
    // faz o mesmo antes de ler o esquema.
    expect(isSafeLinkHref("java\nscript:alert(1)")).toBe(false);
    expect(isSafeLinkHref("java\tscript:alert(1)")).toBe(false);
    expect(isSafeLinkHref("JAVASCRIPT:alert(1)")).toBe(false);
    expect(isSafeLinkHref("https://example.com")).toBe(true);
    expect(isSafeLinkHref("mailto:a@b.c")).toBe(true);
    expect(isSafeLinkHref("./x.md")).toBe(true);
    expect(isSafeLinkHref("/s/default/scratch/pages/x.md")).toBe(true);
    expect(isSafeLinkHref("#sec")).toBe(true);
  });
});

// F2 (correção 1): a resolução de links relativos roda ANTES da allowlist de
// esquemas — `foo:bar.md` e variantes voltam a resolver como em `ed598f2`;
// esquemas perigosos (inclusive disfarçados de relativo) seguem sem href.
describe("F2: dois-pontos em links relativos com contexto de página", () => {
  const PAGE = { ...ENV, pagePath: "business/index.md" };

  it("foo:bar.md resolve para a rota da página (como em ed598f2)", () => {
    expect(renderMarkdown("[x](foo:bar.md)", PAGE)).toContain(
      'href="/s/default/scratch/pages/business/foo%3Abar.md"',
    );
  });

  it("dir:foo/bar.md, ./foo:bar.md, ../foo:bar.md e dir/foo:bar.md resolvem", () => {
    expect(renderMarkdown("[x](dir:foo/bar.md)", PAGE)).toContain(
      'href="/s/default/scratch/pages/business/dir%3Afoo/bar.md"',
    );
    expect(renderMarkdown("[x](./foo:bar.md)", PAGE)).toContain(
      'href="/s/default/scratch/pages/business/foo%3Abar.md"',
    );
    expect(renderMarkdown("[x](../foo:bar.md)", PAGE)).toContain(
      'href="/s/default/scratch/pages/foo%3Abar.md"',
    );
    expect(renderMarkdown("[x](dir/foo:bar.md)", PAGE)).toContain(
      'href="/s/default/scratch/pages/business/dir/foo%3Abar.md"',
    );
  });

  it("esquema real seguido de .md continua sem href de esquema (javascript:alert(1)//x.md)", () => {
    const html = renderMarkdown("[x](javascript:alert(1)//x.md)", PAGE);
    // O parêntese desbalanceado do `alert(1)` quebra o link do markdown-it (o
    // resto vira texto + um artefato `//x.md` protocol-relative idêntico ao
    // `ed598f2`); o invariável é não haver href de esquema perigoso.
    expect(html).not.toContain('href="javascript');
    expect(html).not.toContain('href="data:');
  });

  it("variantes hostis de esquema (entidades, espaços, unicode) nunca geram href executável", () => {
    for (const source of [
      "[x](JaVaScRiPt:alert(1))",
      "[x](java&#x09;script:alert(1))",
      "[x](java&Tab;script:alert(1))",
      "[x](java&#9;script:alert(1))",
      "[x](java&#x9;script:alert(1))",
      "[x](javascript&colon;alert(1))",
      "[x](java&NewLine;script:alert(1))",
      "[x](java%0Ascript:alert(1))",
      "[x](java script:alert(1))",
      "[x](java\u00a0script:alert(1))",
      "[x](vbscript:msgbox(1))",
      "[x](data:text/html;base64,PHN2Zz4=)",
    ]) {
      const html = renderMarkdown(source, PAGE);
      // Nenhum href com esquema executável cru. Variantes que o markdown-it
      // codifica (`java%09script:`) são inertes: `%` invalida o esquema no
      // navegador, que resolve tudo como caminho relativo.
      expect(html, source).not.toContain('href="javascript');
      expect(html, source).not.toContain('href="data:');
      expect(html, source).not.toContain('href="vbscript');
      expect(html, source).not.toContain('href="JaVaScRiPt');
    }
  });

  it("sem contexto de página, href com dois-pontos vira texto (esquema não confiável)", () => {
    // Sem `pagePath` não há como resolver: o href cru com esquema é descartado
    // em vez de seguir para o navegador (default seguro; documentado no relatório).
    expect(renderMarkdown("[x](foo:bar.md)", ENV)).not.toContain("href=");
  });

  it("wikilink com esquema perigoso nunca vira href de esquema", () => {
    const html = renderMarkdown("[[vbscript:alert(1)]]", PAGE);
    // O `resolveWikilink` trata `vbscript` como qualificador de escopo e emite
    // rota interna (o rótulo do link pode conter o texto cru — seguro); o
    // invariável é não haver href de esquema.
    expect(html).not.toContain('href="vbscript');
    if (html.includes("href=")) {
      expect(html).toMatch(/href="\/s\//);
    }
  });
});

describe("renderMarkdown: tarefas viram caixas", () => {
  it("`- [ ]` e `- [x]` viram checkbox desativada sem o marcador", () => {
    expect(renderMarkdown("- [ ] comprar")).toContain(
      '<input class="task-checkbox" type="checkbox" disabled aria-label="comprar">',
    );
    expect(renderMarkdown("- [ ] comprar")).not.toContain("[ ]");
    const done = renderMarkdown("- [x] pagar");
    expect(done).toContain('type="checkbox" disabled checked aria-label="pagar"');
    expect(done).not.toContain("[x]");
  });

  it("aceita `[X]` maiúsculo e tarefa vazia sem texto", () => {
    expect(renderMarkdown("- [X] feita")).toContain('disabled checked aria-label="feita"');
    const empty = renderMarkdown("- [ ]");
    expect(empty).toContain('<input class="task-checkbox" type="checkbox" disabled');
    expect(empty).not.toContain("[ ]");
    expect(empty).not.toContain(">[ ]<");
  });

  it("vale em lista numerada, aninhada, dentro de citação e com parágrafo no item", () => {
    expect(renderMarkdown("1. [ ] um")).toContain('aria-label="um"');
    const nested = renderMarkdown("- pai\n  - [ ] filho");
    expect(nested).toContain('aria-label="filho"');
    expect(nested).not.toContain("[ ]");
    expect(renderMarkdown("> - [ ] dentro")).toContain('aria-label="dentro"');
    const loose = renderMarkdown("- [ ] um\n\n  segundo");
    expect(loose).toContain('aria-label="um"');
    expect(loose).toContain("segundo");
  });

  it("nome acessível é o texto do item, com negrito, link e código", () => {
    const html = renderMarkdown("- [ ] **negrito** e [link](https://exemplo.test) e `código`");
    expect(html).toContain('aria-label="negrito e link e código"');
    expect(html).toContain("<strong>negrito</strong>");
    expect(html).toContain('href="https://exemplo.test"');
  });

  it("nome acessível junta as linhas com espaço e inclui o texto do [[link]]", () => {
    expect(renderMarkdown("- [ ] um\n  dois")).toContain('aria-label="um dois"');
    expect(renderMarkdown("- [ ] ver [[notes/b|Bê]]", ENV)).toContain('aria-label="ver Bê"');
    expect(renderMarkdown("- [ ] ![o mapa](mapa.png)")).toContain('aria-label="o mapa"');
    expect(renderMarkdown("- [ ] A &amp; B")).toContain('aria-label="A &amp; B"');
    expect(renderMarkdown("- [ ] &lt;b&gt;x&lt;/b&gt;")).toContain('aria-label="&lt;b&gt;x&lt;/b&gt;"');
  });

  it("nome acessível com HTML e aspas sai escapado", () => {
    const html = renderMarkdown('- [ ] comprar "leite" <b>agora</b> & depois');
    expect(html).toContain('aria-label="comprar &quot;leite&quot; &lt;b&gt;agora&lt;/b&gt; &amp; depois"');
    expect(html).not.toContain('aria-label="comprar "leite"');
  });

  it("não muda `[ ]` em código, no meio do texto nem `[x](url)`", () => {
    expect(renderMarkdown("Use `[ ]` aqui.")).not.toContain("task-checkbox");
    expect(renderMarkdown("Texto com [ ] no meio.")).not.toContain("task-checkbox");
    const link = renderMarkdown("- [x](https://exemplo.test)");
    expect(link).not.toContain("task-checkbox");
    expect(link).toContain('href="https://exemplo.test"');
    expect(renderMarkdown("- [ ]um")).not.toContain("task-checkbox");
    expect(renderMarkdown("- `[ ]` literal")).not.toContain("task-checkbox");
    expect(renderMarkdown("- `[x]` literal")).not.toContain("task-checkbox");
  });
});

describe("renderMarkdown: pagePath vazio", () => {
  it("pagePath \"\" (raiz do projeto, contexto do painel) resolve ./x.md", () => {
    expect(renderMarkdown("[x](./x.md)", { ...ENV, pagePath: "" })).toContain(
      'href="/s/default/scratch/pages/x.md"',
    );
    expect(renderMarkdown("[x](./dir/)", { ...ENV, pagePath: "" })).toContain(
      'href="/s/default/scratch?q=dir%2F"',
    );
  });
});

describe("imagens: só a embutida é carregada", () => {
  const read = (source: string) => new DOMParser().parseFromString(renderMarkdown(source, { ...ENV, pagePath: "notes/a.md" }), "text/html").body;

  it.each([
    "https://evil.example/x.png?q=segredo",
    "http://evil.example/x.png",
    "//evil.example/x.png",
    "HTTPS://evil.example/x.png",
  ])("a de fora vira link, sem pedido: %s", (src) => {
    const body = read(`Veja ![o mapa](${src}) aqui.`);
    expect(body.querySelector("img")).toBeNull();
    const link = body.querySelector("a")!;
    expect(link.getAttribute("href")).toBe(src);
    expect(link.rel).toBe("noreferrer noopener");
    expect(link.target).toBe("_blank");
    expect(body.textContent!.trim()).toBe("Veja Image: o mapa aqui.");
  });

  it.each(["foto.png", "./foto.png", "../foto.png", "/admin/status", "https:evil.example/x.png", "\\\\evil.example/x.png", "data:image/svg+xml;base64,AA==", "ftp://evil.example/x.png"])(
    "a relativa e as demais viram texto: %s",
    (src) => {
      const body = read(`![o mapa](${src})`);
      expect(body.querySelector("img, a")).toBeNull();
      expect(body.textContent).toContain("o mapa");
    },
  );

  it("a embutida aparece", () => {
    expect(read("![ponto](data:image/png;base64,AA==)").querySelector("img")!.getAttribute("src")).toBe("data:image/png;base64,AA==");
  });

  it("dentro de um link, fica o link da página com o texto da imagem", () => {
    const body = read("[![selo](https://evil.example/s.svg)](https://a.com) e ![b](https://evil.example/b.png)");
    expect([...body.querySelectorAll("a")].map((link) => [link.getAttribute("href"), link.textContent])).toEqual([
      ["https://a.com", "Image: selo"],
      ["https://evil.example/b.png", "Image: b"],
    ]);
    expect(body.querySelector("img, a a")).toBeNull();
  });

  it("sem descrição mostra o endereço, e nada do texto vira marcação", () => {
    expect(read("![](foto.png)").textContent!.trim()).toBe("Image: foto.png");
    const body = read('![<b onclick="x">"](https://evil.example/a"b.png)');
    expect(body.querySelector("b, [onclick], img")).toBeNull();
    expect(body.textContent).toContain('<b onclick="x">');
  });

  it("referência no fim do texto segue a mesma regra", () => {
    expect(read("![mapa][m]\n\n[m]: https://evil.example/x.png\n").querySelector("img")).toBeNull();
  });
});
