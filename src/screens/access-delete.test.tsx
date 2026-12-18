import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  creds: [] as Array<Record<string, unknown>>,
  users: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: string[] }) => {
    const cfg = factory();
    const isCreds = cfg.queryKey.includes("api-credentials");
    return {
      data: isCreds ? state.creds : state.users,
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
  },
}));

vi.mock("~/lib/admin-api", () => ({
  adminApiCredentials: vi.fn(async () => []),
  adminCreateApiCredential: vi.fn(async (args: { label: string }) => ({
    credential: { label: args.label },
    token: "aim_secret",
  })),
  adminRevokeApiCredential: vi.fn(async () => undefined),
  adminRotateApiCredential: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminUsers: vi.fn(async () => []),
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
  canManageUsers: () => true,
  canAdminWrite: () => true,
  tier: () => "admin",
}));

// Shell simplificado: o que se prova aqui é a estrutura da tela
// (sem abas, uma grade só), não o chrome.
vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { adminRevokeApiCredential } from "~/lib/admin-api";
import { revokeMyCredential } from "~/lib/management-api";

import { AccessBody, AccessScreen, excludeApiCredential, excludeMyCredential, visibleCredentials } from "./access";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function cred(label: string, revokedAt: number | null, userId = "u1") {
  return {
    id: `id-${label}`,
    user_id: userId,
    label,
    preview: "…a1b2",
    created_at: 1,
    last_used_at: null,
    expires_at: null,
    revoked_at: revokedAt,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("excluir chave: chama o revoke por baixo", () => {
  it("excludeMyCredential chama revokeMyCredential com o id", async () => {
    await excludeMyCredential("cred-1");
    expect(revokeMyCredential).toHaveBeenCalledWith("cred-1");
  });

  it("excludeApiCredential chama o revoke do admin com o id", async () => {
    await excludeApiCredential("cred-2");
    expect(adminRevokeApiCredential).toHaveBeenCalledWith("cred-2");
  });
});

describe("lista: chave excluída (revogada) some", () => {
  it("visibleCredentials filtra revoked_at != null", () => {
    const rows = [cred("keep", null), cred("gone", 123)];
    expect(visibleCredentials(rows).map((c) => c.label)).toEqual(["keep"]);
  });

  it("a grade do admin não mostra revogada, sem coluna/filtro de status", async () => {
    state.creds = [cred("keep-me", null), cred("gone-me", 123)];
    state.users = [];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <AccessBody />, host);
    await tick();

    expect(document.body.textContent).toContain("keep-me");
    expect(document.body.textContent).not.toContain("gone-me");
    // Sem o rótulo Revogado/Revoked e sem o botão Revogar em nenhum idioma.
    expect(document.body.textContent).not.toMatch(/Revogad|Revoked/);
    const labels = Array.from(document.querySelectorAll("button")).map(
      (b) => b.getAttribute("aria-label") ?? "",
    );
    expect(labels.some((l) => /exclu|delete|eliminar/i.test(l) && /rotat|rota/i.test(l) === false)).toBe(true);
    expect(labels.some((l) => /revog|revoke/i.test(l))).toBe(false);
    // Rotacionar continua ao lado do excluir.
    expect(labels.some((l) => /rotacion|rotate|rotar/i.test(l))).toBe(true);
    dispose();
  });
});

describe("admin: uma grade só, com faceta Usuário filtrando (pin 4)", () => {
  const users = [
    { id: "u1", username: "bia", name: "Bia" },
    { id: "u2", username: "ana", name: "Ana" },
  ];

  it("AccessScreen do admin não tem abas e mostra a grade de todas as chaves", async () => {
    state.creds = [cred("da-bia", null, "u1"), cred("da-ana", null, "u2")];
    state.users = users;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <AccessScreen />, host);
    await tick();
    await tick();

    expect(host.querySelector('[role="tablist"]')).toBeNull();
    expect(document.body.textContent).not.toContain("All keys");
    expect(document.body.textContent).toContain("da-bia");
    expect(document.body.textContent).toContain("da-ana");
    dispose();
  });

  it("faceta Usuário lista os usernames das linhas e filtra as linhas", async () => {
    state.creds = [cred("da-bia", null, "u1"), cred("da-ana", null, "u2")];
    state.users = users;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <AccessBody />, host);
    await tick();
    await tick();

    const facet = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "User",
    )!;
    expect(facet, "gatilho da faceta Usuário").toBeDefined();
    facet.click();
    await tick();
    await tick();
    const ana = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "ana",
    )!;
    expect(ana, "opção ana no popover da faceta").toBeDefined();
    ana.click();
    await tick();
    await tick();

    expect(document.body.textContent).toContain("da-ana");
    expect(document.body.textContent).not.toContain("da-bia");
    dispose();
  });

  it("diálogo de nova chave do admin já vem com o usuário logado (ana)", async () => {
    state.creds = [];
    state.users = users;
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <AccessBody />, host);
    await tick();
    await tick();

    const novo = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("New API credential"),
    )!;
    novo.click();
    await tick();
    await tick();
    // O Select de dono abre mostrando a usuária logada, não a primeira da lista.
    expect(document.body.textContent).toContain("ana (Ana)");

    const input = document.querySelector<HTMLInputElement>('input[autocomplete="off"]')!;
    input.value = "chave-nova";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await tick();
    await tick();
    const { adminCreateApiCredential } = await import("~/lib/admin-api");
    expect(adminCreateApiCredential).toHaveBeenCalledWith({ username: "ana", label: "chave-nova" });
    dispose();
  });
});
