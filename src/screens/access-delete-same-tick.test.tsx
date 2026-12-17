import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Duplo clique no confirm de exclusão: `confirmDelete` tem de valer já no
// mesmo tick. A escrita do sinal `deletePending` só é visível depois do
// flush (Solid 2), então dois cliques antes do flush passavam pela guarda
// do sinal e revogavam a mesma chave duas vezes (corrida
// `access-double-revoke-same-tick`; token Tear no cabeçalho de
// `access.tear.tsx`). A trava compartilhada (`exclusive`,
// `src/lib/exclusive.ts`) fecha a janela;
// o sinal continua desabilitando o botão.

const state = vi.hoisted(() => ({
  creds: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as string[];
    return {
      data: key.includes("credentials") ? state.creds : [],
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
  },
}));

vi.mock("~/lib/management-api", () => ({
  createMyCredential: vi.fn(async () => {
    throw new Error("not used");
  }),
  isManagementRouteMissing: () => false,
  myCredentials: vi.fn(async () => []),
  revokeMyCredential: vi.fn(async () => undefined),
}));

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canManageUsers: () => false,
  canAdminWrite: () => true,
  tier: () => "user",
}));

// Shell simplificado: o que se prova aqui é o confirmDelete da tela, não o
// chrome (mesmo padrão de `access-delete.test.tsx`).
vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { revokeMyCredential } from "~/lib/management-api";

import { AccessScreen } from "./access";

// jsdom não tem ResizeObserver, que a grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function cred(label: string) {
  return {
    id: `id-${label}`,
    user_id: "u1",
    label,
    preview: "…a1b2",
    created_at: 1,
    last_used_at: null,
    expires_at: null,
    revoked_at: null,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("confirmDelete: dois cliques no mesmo tick", () => {
  it("revogam a chave uma vez só (a guarda síncrona vale antes do flush)", async () => {
    state.creds = [cred("deploy-key")];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <AccessScreen />, host);
    await tick();
    await tick();

    const del = Array.from(document.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Delete",
    );
    expect(del, "botão de excluir da linha").toBeDefined();
    del!.click();
    await tick();
    await tick();

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog, "diálogo de exclusão").not.toBeNull();
    const confirm = Array.from(dialog!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Delete",
    );
    expect(confirm, "botão confirmar do diálogo").toBeDefined();

    // Dois cliques no MESMO tick: o primeiro alcança `confirmDelete` (inicia
    // o revoke e liga a guarda); o segundo tem de ser recusado pela guarda
    // síncrona — antes de qualquer flush de sinal/DOM do Solid.
    confirm!.click();
    confirm!.click();
    await tick();
    await tick();

    expect(revokeMyCredential, "um revoke só").toHaveBeenCalledTimes(1);
    expect(revokeMyCredential).toHaveBeenCalledWith("id-deploy-key");
    dispose();
  });
});