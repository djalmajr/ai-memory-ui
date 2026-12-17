import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia C, item 3 (r3-F10): a frase do seletor de sessão do cartão
// Auto-improve (`ops_session_hint`) aparece UMA vez na tela — na opção do
// seletor (o gatilho com valor vazio anuncia o rótulo da opção). Antes, um
// `<p>` logo abaixo do seletor repetia a mesma frase.

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { enabled?: boolean; queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as string[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (cfg.enabled === false) return { ...base, data: undefined };
    if (key[0] === "admin" && key[1] === "pending-writes") return { ...base, data: [] };
    if (key[0] === "api" && key[1] === "sessions") {
      return {
        ...base,
        data: {
          sessions: [
            {
              agent_kind: "claude-code",
              ended_at: "2026-12-17T10:00:00Z",
              observation_count: 3,
              session_id: "abcdef12-3456-7890-abcd-ef1234567890",
              started_at: "2026-12-17T09:00:00Z",
            },
          ],
        },
      };
    }
    return { ...base, data: undefined };
  },
  useInvalidate: () => vi.fn(),
}));

vi.mock("~/lib/admin-api", () => ({
  adminAutoImprove: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminEmbed: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminForgetSweep: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminLint: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminPendingWrites: vi.fn(async () => []),
}));

vi.mock("~/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  },
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  canMutate: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ScopeOpsScreen } from "./scope-ops";

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));
async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("scope-ops-actions: a frase da sessão aparece uma vez no cartão Auto-improve (r3-F10)", () => {
  it("o hint vive só na opção do seletor, sem o <p> duplicado", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <ScopeOpsScreen project="e2e-proj" workspace="e2e-ws" />, host);
    await flush();

    const hint = "Pick a session — session_id is required.";
    const occurrences = (document.body.textContent ?? "").split(hint).length - 1;
    expect(
      occurrences,
      "a frase aparece exatamente uma vez (no gatilho/opção do seletor)",
    ).toBe(1);

    // O defeito era um `<p>` dedicado repetindo a frase do seletor.
    const paragraphs = Array.from(document.querySelectorAll("p")).filter(
      (p) => (p.textContent ?? "").includes(hint),
    );
    expect(paragraphs, "nenhum <p> repete a frase do seletor").toHaveLength(0);
    dispose();
  });
});