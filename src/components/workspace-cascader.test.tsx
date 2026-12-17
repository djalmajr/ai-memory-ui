import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fechar o cascader com o debounce pendente não pode religar a busca: o
// `close()` cancela o timer de 200 ms junto com os sinais (`query`,
// `searchTerm`). Sem o cancelamento, o timer disparado depois do fechamento
// religava a visão de busca com o termo velho (input vazio + lista filtrada
// ao reabrir — corrida `cascader-stale-debounce-after-pick`; token Tear no
// cabeçalho de `workspace-cascader.tear.tsx`).

import type { WorkspaceWithProjects } from "~/lib/types";

import { WorkspaceProjectCascader } from "./workspace-cascader";

const WORKSPACES: WorkspaceWithProjects[] = [
  {
    current: true,
    last_updated: "2026-05-20T14:30:00Z",
    page_count: 15,
    project_count: 2,
    workspace_name: "apex",
    projects: [
      { last_updated: null, page_count: 9, project_name: "api", workspace_name: "apex" },
      { last_updated: null, page_count: 6, project_name: "web", workspace_name: "apex" },
    ],
  },
  {
    current: false,
    last_updated: "2026-05-19T09:00:00Z",
    page_count: 4,
    project_count: 1,
    workspace_name: "labs",
    projects: [{ last_updated: null, page_count: 4, project_name: "beta", workspace_name: "labs" }],
  },
];

// jsdom não tem ResizeObserver nem layout. O stub DISPARA o callback com um
// tamanho de viewport (400×320): sem isso o virtualizer mede altura 0 e não
// fatia linhas — o que se prova aqui é o `close()`, não o layout.
globalThis.ResizeObserver ??= class {
  #cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) {
    this.#cb = cb;
  }
  observe(el: Element) {
    this.#cb(
      [
        {
          target: el,
          borderBoxSize: [{ inlineSize: 400, blockSize: 320 }],
          contentBoxSize: [{ inlineSize: 400, blockSize: 320 }],
          contentRect: { width: 400, height: 320, top: 0, left: 0, right: 400, bottom: 320, x: 0, y: 0, toJSON: () => ({}) },
          devicePixelContentBoxSize: [{ inlineSize: 400, blockSize: 320 }],
        },
      ] as ResizeObserverEntry[],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("WorkspaceProjectCascader: debounce × close", () => {
  it("fechar com o debounce pendente não religa a busca ao reabrir", async () => {
    vi.useFakeTimers();
    const rectSpy = vi
      .spyOn(Element.prototype, "getBoundingClientRect")
      .mockReturnValue({ height: 320, width: 400, top: 0, left: 0, right: 400, bottom: 320, x: 0, y: 0, toJSON: () => ({}) });
    void rectSpy;

    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <WorkspaceProjectCascader
          currentProject="api"
          currentWorkspace="apex"
          onSelectProject={() => {}}
          onSelectWorkspace={() => {}}
          workspaces={WORKSPACES}
        />
      ),
      host,
    );
    // Primeiro flush (montagem + memos do virtualizer).
    await vi.advanceTimersByTimeAsync(0);

    const trigger = document.querySelector<HTMLButtonElement>('[data-testid="workspace-switcher"]');
    expect(trigger, "gatilho do cascader").toBeDefined();
    trigger!.click();
    await vi.advanceTimersByTimeAsync(0);

    const content = document.querySelector('[data-testid="workspace-cascader-content"]');
    expect(content, "conteúdo do cascader aberto").toBeDefined();
    const input = content!.querySelector<HTMLInputElement>('input[type="text"]');
    expect(input, "campo de busca").not.toBeNull();

    // Digita dentro da janela de 200 ms e fecha (pick numa linha de
    // workspace) ANTES do debounce disparar.
    input!.value = "ap";
    input!.dispatchEvent(new Event("input", { bubbles: true }));
    await vi.advanceTimersByTimeAsync(0);

    const apexRow = Array.from(content!.querySelectorAll("button")).find((b) =>
      b.querySelector("strong")?.textContent?.includes("apex"),
    );
    expect(apexRow, "linha do workspace apex").toBeDefined();
    apexRow!.click(); // pickWorkspace → close() + onSelectWorkspace
    await vi.advanceTimersByTimeAsync(0);

    // Passa a janela do debounce: sem o cancelamento no `close()`, o timer
    // dispararia aqui e religaria a busca com "ap".
    await vi.advanceTimersByTimeAsync(300);

    // Reabre: a visão de busca NÃO pode estar ativa (dois colunas de volta)
    // e o input começa vazio.
    trigger!.click();
    await vi.advanceTimersByTimeAsync(0);

    const reopened = document.querySelector('[data-testid="workspace-cascader-content"]');
    expect(reopened, "conteúdo reaberto").toBeDefined();
    const reopenedInput = reopened!.querySelector<HTMLInputElement>('input[type="text"]');
    expect(reopenedInput?.value, "input vazio ao reabrir").toBe("");
    expect(
      reopened!.querySelector(".grid"),
      "visão de dois colunas (busca não religada)",
    ).not.toBeNull();
    dispose();
  });
});