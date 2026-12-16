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
  adminCreateApiCredential: vi.fn(async () => {
    throw new Error("not used");
  }),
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
  canManageUsers: () => true,
  canMutate: () => true,
  tier: () => "admin",
}));

import { adminRevokeApiCredential } from "~/lib/admin-api";
import { revokeMyCredential } from "~/lib/management-api";

import { AccessBody, excludeApiCredential, excludeMyCredential, visibleCredentials } from "./access";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

function cred(label: string, revokedAt: number | null) {
  return {
    id: `id-${label}`,
    user_id: "u1",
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

  it("a grade Todas as chaves não mostra revogada, sem coluna/filtro de status", async () => {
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
