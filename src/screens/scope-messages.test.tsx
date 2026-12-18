import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Duplo clique no mesmo tick no envio de mensagem: o botão só desabilita
// depois do flush (escrita escalonada do sinal `pending`), então um segundo
// clique no mesmo tick enviava a mensagem duas vezes. A ação agora é travada
// pelo `exclusive` compartilhado (`src/lib/exclusive.ts`).

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: [],
    error: null,
    isError: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

vi.mock("~/lib/admin-api", () => ({
  adminCancelMessage: vi.fn(async () => ({ cancelled: 0 })),
  adminMessages: vi.fn(async () => []),
  adminPendingWrites: vi.fn(async () => []),
  adminPopMessage: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminSendMessage: vi.fn(async () => undefined),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  isAdminTier: () => true,
  canAdminWrite: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { adminSendMessage } from "~/lib/admin-api";

import { ScopeMessagesScreen } from "./scope-messages";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function fillInput(placeholder: string, value: string) {
  const input = Array.from(document.querySelectorAll("input")).find(
    (el) => el.getAttribute("placeholder") === placeholder,
  );
  if (!input) throw new Error(`input ${placeholder} não encontrado`);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("ScopeMessagesScreen: clique duplo no mesmo tick", () => {
  it("enviam a mensagem uma vez só (a trava vale antes do flush)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <ScopeMessagesScreen project="agility-v2" workspace="centralit" />,
      host,
    );
    await tick();
    await tick();

    fillInput("To workspace", "labs");
    fillInput("To project", "beta");
    fillInput("Subject", "aviso");
    const body = document.querySelector("textarea");
    expect(body, "corpo da mensagem").not.toBeNull();
    body!.value = "conteúdo";
    body!.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();

    const send = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Send",
    );
    expect(send, "botão Send").toBeDefined();

    // Dois cliques no MESMO tick: o primeiro alcança `send` (trava ligada
    // antes do primeiro `await`); o segundo é ignorado — antes de qualquer
    // flush de sinal/DOM do Solid.
    send!.click();
    send!.click();
    await tick();
    await tick();

    expect(adminSendMessage, "o envio é único").toHaveBeenCalledTimes(1);
    expect(adminSendMessage).toHaveBeenCalledWith({
      body: "conteúdo",
      from_project: "agility-v2",
      from_workspace: "centralit",
      subject: "aviso",
      to_project: "beta",
      to_workspace: "labs",
    });
    dispose();
  });
});