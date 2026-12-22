import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/auth", () => ({
  changePassword: vi.fn(async () => undefined),
}));

import { changePassword } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";

import { PasswordChangeDialog } from "./password-change-dialog";
import { passwordChangeErrorMessage } from "~/components/password-change-form";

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

const tick = () => new Promise((r) => setTimeout(r, 0));

// O jsdom não tem layout: offsetParent é sempre null, e o trap filtra por
// ele. Num navegador os elementos visíveis têm offsetParent; simulamos isso.
Object.defineProperty(HTMLElement.prototype, "offsetParent", {
  configurable: true,
  get(this: HTMLElement) {
    return this.parentElement ?? document.body;
  },
});

function mount() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const onClose = vi.fn();
  const dispose = render(
    () => <PasswordChangeDialog onClose={onClose} />,
    host,
  );
  return { host, onClose, dispose };
}

afterEach(() => {
  document.body.innerHTML = "";
  switchLocale("en");
});

describe("erro da troca de senha: mensagens conhecidas viram i18n", () => {
  it("invalid credentials do engine vira mensagem no idioma ativo", () => {
    expect(passwordChangeErrorMessage(new Error("invalid credentials"))).toBe(
      "Current password is incorrect.",
    );
    switchLocale("pt-BR");
    expect(passwordChangeErrorMessage(new Error("invalid credentials"))).toBe(
      "A senha atual está incorreta.",
    );
  });

  it("auth required do engine (sessão expirada) vira mensagem no idioma ativo", () => {
    expect(passwordChangeErrorMessage(new Error("auth required"))).toBe(
      "Your session has expired. Sign in again.",
    );
    switchLocale("pt-BR");
    expect(passwordChangeErrorMessage(new Error("auth required"))).toBe(
      "Sua sessão expirou. Entre novamente.",
    );
  });

  it("password is reserved do engine vira mensagem no idioma ativo", () => {
    expect(passwordChangeErrorMessage(new Error("password is reserved"))).toBe(
      "This password is reserved and cannot be used.",
    );
    switchLocale("pt-BR");
    expect(passwordChangeErrorMessage(new Error("password is reserved"))).toBe(
      "Esta senha é reservada e não pode ser usada.",
    );
  });

  it("invalid password: does not meet policy do engine vira mensagem no idioma ativo", () => {
    expect(
      passwordChangeErrorMessage(new Error("invalid password: does not meet policy")),
    ).toBe("This password does not meet the password policy.");
    switchLocale("pt-BR");
    expect(
      passwordChangeErrorMessage(new Error("invalid password: does not meet policy")),
    ).toBe("Esta senha não atende à política de senhas.");
  });

  it("credentials changed; retry do engine vira mensagem no idioma ativo", () => {
    expect(passwordChangeErrorMessage(new Error("credentials changed; retry"))).toBe(
      "Your credentials changed. Try again.",
    );
    switchLocale("pt-BR");
    expect(passwordChangeErrorMessage(new Error("credentials changed; retry"))).toBe(
      "Suas credenciais mudaram. Tente novamente.",
    );
  });

  it("authentication unavailable do engine vira mensagem no idioma ativo", () => {
    expect(passwordChangeErrorMessage(new Error("authentication unavailable"))).toBe(
      "Authentication is unavailable. Try again later.",
    );
    switchLocale("pt-BR");
    expect(passwordChangeErrorMessage(new Error("authentication unavailable"))).toBe(
      "A autenticação está indisponível. Tente novamente mais tarde.",
    );
  });

  it("erro desconhecido passa como veio", () => {
    expect(passwordChangeErrorMessage(new Error("boom-rede"))).toBe("boom-rede");
  });

  it("mensagem com nome de propriedade herdada passa como veio", () => {
    for (const raw of ["constructor", "__proto__", "toString"]) {
      expect(passwordChangeErrorMessage(new Error(raw))).toBe(raw);
    }
  });
});

describe("PasswordChangeDialog: foco e Esc", () => {
  it("Shift+Tab a partir do contêiner focado fica preso (vai ao último)", async () => {
    const { dispose } = mount();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    dialog.focus();
    expect(document.activeElement).toBe(dialog);
    const ev = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    dialog.dispatchEvent(ev);
    // Comportamento esperado de um trap: intercepta e foca o último elemento.
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).not.toBe(dialog);
    dispose();
  });

  it("Tab a partir do último elemento volta ao primeiro", async () => {
    const { dispose } = mount();
    await tick();
    const focusable = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"] button:not([disabled]), [role="dialog"] input:not([disabled])',
      ),
    );
    const last = focusable[focusable.length - 1]!;
    last.focus();
    const ev = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });
    last.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(focusable[0]);
    dispose();
  });

  it("Shift+Tab a partir do primeiro elemento volta ao último", async () => {
    const { dispose } = mount();
    await tick();
    const focusable = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[role="dialog"] button:not([disabled]), [role="dialog"] input:not([disabled])',
      ),
    );
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    first.focus();
    const ev = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    first.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    dispose();
  });

  it("Esc com foco dentro fecha o diálogo", async () => {
    const { dispose, onClose } = mount();
    await tick();
    const input = document.querySelector<HTMLElement>('[role="dialog"] input')!;
    input.focus();
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    input.dispatchEvent(event);
    // O diálogo é dono do Esc: `preventDefault` marca isso para quem ouve o
    // Esc no documento (o popover do nó no /graph não fecha por cima dele).
    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("após o sucesso o foco continua dentro do diálogo", async () => {
    const { dispose, onClose } = mount();
    await tick();
    const inputs = document.querySelectorAll<HTMLInputElement>('[role="dialog"] input');
    const fill = (el: HTMLInputElement, value: string) => {
      el.value = value;
      el.dispatchEvent(new Event("input", { bubbles: true }));
    };
    fill(inputs[0]!, "atual-123456");
    fill(inputs[1]!, "nova-senha-12345");
    fill(inputs[2]!, "nova-senha-12345");
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const form = document.querySelector("form")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await tick();
    await tick();
    // A confirmação de sucesso substitui o formulário.
    expect(document.querySelector('[role="status"]')).not.toBeNull();
    // Esperado de um trap: o foco está no diálogo (ou em elemento dele) e o
    // Esc alcança o handler — o botão de submit focado foi desmontado.
    expect(dialog.contains(document.activeElement)).toBe(true);
    // O Esc é tratado no próprio diálogo (saiu do listener tardio do
    // documento): o evento sai do elemento focado dentro do diálogo.
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    (document.activeElement as HTMLElement).dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalled();
    dispose();
  });

  it("formulário reinicia ao fechar e reabrir (sem senha antiga)", async () => {
    const first = mount();
    await tick();
    const input = document.querySelector<HTMLInputElement>("input")!;
    input.value = "senha-antiga-digitada";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    first.dispose();
    document.body.innerHTML = "";
    const second = mount();
    await tick();
    const reopened = document.querySelector<HTMLInputElement>("input")!;
    expect(reopened.value).toBe("");
    second.dispose();
  });

  it("botão de submit envia o formulário de troca de senha", async () => {
    vi.mocked(changePassword).mockClear();
    const { dispose } = mount();
    await tick();
    const inputs = document.querySelectorAll<HTMLInputElement>('[role="dialog"] input');
    const fill = (element: HTMLInputElement, value: string) => {
      element.value = value;
      element.dispatchEvent(new Event("input", { bubbles: true }));
    };
    fill(inputs[0]!, "atual-123456");
    fill(inputs[1]!, "nova-senha-12345");
    fill(inputs[2]!, "nova-senha-12345");
    await tick();
    const submit = document.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(submit).not.toBeNull();
    submit!.click();
    await tick();
    await tick();
    expect(changePassword).toHaveBeenCalledWith({
      current_password: "atual-123456",
      new_password: "nova-senha-12345",
      new_password_confirmation: "nova-senha-12345",
    });
    dispose();
  });
});
