import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Fatia B2, grupo troca obrigatória (r11-F1): a tela de troca obrigatória de
// senha não oferecia forma de sair nem mostrava o nome da conta. Agora mostra
// "Conta: <usuário>" e um botão "Sair" que faz o mesmo logout do menu do
// avatar (`signOut`), caindo de volta no formulário de login.

const state = vi.hoisted(() => ({
  signedOut: false,
}));

const navigate = vi.fn();

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  // `createFileRoute` (e afins) vêm do módulo real: o login registra a rota
  // no escopo do módulo; só o chrome de navegação é mockado.
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    Link: (props: { children?: JSX.Element }) => <a>{props.children}</a>,
    useNavigate: () => navigate,
  };
});

vi.mock("~/lib/auth", () => ({
  authMe: () =>
    state.signedOut
      ? null
      : {
          capabilities: { admin: false, normal_read: true, normal_write: true, user_management: false },
          must_change_password: true,
          name: "Ana",
          role: "user",
          username: "ana",
          via: "session",
        },
  ensureTier: vi.fn(async () => "must-change-password"),
  recovery: vi.fn(async () => undefined),
  signIn: vi.fn(async () => "must-change-password"),
  signOut: vi.fn(async () => {
    state.signedOut = true;
  }),
  tierResolved: () => true,
}));

import { signOut } from "~/lib/auth";
import { Route } from "./login";

// O arquivo de rota não pode exportar o componente (aviso de code-splitting
// do TanStack no console — o portão de avisos do /graph reprova): o teste
// monta o componente das options da própria rota.
const AuthFrame = Route.options.component as () => JSX.Element;

const tick = () => new Promise((r) => setTimeout(r, 0));

// jsdom não tem ResizeObserver, que a ScrollArea do frame usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

async function mount(): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <AuthFrame />, host);
  await tick();
  await tick();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
  state.signedOut = false;
  navigate.mockClear();
  vi.clearAllMocks();
});

describe("password-change-from-avatar-menu: a troca obrigatória mostra a conta e o botão Sair", () => {
  it("mostra 'Account: ana' e o botão Sair; Sair faz o logout e volta ao login", async () => {
    const dispose = await mount();

    // r11-F1: o nome da conta aparece.
    const account = document.querySelector('[data-testid="login-account"]');
    expect(account).not.toBeNull();
    expect(account?.textContent).toContain("Account: ana");

    // r11-F1: há como sair.
    const signOutButton = document.querySelector<HTMLButtonElement>('[data-testid="login-signout"]');
    expect(signOutButton).not.toBeNull();
    expect(signOutButton?.textContent).toBe("Sign out");

    signOutButton?.click();
    await tick();
    await tick();

    // O logout é o do menu do avatar (`signOut`) seguido da ida ao /login —
    // o mesmo par do `doLogout` do user-menu. O retorno ao formulário de
    // login em si é comportamento dos sinais reais de auth (fora do contrato
    // desta tela).
    expect(signOut).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith({ to: "/login" });
    dispose();
  });

  it("controle: sem must_change_password a tela não mostra conta nem Sair", async () => {
    state.signedOut = true; // authMe() null → formulário normal de login.
    const dispose = await mount();
    expect(document.querySelector('[data-testid="login-account"]')).toBeNull();
    expect(document.querySelector('[data-testid="login-signout"]')).toBeNull();
    expect(document.querySelector('[data-testid="login-username"]')).not.toBeNull();
    dispose();
  });
});