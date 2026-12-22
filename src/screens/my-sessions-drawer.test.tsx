import { render } from "@solidjs/web";

if (!HTMLElement.prototype.showPopover) {
  HTMLElement.prototype.showPopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
  HTMLElement.prototype.hidePopover = function (this: HTMLElement) {
    this.removeAttribute("popover");
  };
}
Object.defineProperty(HTMLElement.prototype, "checkVisibility", {
  configurable: true,
  value: () => true,
});
import { afterEach, describe, expect, it, vi } from "vitest";

// O painel de observações de "Minhas sessões" é um drawer modal
// (role="dialog", aria-modal): foco entra no painel ao abrir, Tab/Shift+Tab
// circulam só dentro dele (o mesmo `trapTabFocus` do ConfirmDialog), Esc
// fecha e o foco volta ao controle da linha que abriu o painel.

const state = vi.hoisted(() => ({
  projects: [
    {
      workspace_id: "ws-1",
      workspace_name: "centralit",
      project_id: "p-1",
      project_name: "agility-v2",
      page_count: 0,
      session_count: 2,
      observation_count: 60,
      open_session_count: 2,
      last_updated: "",
      last_activity: "",
    },
  ],
  sessions: [
    {
      session_id: "s-alpha",
      cwd: "/tmp/e2e-sess-alpha",
      agent_kind: "pi",
      started_at: "2026-12-16T10:00:00Z",
      ended_at: null,
      observation_count: 30,
      actor_user: null,
    },
    {
      session_id: "s-beta",
      cwd: "/tmp/e2e-sess-beta",
      agent_kind: "pi",
      started_at: "2026-12-16T09:00:00Z",
      ended_at: null,
      observation_count: 30,
      actor_user: null,
    },
  ],
  observations: {
    // 51 registros com total 60: o paginador do painel tem "próxima"
    // habilitada — o painel fica com dois focáveis (fechar + próxima) e o
    // trap tem para onde voltar.
    records: Array.from({ length: 51 }, (_, i) => ({
      id: `obs-${i}`,
      session_id: "s-alpha",
      kind: "user-prompt",
      title: `observação ${i}`,
      body: `corpo ${i}`,
      importance: 1,
      created_at: "2026-12-16T10:00:00Z",
      extension: null,
      source_event: null,
    })),
    total: 60,
    elided_other_scope: 0,
    page_size: 50,
  },
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = cfg.queryKey as string[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (key[0] === "management" && key[1] === "projects") {
      return { ...base, data: state.projects };
    }
    if (key[0] === "management" && key[1] === "sessions") {
      return { ...base, data: { sessions: state.sessions, page_size: 50 } };
    }
    if (key[0] === "management" && key[1] === "observations") {
      return { ...base, data: state.observations };
    }
    return { ...base, data: undefined };
  },
}));

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => props.children,
}));

import { MySessionsScreen } from "./my-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function keydown(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

/** Renderiza a tela e devolve o botão "Ver observações" da sessão alpha. */
async function mountScreen() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <MySessionsScreen />, host);
  await tick();
  await tick();
  await tick();
  const row = Array.from(document.querySelectorAll("tr")).find((r) =>
    r.textContent?.includes("/tmp/e2e-sess-alpha"),
  );
  const eye = row?.querySelector<HTMLButtonElement>('button[aria-label="View observations"]');
  if (!eye) throw new Error("botão View observations da sessão alpha não encontrado");
  return { dispose, eye };
}

/** Abre o painel da sessão alpha e devolve o diálogo + o botão que o abriu. */
async function openPanel(eye: HTMLButtonElement) {
  eye.click();
  await tick();
  const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!dialog) throw new Error("painel de observações não abriu");
  return { dialog, close: dialog.querySelector<HTMLButtonElement>('button[aria-label="close"]')! };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("ObservationsDrawer: modal acessível pelo teclado", () => {
  it("ao abrir, o painel é um dialog modal e o foco vai para o botão de fechar", async () => {
    const { dispose, eye } = await mountScreen();
    await openPanel(eye);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    const titleId = dialog.getAttribute("aria-labelledby");
    expect(titleId).toBeTruthy();
    const title = document.getElementById(titleId!);
    expect(title?.textContent).toBe("Observations");

    // O foco entra no painel: o botão de fechar (primeiro controle).
    expect(document.activeElement).toBe(dialog.querySelector('button[aria-label="close"]'));
    dispose();
  });

  it("Tab e Shift+Tab circulam só dentro do painel", async () => {
    const { dispose, eye } = await mountScreen();
    await openPanel(eye);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const focusables = Array.from(
      dialog.querySelectorAll<HTMLElement>("button:not([disabled])"),
    );
    // fechar + próxima (o paginador do painel tem 60 no total: próxima ativa).
    expect(focusables.length).toBe(2);
    const [first, last] = focusables;

    // Do último, Tab volta ao primeiro (não escapa para a grade atrás).
    last.focus();
    const tab = keydown(last, "Tab");
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    // Do primeiro, Shift+Tab volta ao último.
    first.focus();
    const shiftTab = keydown(first, "Tab", { shiftKey: true });
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    dispose();
  });

  it("Esc fecha o painel e devolve o foco ao controle da linha que o abriu", async () => {
    const { dispose, eye } = await mountScreen();
    await openPanel(eye);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const close = dialog.querySelector<HTMLElement>('button[aria-label="close"]')!;
    close.focus();
    const esc = keydown(close, "Escape");
    expect(esc.defaultPrevented).toBe(true);
    await tick();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    // O foco volta ao botão "Ver observações" da linha que abriu o painel.
    expect(document.activeElement).toBe(eye);
    dispose();
  });

  it("o trap sai junto com o painel: depois de fechado, Tab não é preso", async () => {
    const { dispose, eye } = await mountScreen();
    await openPanel(eye);

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    keydown(dialog.querySelector<HTMLElement>('button[aria-label="close"]')!, "Escape");
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    // Nenhum listener de trap sobrou no documento: Tab a partir do controle
    // da linha não é prevented (o navegador segue o fluxo normal).
    eye.focus();
    const tab = keydown(eye, "Tab");
    expect(tab.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(eye);
    dispose();
  });

  it("F7: a sessão que sai da grade pelo filtro fecha o painel aberto", async () => {
    const { dispose, eye } = await mountScreen();
    await openPanel(eye);

    // Busca da grade que deixa só a sessão beta fora da grade: a sessão
    // observada sai do conjunto visível e o painel fecha (defesa do F7).
    const search = document.querySelector<HTMLInputElement>(
      'input[placeholder="Search…"]',
    )!;
    search.value = "beta";
    search.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    await tick();

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });
});