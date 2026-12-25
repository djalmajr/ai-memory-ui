import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// D2 (relatório da fatia #32a rodada 1): após o disable/enable pela tela, o
// refetch traz o dado novo mas a grade não se re-renderiza. Este teste percorre
// o caminho real da tela (UsersBody com o `useQuery` de produção — o wrapper de
// `~/lib/query` sobre o solid-query — e um QueryClient de verdade) e afirma o
// estado novo na grade depois de confirmar o diálogo. Sem a correção ele falha:
// a linha continua com o estado anterior.
//
// O mock é só a borda de rede/identidade (`~/lib/admin-api`, `~/lib/auth`); a
// cadeia query→refetch→render é a de produção. A linha que o teste espelha no
// motor: `adminDisableUser` (src/lib/admin-api.ts) grava `disabled_at` e o
// `onConfirm` do diálogo de disable (src/screens/users.tsx) faz
// `await adminDisableUser(...); await q.refetch(); close();`.

const state = vi.hoisted(() => ({
  users: [] as Array<Record<string, unknown>>,
}));

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  canManageUsers: () => true,
  tier: () => "admin",
}));

vi.mock("~/lib/admin-api", () => ({
  adminUsers: vi.fn(async () => state.users.map((u) => ({ ...u }))),
  adminDisableUser: vi.fn(async (username: string) => {
    const user = state.users.find((u) => u.username === username);
    if (!user) throw new Error(`no such user: ${username}`);
    user.disabled_at = 1797522071293840;
    return { ...user };
  }),
  adminEnableUser: vi.fn(async (username: string) => {
    const user = state.users.find((u) => u.username === username);
    if (!user) throw new Error(`no such user: ${username}`);
    user.disabled_at = null;
    return { ...user };
  }),
  adminCreateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExpireUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminReviveUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminResetUserPassword: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminUpdateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

import { UsersBody } from "./users";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };

const tick = () => new Promise((r) => setTimeout(r, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

function userRow(username: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll("tbody tr"));
  const row = rows.find((r) => r.textContent?.includes(username));
  if (!row) throw new Error(`linha ${username} não encontrada na grade`);
  return row as HTMLElement;
}

async function clickByText(matcher: (el: HTMLElement) => boolean, scope: ParentNode = document): Promise<HTMLElement> {
  const candidates = Array.from(scope.querySelectorAll<HTMLElement>("button, [role=\"menuitem\"]"));
  const hit = candidates.find(matcher);
  if (!hit) throw new Error(`botão não encontrado: ${matcher.toString()}`);
  hit.click();
  await flush();
  return hit as HTMLElement;
}

afterEach(() => {
  document.body.innerHTML = "";
  state.users = [];
});

function seededUser(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: "u1",
    username: "alice",
    name: "Alice",
    email: null,
    role: "user",
    disabled_at: null,
    has_password: true,
    must_change_password: false,
    created_at: 1,
    last_used_at: null,
    last_seen_at: null,
    ...overrides,
  };
}

describe("users: a grade reflete o disable/enable após o refetch (D2)", () => {
  it("desabilitar pela tela troca o estado da linha para Desabilitado sem recarregar", async () => {
    state.users = [seededUser()];
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <UsersBody />
        </QueryClientProvider>
      ),
      host,
    );
    await flush();

    // Estado inicial: conta ativa.
    expect(userRow("alice").textContent).toMatch(/Ativo|Active/);

    // Caminho real: linha → botão Ações (popover) → Desabilitar → diálogo →
    // confirmar. O `onConfirm` awaits o disable e o refetch e então fecha.
    await clickByText((b) => /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""));
    await clickByText((b) => /Desabilitar|Disable|Deshabilitar/i.test(b.textContent ?? ""));
    // O diálogo de confirmação: exige digitar o nome alvo (decisão 3 da
    // rodada 2) — o botão só habilita com o valor exato.
    const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
    expect(dialogs.length, "diálogo de confirmação aberto").toBe(1);
    const nameInput = dialogs[0].querySelector<HTMLInputElement>("input");
    expect(nameInput, "campo de digitação do nome existe").toBeDefined();
    if (nameInput) {
      nameInput.value = "alice";
      nameInput.dispatchEvent(new Event("input", { bubbles: true }));
    }
    await flush();
    const confirm = Array.from(dialogs[0].querySelectorAll("button")).find((b) =>
      /Desabilitar|Disable|Deshabilitar/i.test(b.textContent ?? ""),
    );
    expect(confirm, "botão de confirmar no diálogo").toBeDefined();
    expect(confirm?.disabled, "nome digitado habilita o confirmar").toBe(false);
    confirm?.click();
    await flush();

    // D2: sem a correção a linha ainda mostra o estado anterior aqui.
    expect(userRow("alice").textContent).toMatch(/Desabilitado|Disabled|Deshabilitado/i);
    dispose();
  });

  it("reabilitar pela tela devolve a linha ao estado ativo", async () => {
    state.users = [seededUser({ disabled_at: 1797522071293840 })];
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: 0, staleTime: 0 } },
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <UsersBody />
        </QueryClientProvider>
      ),
      host,
    );
    await flush();

    // Estado inicial: conta desabilitada.
    expect(userRow("alice").textContent).toMatch(/Desabilitado|Disabled|Deshabilitado/i);

    // Caminho real: linha → Ações → Habilitar (roda direto, sem diálogo).
    await clickByText((b) => /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""));
    await clickByText((b) => {
      const text = (b.textContent ?? "").trim();
      return text === "Habilitar" || text === "Enable";
    });
    await flush();

    expect(userRow("alice").textContent).toMatch(/Ativo|Active/);
    dispose();
  });
});