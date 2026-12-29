import { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import { Markdown } from "@tiptap/markdown";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import StarterKit from "@tiptap/starter-kit";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { EditorMenu } from "~/components/editor-menu";
import { taskExtensions } from "~/lib/editor-tasks";
import { tableExtensions } from "~/lib/editor-table";
import { linksAsText } from "~/lib/editor-mention";
import { restoreWikilinks } from "~/lib/visual-fit";

Range.prototype.getClientRects ??= function (this: Range) {
  return [new DOMRect(this.startOffset, 0, this.endOffset - this.startOffset, 20)] as unknown as DOMRectList;
};
Element.prototype.scrollIntoView ??= function () {};

const env = { pagePath: "notes/page.md", project: "alpha", workspace: "default" };

function makeEditor(content: string): { editor: Editor; element: HTMLDivElement } {
  const element = document.createElement("div");
  document.body.appendChild(element);
  const editor = new Editor({
    content,
    contentType: "markdown",
    element,
    extensions: [StarterKit, Markdown, ...taskExtensions, ...tableExtensions],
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
        <EditorMenu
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
  return { dispose, host };
}

const menu = () => document.querySelector<HTMLElement>('[data-testid="editor-slash"]');
const mentionMenu = () => document.querySelector<HTMLElement>('[data-testid="editor-mentions"]');
const options = () =>
  [...(menu()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map((option) => option.textContent);
const mentionOptions = () =>
  [...(mentionMenu()?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])].map(
    (option) => [...option.querySelectorAll("span > span")].map((line) => line.textContent).join(" | "),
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

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" }, status });

function fetchStub(url: string): Response {
  const at = new URL(url, "http://localhost");
  if (at.pathname.endsWith("/api/v1/projects")) {
    return json([
      { last_updated: "2026-12-03T00:00:00Z", page_count: 1, project_name: "alpha", workspace_name: "default" },
    ]);
  }
  const recent = /\/api\/v1\/workspaces\/([^/]+)\/projects\/([^/]+)\/recent/.exec(at.pathname);
  if (recent) {
    return json([{ kind: "note", path: "notes/a.md", tier: "core", title: "Alpha notes", updated_at: "2026-12-01T00:00:00Z" }]);
  }
  return json({ error: "not found" }, 404);
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(fetchStub));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("editor-menu: /", () => {
  it("abre com / no começo do bloco e lista as onze opções na ordem", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/");
      await until(() => expect(options()).toHaveLength(11));
      expect(options()).toEqual([
        "Text",
        "Heading 1",
        "Heading 2",
        "Heading 3",
        "Bullet list",
        "Ordered list",
        "Task list",
        "Quote",
        "Code",
        "Table",
        "Divider",
      ]);
      expect(menu()!.querySelector('[role="listbox"]')).not.toBeNull();
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("/tarefa e Enter insere a tarefa desmarcada", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/tarefa");
      await until(() => expect(options()).toEqual(["Task list"]));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toBe("- [ ]");
      expect(made.editor.state.doc.child(0).type.name).toBe("taskList");
      expect(made.editor.state.doc.child(0).child(0).attrs.checked).toBe(false);
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("/tab e Enter insere a tabela com o cursor na primeira célula", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/tab");
      await until(() => expect(options()).toEqual(["Table"]));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toContain("|");
      expect(made.editor.state.doc.child(0).type.name).toBe("table");
      expect(made.editor.state.selection.$from.node(-1).type.name).toBe("tableHeader");
      expect(made.editor.state.selection.$from.parent.type.name).toBe("paragraph");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("/h2 e Enter vira Título 2, sem sobrar o /", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(made.editor.state.doc.child(0).type.name).toBe("heading");
      expect(made.editor.state.doc.child(0).attrs.level).toBe(2);
      expect(written(made.editor)).not.toContain("/");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("escolher com texto depois do / mantém o texto no bloco novo", async () => {
    const made = makeEditor("depois");
    const mounted = mountMenu(made.editor, () => true);
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 1)));
      typeText(made.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(written(made.editor)).toBe("## depois");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("dentro de citação abre e vira título dentro dela", async () => {
    const made = makeEditor("> depois");
    const mounted = mountMenu(made.editor, () => true);
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 2)));
      typeText(made.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(written(made.editor)).toBe("> ## depois");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("não abre no meio da frase, em e/ou, em caminho, em lista, em célula ou em código", async () => {
    const cases: Array<[string, number]> = [
      ["Texto ", 7],
      ["e/ou", 5],
      ["cd /data", 9],
      ["- item", 3],
      ["| A |\n|---|\n| 1 |", 12],
      ["```\ncode\n```", 5],
    ];
    for (const [content, pos] of cases) {
      const made = makeEditor(content);
      const mounted = mountMenu(made.editor, () => true);
      try {
        made.editor.view.dom.focus();
        made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, pos)));
        typeText(made.editor, "/h2");
        await new Promise((resolve) => setTimeout(resolve, 100));
        flush();
        expect(menu(), content).toBeNull();
      } finally {
        mounted.dispose();
        destroy(made);
      }
    }
  });

  it("sem resultado fecha a lista e mantém o texto digitado", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/zzz");
      await until(() => expect(menu()).toBeNull());
      expect(written(made.editor)).toBe("/zzz");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("Esc fecha e mantém o texto; Tab escolhe", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      key(made.editor, "Escape");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toBe("/h2");
      key(made.editor, "Tab");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      // Tab após Esc é a tecla do editor: a lista reabre ou o Tab anda de
      // foco; o texto digitado continua intacto.
      expect(written(made.editor)).toContain("/h2");
    } finally {
      mounted.dispose();
      destroy(made);
    }

    const second = makeEditor("");
    const mounted2 = mountMenu(second.editor, () => true);
    try {
      focusEnd(second.editor);
      typeText(second.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      key(second.editor, "Tab");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(menu()).toBeNull();
      expect(second.editor.state.doc.child(0).type.name).toBe("heading");
    } finally {
      mounted2.dispose();
      destroy(second);
    }
  });

  it("um desfazer devolve o texto digitado", async () => {
    const made = makeEditor("");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(made.editor.state.doc.child(0).type.name).toBe("heading");
      made.editor.commands.undo();
      expect(written(made.editor)).toBe("/h2");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("não abre no visual travado, e travar fecha a lista aberta", async () => {
    const made = makeEditor("");
    const [enabled, setEnabled] = createSignal(true);
    const mounted = mountMenu(made.editor, enabled);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "/");
      await until(() => expect(options()).toHaveLength(11));
      setEnabled(false);
      flush();
      expect(menu()).toBeNull();
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("depois de uma quebra de linha o / é texto, e nada que vem antes se perde", async () => {
    const made = makeEditor("antes  \ndepois");
    const mounted = mountMenu(made.editor, () => true);
    try {
      made.editor.view.dom.focus();
      made.editor.view.dispatch(made.editor.state.tr.setSelection(TextSelection.create(made.editor.state.doc, 7)));
      typeText(made.editor, "/h2");
      await new Promise((resolve) => setTimeout(resolve, 100));
      flush();
      expect(menu()).toBeNull();
      expect(written(made.editor)).toBe("antes  \n/h2depois");
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });

  it("o campo fica ligado à lista enquanto a pessoa digita, com @ e com /", async () => {
    for (const [typed, list] of [["@al", mentionMenu], ["/h2", menu]] as const) {
      const made = makeEditor("");
      const mounted = mountMenu(made.editor, () => true);
      try {
        focusEnd(made.editor);
        for (const char of typed) {
          typeText(made.editor, char);
          await until(() => expect(list()).not.toBeNull());
          const owned = made.editor.view.dom.getAttribute("aria-controls");
          expect(owned, typed).not.toBeNull();
          expect(list()!.querySelector(`#${owned}`), typed).not.toBeNull();
        }
      } finally {
        mounted.dispose();
        destroy(made);
      }
    }
  });

  it("@ e / convivem: fecha um, o outro abre", async () => {
    const made = makeEditor("Texto ");
    const mounted = mountMenu(made.editor, () => true);
    try {
      focusEnd(made.editor);
      typeText(made.editor, "@");
      await until(() => expect(mentionOptions()).toContain("Alpha notes | default/alpha"));
      expect(menu()).toBeNull();
      key(made.editor, "Escape");
      await until(() => expect(mentionMenu()).toBeNull());
      // Novo parágrafo vazio e abre o `/` no começo dele.
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      typeText(made.editor, "/h2");
      await until(() => expect(options()).toEqual(["Heading 2"]));
      expect(mentionMenu()).toBeNull();
      key(made.editor, "Enter");
      await new Promise((resolve) => setTimeout(resolve, 0));
      flush();
      expect(made.editor.state.doc.child(1).type.name).toBe("heading");
      expect(made.editor.state.doc.child(1).attrs.level).toBe(2);
    } finally {
      mounted.dispose();
      destroy(made);
    }
  });
});
