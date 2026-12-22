import { render, type JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// O login e a recuperação não podem sair duas vezes com o mesmo Enter
// repetido, e uma falha tem de liberar a próxima tentativa.

vi.mock("@tanstack/solid-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-router")>()),
  useNavigate: () => vi.fn(),
}));

vi.mock("~/lib/auth", () => ({
  authMe: () => null,
  ensureTier: vi.fn(async () => "unauthenticated"),
  recovery: vi.fn(),
  signIn: vi.fn(),
  signOut: vi.fn(),
  tierResolved: () => true,
}));

import { recovery, signIn } from "~/lib/auth";

import { Route } from "./login";

const AuthFrame = Route.options.component as () => JSX.Element;

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const disposers: Array<() => void> = [];

async function settle() {
  for (let index = 0; index < 8; index += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

async function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  disposers.push(render(() => <AuthFrame />, host));
  await settle();
}

const byTestId = <T extends HTMLElement>(id: string) =>
  document.querySelector<T>(`[data-testid="${id}"]`)!;

function fill(id: string, value: string) {
  const input = byTestId<HTMLInputElement>(id);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function submit() {
  document
    .querySelector("form")!
    .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  vi.mocked(recovery).mockReset();
  vi.mocked(signIn).mockReset();
});

describe("login: envio único por tentativa", () => {
  it("dois envios no mesmo instante chamam signIn uma vez; a recusa libera a próxima", async () => {
    vi.mocked(signIn).mockResolvedValue("unauthenticated");
    await mount();
    fill("login-username", "ana");
    fill("login-password", "senha-de-teste");
    await settle();

    submit();
    submit();
    await settle();
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith("ana", "senha-de-teste");
    expect(byTestId("login-error")).not.toBeNull();

    submit();
    await settle();
    expect(signIn).toHaveBeenCalledTimes(2);
  });

  it("dois envios da recuperação chamam a API uma vez; a falha libera a próxima", async () => {
    vi.mocked(recovery).mockRejectedValue(new Error("invalid credentials"));
    await mount();
    byTestId("recovery-trigger").click();
    await settle();
    fill("recovery-token", "token-de-teste");
    fill("recovery-new-password", "senha-nova-de-teste");
    fill("recovery-confirm-password", "senha-nova-de-teste");
    await settle();

    submit();
    submit();
    await settle();
    expect(recovery).toHaveBeenCalledTimes(1);

    submit();
    await settle();
    expect(recovery).toHaveBeenCalledTimes(2);
  });
});
