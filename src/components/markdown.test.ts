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
