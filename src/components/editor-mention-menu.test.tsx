import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import StarterKit from "@tiptap/starter-kit";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditorMentionMenu } from "~/components/editor-mention-menu";
import { tableExtensions } from "~/lib/editor-table";
import { linksAsText, wikilinkExtension } from "~/lib/editor-mention";
import { restoreWikilinks } from "~/lib/visual-fit";

Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};

const env = { pagePath: "notes/page.md", project: "alpha", workspace: "default" };

interface Held {
  query: string;
  signal: AbortSignal | null | undefined;
  resolve: (response: Response) => void;
}

const state = {
  held: new Map<string, Held>(),
  hold: new Set<string>(),
  names: {} as Record<string, unknown>,
  projects: [
    { last_updated: "2026-12-03T00:00:00Z", page_count: 1, project_name: "alpha", workspace_name: "default" },
    { last_updated: "2026-12-02T00:00:00Z", page_count: 1, project_name: "beta", workspace_name: "default" },
  ],
  recent: {
    alpha: [{ kind: "note", path: "notes/a.md", tier: "core", title: "Alpha notes", updated_at: "2026-12-01T00:00:00Z" }],
    beta: [{ kind: "note", path: "notes/b.md", tier: "core", title: "Beta plan", updated_at: "2026-12-05T00:00:00Z" }],
  } as Record<string, unknown[]>,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" }, status });

function fetchStub(url: string, init?: RequestInit): Promise<Response> | Response {
  const at = new URL(url, "http://localhost");
  if (at.pathname.endsWith("/api/v1/projects")) return json(state.projects);
  if (at.pathname.endsWith("/api/v1/names")) {
    const query = at.searchParams.get("q")!;
    if (state.hold.has(query)) {
      return new Promise<Response>((resolve) => state.held.set(query, { query, resolve, signal: init?.signal }));
    }
    const found = state.names[query];
    if (found === undefined) return json({ error: "not found" }, 404);
    return found instanceof Response ? found : json(found);
  }
  const recent = /\/api\/v1\/workspaces\/([^/]+)\/projects\/([^/]+)\/recent/.exec(at.pathname);
  if (recent) return json(state.recent[recent[2]!] ?? []);
  return json({ error: "not found" }, 404);
}

const hit = (title: string, project = "alpha", path = "notes/precos.md") => ({
  path,
  project,
  title,
  workspace: "default",
});

function makeEditor(content: string): { editor: Editor; element: HTMLDivElement } {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, wikilinkExtension(env), ...tableExtensions],
  });
  return { editor, element };
}

function destroy(made: { editor: Editor; element: HTMLDivElement }) {
  made.editor.destroy();
  made.element.remove();
}

function mountMenu(editor: Editor, enabled: () => boolean) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <EditorMentionMenu
          editor={() => editor}
          enabled={enabled}
          pagePath={env.pagePath}
          project={env.project}
          workspace={env.workspace}
        />
      </QueryClientProvider>
    ),
    host,
  );
  return { client, dispose, host };
}

const menu = () => document.querySelector<HTMLElement>('[data-testid="editor-mentions"]');
const options = () =>
  [...(menu()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map((option) =>
    [...option.querySelectorAll("span > span")].map((line) => line.textContent).join(" | "),
  );

async function until(check: () => void): Promise<void> {
  await vi.waitFor(() => {
    flush();
    check();
  }, { timeout: 4000 });
}

function focusEnd(editor: Editor) {
  editor.view.dom.focus();
  editor.view.dispatch(
    editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(editor.state.doc.content.size), -1)),
  );
}

function typeText(editor: Editor, text: string) {
  const { from } = editor.state.selection;
  editor.view.dispatch(editor.state.tr.insertText(text, from));
  flush();
}

function key(editor: Editor, name: string) {
  editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: name }));
  flush();
}

const written = (editor: Editor) => restoreWikilinks(editor.markdown!.serialize(linksAsText(editor.getJSON()))).trim();

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(fetchStub));
  state.held.clear();
  state.hold.clear();
  state.names = { pre: { pages: [hit("Preços do mês")], projects: [] } };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("editor-mention-menu", () => {
  it("abre com @ e lista as páginas recentes com o lugar na segunda linha", async () => {
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@");
      await until(() => expect(options().length).toBeGreaterThan(0));
      expect(options()).toContain("Beta plan | default/beta");
      expect(options()).toContain("Alpha notes | default/alpha");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("não abre em e-mail nem em código", async () => {
    const made = makeEditor("a");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@b");
      await new Promise((resolve) => setTimeout(resolve, 100));
      flush();
      expect(menu()).toBeNull();
    } finally {
      mounted.dispose();
      destroy(made);
    }

    const coded = makeEditor("Use `@` aqui.");
    const mounted2 = mountMenu(coded.editor, enabled);
    try {
      coded.editor.view.dom.focus();
      let pos = -1;
      coded.editor.state.doc.descendants((node, at) => {
        if (pos === -1 && node.isText && node.marks.some((mark) => mark.type.name === "code")) pos = at + 1;
        return pos === -1;
      });
      expect(pos).not.toBe(-1);
      coded.editor.view.dispatch(coded.editor.state.tr.setSelection(TextSelection.create(coded.editor.state.doc, pos)));
      typeText(coded.editor, "pre");
      await new Promise((resolve) => setTimeout(resolve, 100));
      flush();
      expect(menu()).toBeNull();
    } finally {
      mounted2.dispose();
      destroy(coded);
    }
  });

  it("escolhe por teclado: Enter insere o [[link]] e fecha", async () => {
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@pre");
      await until(() => expect(options()).toContain("Preços do mês | default/alpha"));
      await until(() => expect(menu()!.querySelector("[aria-busy]")).toBeNull());
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toBe("Texto [[notes/precos.md|Preços do mês]]");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  // `¤` marca onde a pessoa digita `@pre`; o resto da página não pode mudar.
  it.each([
    ["página vazia", "¤", "LINK"],
    ["título", "# ¤", "# LINK"],
    ["parágrafo depois de lista", "- item 1\n\n¤", "- item 1\n\nLINK"],
    ["parágrafo depois de citação", "> citação\n\n¤", "> citação\n\nLINK"],
    ["começo de item", "1. primeiro\n2. ¤", "1. primeiro\n2. LINK"],
    ["item dentro de item", "- a\n  - ¤\n- b", "- a\n  - LINK\n- b"],
    ["começo de célula", "| A | B |\n|---|---|\n| ¤ e [[a.md]] | 2 |", "| A | B |\n|---|---|\n| CELL e [[a.md]] | 2 |"],
    ["última célula", "| A | B |\n|---|---|\n| 1 | ¤ |\n\nfim", "| A | B |\n|---|---|\n| 1 | CELL |\n\nfim"],
    ["antes de quebra de linha", "antes ¤  \ndepois", "antes LINK  \ndepois"],
    ["depois de quebra de linha", "antes  \n¤", "antes  \nLINK"],
    ["antes de código", "antes ¤`codigo` fim", "antes LINK `codigo` fim"],
    ["antes de negrito", "antes ¤**negrito** fim", "antes LINK **negrito** fim"],
    ["dentro de negrito", "**antes ¤ depois**", "**antes LINK depois**"],
    ["entre espaços", "Texto ¤ mundo", "Texto LINK mundo"],
    ["depois de outros links", "[[a.md]] e [[b.md]] ¤", "[[a.md]] e [[b.md]] LINK"],
  ])("escolher troca só o que foi digitado: %s", async (_name, source, expected) => {
    const made = makeEditor(source);
    const mounted = mountMenu(made.editor, () => true);
    const plain = (text: string) => text.replace(/[ ]+$/gm, "");
    try {
      made.editor.view.dom.focus();
      let at = -1;
      made.editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text!.includes("¤")) at = pos + node.text!.indexOf("¤");
      });
      const { tr } = made.editor.state;
      made.editor.view.dispatch(tr.delete(at, at + 1).setSelection(TextSelection.create(tr.doc, at)));
      typeText(made.editor, "@pre");
      await until(() => expect(options()).toContain("Preços do mês | default/alpha"));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      const link = "[[notes/precos.md|Preços do mês]]";
      const wanted = makeEditor(expected.replace("LINK", link).replace("CELL", link.replace("|", "\\|")));
      expect(plain(written(made.editor))).toBe(plain(written(wanted.editor)));
      destroy(wanted);
      typeText(made.editor, "x");
      expect(made.editor.state.selection.$from.nodeBefore!.text).toMatch(/^ x/);
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("durante a composição de acento a lista espera, e abre quando ela termina", async () => {
    const made = makeEditor("Texto ");
    const mounted = mountMenu(made.editor, () => true);
    const composition = (type: string) => made.editor.view.dom.dispatchEvent(new CompositionEvent(type, { bubbles: true }));
    try {
      focusEnd(made.editor);
      composition("compositionstart");
      typeText(made.editor, "@pre");
      await new Promise((resolve) => setTimeout(resolve, 60));
      flush();
      expect(menu()).toBeNull();
      composition("compositionend");
      await until(() => expect(options()).toContain("Preços do mês | default/alpha"));
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("escolhe por clique", async () => {
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@pre");
      await until(() => expect(options()).toContain("Preços do mês | default/alpha"));
      menu()!.querySelectorAll<HTMLElement>('[role="option"]')[options().indexOf("Preços do mês | default/alpha")]!.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toBe("Texto [[notes/precos.md|Preços do mês]]");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("Enter com resultado antigo não escolhe; Esc fecha e mantém o texto", async () => {
    state.hold.add("pre");
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@");
      await until(() => expect(options().length).toBeGreaterThan(0));
      typeText(made.editor, "pre");
      await until(() => expect(state.held.has("pre")).toBe(true));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(written(made.editor)).toContain("@pre");
      expect(menu()).not.toBeNull();
      key(made.editor, "Escape");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toContain("@pre");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("depois de Esc com a busca pendente, Enter volta a quebrar a linha", async () => {
    state.hold.add("pre");
    const made = makeEditor("Texto ");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@pre");
      await until(() => expect(state.held.has("pre")).toBe(true));
      const blocks = made.editor.state.doc.childCount;
      key(made.editor, "Enter");
      expect(made.editor.state.doc.childCount).toBe(blocks);
      key(made.editor, "Escape");
      await until(() => expect(menu()).toBeNull());
      key(made.editor, "Enter");
      expect(made.editor.state.doc.childCount).toBe(blocks + 1);
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("busca que falha mostra o aviso e não some com o texto digitado", async () => {
    state.names = { x: json({ error: "boom" }, 500) as unknown as Record<string, unknown> };
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@x");
      await until(() => expect(menu()!.textContent).toContain("Could not search"));
      expect(written(made.editor)).toContain("@x");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("fechar cancela a busca em curso", async () => {
    state.hold.add("se");
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@se");
      await until(() => expect(state.held.has("se")).toBe(true));
      key(made.editor, "Escape");
      await until(() => expect(menu()).toBeNull());
      expect(state.held.get("se")!.signal?.aborted).toBe(true);
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("não abre no visual travado, e travar fecha a lista aberta", async () => {
    const made = makeEditor("Texto ");
    const [enabled, setEnabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@");
      await until(() => expect(options().length).toBeGreaterThan(0));
      setEnabled(false);
      flush();
      expect(menu()).toBeNull();
      setEnabled(true);
      flush();
      typeText(made.editor, "x");
      setEnabled(false);
      flush();
      expect(menu()).toBeNull();
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("uma resposta antiga não troca a lista da nova", async () => {
    state.hold.add("pre");
    state.hold.add("prec");
    const made = makeEditor("Texto ");
    const [enabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@pre");
      await until(() => expect(state.held.has("pre")).toBe(true));
      typeText(made.editor, "c");
      await until(() => expect(state.held.has("prec")).toBe(true));
      state.held.get("prec")!.resolve(json({ pages: [hit("Novo", "alpha", "notes/novo.md")], projects: [] }));
      await until(() => expect(options()).toContain("Novo | default/alpha"));
      state.held.get("pre")!.resolve(json({ pages: [hit("Velho", "alpha", "notes/velho.md")], projects: [] }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(options()).toEqual(["Novo | default/alpha"]);
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });
});
