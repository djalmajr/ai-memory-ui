import { render } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F1 (P2): a trava de `enable`/`runRevive` valia por usuário, não
// para a tela inteira. O `exclusive` global de `e427f99` guardava uma única
// flag por ação em `UsersBody`, e a grade só desabilita os botões da própria
// linha (`busy={busy() === user.username}`): com alice em voo, o clique em
// "Revive token" de bob era descartado em SILÊNCIO (sem `busy`, sem erro,
// botão segue habilitado) — sonda do review (`…probe2.test.tsx`:
// `expected [ 'alice' ] to deeply equal [ 'alice', 'bob' ]`). A correção é a
// trava por chave `exclusiveBy` (`src/lib/exclusive.ts`) com o username como
// chave. Este teste é a sonda do review em camada unit: alice em voo, clique
// em bob — as duas chamadas precisam chegar à API.
//
// O mock é só a borda de rede (`~/lib/admin-api`, `~/lib/auth`); a cadeia
// query→grade→popover de ações→trava é a de produção (mesmo padrão de
// `users-refetch.test.tsx`).

const state = vi.hoisted(() => ({
  users: [] as Array<Record<string, unknown>>,
  canManage: true,
  // Deferrals das escritas em voo, por username: o teste resolve quando
  // quiser para abrir (ou não) a janela POST+refetch.
  reviveGate: new Map<string, { promise: Promise<unknown>; resolve: (v: unknown) => void }>(),
  enableGate: new Map<string, { promise: Promise<unknown>; resolve: (v: unknown) => void }>(),
}));

function gateFor(
  map: Map<string, { promise: Promise<unknown>; resolve: (v: unknown) => void }>,
  key: string,
) {
  let entry = map.get(key);
  if (!entry) {
    let resolve!: (v: unknown) => void;
    const promise = new Promise((r) => {
      resolve = r;
    });
    entry = { promise, resolve };
    map.set(key, entry);
  }
  return entry;
}

vi.mock("~/lib/auth", () => ({
  beforeIdentityChange: () => () => undefined,
  onIdentityChange: () => () => undefined,
  canManageUsers: () => state.canManage,
  tier: () => "admin",
}));

vi.mock("~/lib/admin-api", () => ({
  adminUsers: vi.fn(async () => state.users.map((u) => ({ ...u }))),
  adminEnableUser: vi.fn(async (username: string) => {
    const gate = gateFor(state.enableGate, username);
    await gate.promise;
    const user = state.users.find((u) => u.username === username);
    if (!user) throw new Error(`no such user: ${username}`);
    user.disabled_at = null;
    return { ...user };
  }),
  adminCreateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminDisableUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminExpireUser: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminResetUserPassword: vi.fn(async () => {
    throw new Error("not used");
  }),
  adminReviveUser: vi.fn(async (username: string) => {
    const gate = gateFor(state.reviveGate, username);
    await gate.promise;
    return { ok: true };
  }),
  adminUpdateUser: vi.fn(async () => {
    throw new Error("not used");
  }),
}));

import { adminEnableUser, adminReviveUser } from "~/lib/admin-api";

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

afterEach(() => {
  document.body.innerHTML = "";
  state.users = [];
  state.canManage = true;
  state.reviveGate.clear();
  state.enableGate.clear();
});

function seededUser(username: string, overrides: Record<string, unknown> = {}) {
  return {
    id: `u-${username}`,
    username,
    name: username,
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

async function renderUsers() {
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
  return dispose;
}

function userRow(username: string): HTMLElement {
  const rows = Array.from(document.querySelectorAll("tbody tr"));
  const row = rows.find((r) => r.textContent?.includes(username));
  if (!row) throw new Error(`linha ${username} não encontrada na grade`);
  return row as HTMLElement;
}

// Caminho real da linha: botão Ações (popover da linha) → item do menu.
async function clickRowAction(username: string, action: RegExp): Promise<void> {
  const row = userRow(username);
  const trigger = Array.from(row.querySelectorAll("button")).find((b) =>
    /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""),
  );
  if (!trigger) throw new Error(`botão Ações da linha ${username} não encontrado`);
  trigger.click();
  await flush();
  const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((b) =>
    action.test((b.textContent ?? "").trim()),
  );
  if (!item) throw new Error(`item de menu ${action} não encontrado (linha ${username})`);
  item.click();
  await flush();
}

describe("users: ações de linha travadas por usuário (revisão F1)", () => {
  it("sonda do review: alice em voo, o clique em bob não é descartado (revive)", async () => {
    state.users = [
      seededUser("alice", { disabled_at: 1797522071293840 }),
      seededUser("bob", { disabled_at: 1797522071293840 }),
    ];
    const dispose = await renderUsers();

    // Alice: clique em "Revive token" — a escrita fica em voo (o gate não
    // resolve até o teste resolver), cobrindo POST + refetch inteiros.
    await clickRowAction("alice", /^Revive token$/);
    expect(adminReviveUser, "alice alcançou a API").toHaveBeenCalledWith("alice");

    // Bob em outra task, com alice ainda em voo: a trava por chave deixa a
    // ação de bob passar. Com o `exclusive` global (pré-correção) este
    // clique era descartado em silêncio — a sonda do review falhava aqui com
    // `expected [ 'alice' ] to deeply equal [ 'alice', 'bob' ]`.
    await clickRowAction("bob", /^Revive token$/);

    const calls = vi.mocked(adminReviveUser).mock.calls.map((call) => call[0]);
    expect(calls, "alice e bob chegam à API").toEqual(["alice", "bob"]);

    // A trava solta por chave: alice conclui e pode ser reativada de novo.
    state.reviveGate.get("alice")!.resolve({ ok: true });
    await flush();
    await clickRowAction("alice", /^Revive token$/);
    const calls2 = vi.mocked(adminReviveUser).mock.calls.map((call) => call[0]);
    expect(calls2, "alice de novo após o settle da chave").toEqual(["alice", "bob", "alice"]);
    dispose();
  });

  it("a mesma chave em voo ainda é ignorada: duplo clique em bob dispara um revive", async () => {
    state.users = [
      seededUser("alice", { disabled_at: 1797522071293840 }),
      seededUser("bob", { disabled_at: 1797522071293840 }),
    ];
    const dispose = await renderUsers();

    const row = userRow("bob");
    const trigger = Array.from(row.querySelectorAll("button")).find((b) =>
      /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""),
    )!;
    trigger.click();
    await flush();
    const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((b) =>
      /^Revive token$/.test((b.textContent ?? "").trim()),
    )!;
    // Dois cliques no MESMO tick no mesmo item: o primeiro liga a trava da
    // chave antes do primeiro `await`; o segundo é ignorado (contraparte
    // negativa da sonda: chave diferente roda, chave igual não).
    item.click();
    item.click();
    await flush();

    expect(
      vi.mocked(adminReviveUser).mock.calls.filter((call) => call[0] === "bob").length,
      "bob escreveu uma vez só",
    ).toBe(1);
    state.reviveGate.get("bob")!.resolve({ ok: true });
    await flush();
    dispose();
  });

  it("Habilitar tem a mesma trava por chave: alice em voo, bob habilita", async () => {
    state.users = [
      seededUser("alice", { disabled_at: 1797522071293840 }),
      seededUser("bob", { disabled_at: 1797522071293840 }),
    ];
    const dispose = await renderUsers();

    // A variante estática do review (`enable` não foi executada lá): agora
    // executada — alice em voo, o enable de bob precisa passar.
    await clickRowAction("alice", /^Enable$/);
    expect(adminEnableUser, "alice alcançou a API").toHaveBeenCalledWith("alice");
    await clickRowAction("bob", /^Enable$/);

    const calls = vi.mocked(adminEnableUser).mock.calls.map((call) => call[0]);
    expect(calls, "alice e bob habilitam").toEqual(["alice", "bob"]);
    state.enableGate.get("alice")!.resolve({ ok: true });
    state.enableGate.get("bob")!.resolve({ ok: true });
    await flush();
    dispose();
  });

  it("a mesma chave em voo é ignorada também no Habilitar: duplo clique em bob dispara um enable", async () => {
    state.users = [seededUser("bob", { disabled_at: 1797522071293840 })];
    const dispose = await renderUsers();

    const trigger = Array.from(userRow("bob").querySelectorAll("button")).find((b) =>
      /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""),
    )!;
    trigger.click();
    await flush();
    const item = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')).find((b) =>
      /^Enable$/.test((b.textContent ?? "").trim()),
    )!;
    item.click();
    item.click();
    await flush();

    expect(
      vi.mocked(adminEnableUser).mock.calls.filter((call) => call[0] === "bob").length,
      "bob habilitou uma vez só",
    ).toBe(1);
    state.enableGate.get("bob")!.resolve({ ok: true });
    await flush();
    dispose();
  });

  it("o indicador de ocupado é por linha: alice termina e bob, ainda em voo, continua desabilitado", async () => {
    state.users = [
      seededUser("alice", { disabled_at: 1797522071293840 }),
      seededUser("bob", { disabled_at: 1797522071293840 }),
    ];
    const dispose = await renderUsers();
    const actionsOf = (username: string) =>
      Array.from(userRow(username).querySelectorAll<HTMLButtonElement>("button")).find((b) =>
        /Ações|Actions|Acciones/i.test(b.getAttribute("aria-label") ?? ""),
      )!;

    await clickRowAction("alice", /^Enable$/);
    await clickRowAction("bob", /^Enable$/);
    expect(actionsOf("alice").disabled, "alice ocupada").toBe(true);
    expect(actionsOf("bob").disabled, "bob ocupado").toBe(true);

    // Alice conclui: o `finally` dela libera só a própria linha.
    state.enableGate.get("alice")!.resolve({ ok: true });
    await flush();
    await flush();
    expect(actionsOf("alice").disabled, "alice liberada").toBe(false);
    expect(actionsOf("bob").disabled, "bob segue ocupado enquanto a escrita dele está em voo").toBe(true);

    state.enableGate.get("bob")!.resolve({ ok: true });
    await flush();
    await flush();
    expect(actionsOf("bob").disabled, "bob liberado").toBe(false);
    dispose();
  });

  it("keeps Enable available but hides Delete without user-management permission", async () => {
    state.canManage = false;
    state.users = [seededUser("bob", { disabled_at: 1797522071293840 })];
    const dispose = await renderUsers();
    const trigger = Array.from(userRow("bob").querySelectorAll("button")).find((button) =>
      /Ações|Actions|Acciones/i.test(button.getAttribute("aria-label") ?? ""),
    )!;
    trigger.click();
    await flush();
    const labels = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]')).map((item) =>
      item.textContent?.trim(),
    );
    expect(labels).toContain("Enable");
    expect(labels).not.toContain("Delete");
    dispose();
  });
});