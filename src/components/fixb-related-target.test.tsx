import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// Grupo 6 da fatia B1 (r7-F12, J5-F1, J11-F1): o botão de relação e o item
// "Alvo da ligação" navegavam com o escopo ATUAL — um alvo em outro projeto
// caía em `/s/<ws atual>/<proj atual>/pages/<alvo>` → "page not found". A
// API já devolve `workspace`/`project` do alvo em `links`/`backlinks`; a
// navegação passa a usar o escopo do alvo, com prefixo `/s/`.

const h = vi.hoisted(() => ({
  navigations: [] as Array<{ params?: unknown; search?: unknown; to?: string }>,
  softNavs: [] as string[],
}));

vi.mock("~/components/parent-link", async () => ({ ParentLink: (await import("@tanstack/solid-router")).Link }));
vi.mock("@tanstack/solid-router", () => ({
  Link: (props: { children?: unknown }) => <a>{props.children as never}</a>,
  useNavigate: () =>
    (options: { params?: unknown; search?: unknown; to?: string }) => {
      h.navigations.push(options);
      return Promise.resolve();
    },
}));

// `pageCopyText` vem do shell (módulo pesado); o leitor só o usa no botão
// de copiar do breadcrumb de caminho, fora deste teste.
vi.mock("~/components/shell", () => ({
  pageCopyText: (path: string) => path,
}));

import { PageReader } from "~/components/page-reader";
import type { ApiPage, RelatedPage } from "~/lib/types";
import * as m from "~/paraglide/messages";

const CURRENT = { workspace: "e2e-ws", project: "e2e-proj" };

function page(links: RelatedPage[], backlinks: RelatedPage[]): ApiPage {
  return {
    backlinks,
    body_markdown: "# A\n\ncorpo com [[e2e-other:notes/e2e-link-target.md]].\n",
    created_at: "2026-01-01T00:00:00Z",
    frontmatter: {},
    id: "p1",
    kind: "note",
    links,
    path: "notes/e2e-link.md",
    pinned: false,
    project: CURRENT.project,
    supersedes: null,
    tier: "semantic",
    title: "A",
    updated_at: "2026-01-01T00:00:00Z",
    workspace: CURRENT.workspace,
  };
}

function clickRelationButton(title: string): void {
  const button = Array.from(document.querySelectorAll("button")).find(
    (el) => (el.textContent ?? "").includes(title),
  );
  if (!button) throw new Error(`botão de relação '${title}' não encontrado`);
  button.click();
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
  h.navigations.length = 0;
  h.softNavs.length = 0;
});

describe("scope-wiki-page-list: o link de relação usa o escopo do alvo e o prefixo /s/", () => {
  it("alvo em outro projeto: navega para /s/ do alvo, não do escopo atual", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <PageReader
          onNavigate={(path) => h.softNavs.push(path)}
          page={page(
            [
              {
                kind: "note",
                path: "notes/e2e-link-target.md",
                project: "e2e-other",
                title: "Alvo da ligação",
                workspace: "e2e-ws",
              },
            ],
            [],
          )}
        />
      ),
      host,
    );
    await new Promise((r) => setTimeout(r, 0));

    clickRelationButton("Alvo da ligação");

    expect(h.navigations).toHaveLength(1);
    expect(h.navigations[0]).toEqual({
      params: {
        _splat: "notes/e2e-link-target.md",
        project: "e2e-other",
        workspace: "e2e-ws",
      },
      search: {},
      to: "/s/$workspace/$project/pages/$",
    });
    // O soft-nav do escopo atual NÃO foi usado (era o defeito: escopo atual
    // + path do alvo → page not found).
    expect(h.softNavs).toHaveLength(0);
    dispose();
  });

  it("alvo no projeto atual: soft-nav no escopo atual (controle)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <PageReader
          onNavigate={(path) => h.softNavs.push(path)}
          page={page(
            [],
            [
              {
                kind: "note",
                path: "notes/here.md",
                project: CURRENT.project,
                title: "Referência local",
                workspace: CURRENT.workspace,
              },
            ],
          )}
        />
      ),
      host,
    );
    await new Promise((r) => setTimeout(r, 0));

    clickRelationButton("Referência local");

    expect(h.softNavs).toEqual(["notes/here.md"]);
    expect(h.navigations).toHaveLength(0);
    dispose();
  });

  it("item sem escopo na API: cai no escopo atual (compatibilidade)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <PageReader
          onNavigate={(path) => h.softNavs.push(path)}
          page={page(
            [{ kind: "note", path: "notes/old.md", title: "Legado" }],
            [],
          )}
        />
      ),
      host,
    );
    await new Promise((r) => setTimeout(r, 0));

    clickRelationButton("Legado");

    expect(h.softNavs).toEqual(["notes/old.md"]);
    expect(h.navigations).toHaveLength(0);
    dispose();
  });

  it("wikilink entre projetos no corpo: soft-nav para /s/ do alvo", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <PageReader onNavigate={(path) => h.softNavs.push(path)} page={page([], [])} />,
      host,
    );
    await new Promise((r) => setTimeout(r, 0));

    const anchor = document.querySelector<HTMLAnchorElement>("a.wikilink");
    if (!anchor) throw new Error("wikilink não renderizado");
    // `[[e2e-other:...]]` qualifica o projeto; o workspace herda o da página.
    expect(anchor.dataset.ws).toBe("e2e-ws");
    expect(anchor.dataset.proj).toBe("e2e-other");
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));

    expect(h.navigations).toHaveLength(1);
    expect(h.navigations[0]).toEqual({
      params: {
        _splat: "notes/e2e-link-target.md",
        project: "e2e-other",
        workspace: "e2e-ws",
      },
      search: {},
      to: "/s/$workspace/$project/pages/$",
    });
    expect(h.softNavs).toHaveLength(0);
    dispose();
  });
});
describe("linha de versão do leitor", () => {
  it.each([
    ["notes/e2e-link.md", false],
    ["notes/old.md", true],
  ])("a página que substitui %s mostra a linha: %s", (supersedes, shown) => {
    const host = document.createElement("div");
    document.body.append(host);
    const dispose = render(
      () => <PageReader onNavigate={() => {}} page={{ ...page([], []), supersedes }} />,
      host,
    );
    flush();
    expect(host.textContent!.includes(`${m.reader_supersedes()} ${supersedes}`)).toBe(shown);
    dispose();
    host.remove();
  });
});
