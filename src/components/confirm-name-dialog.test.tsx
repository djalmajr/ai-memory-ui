import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmNameDialog } from "./confirm-name-dialog";

// Testes do diálogo de confirmação por digitação (fatia #32a rodada 2,
// decisão 3): cada regra do brief tem um caso — botão desabilitado até o nome
// bater, comparação exata sem trim (espaço/unicode), foco no campo ao abrir,
// rótulo acessível, Enter confirma só quando bate, Esc fecha, pending
// desabilita, erro de onConfirm aparece sem fechar.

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

const disposers: Array<() => void> = [];
const tick = () => new Promise((r) => setTimeout(r, 0));

function openDialog(
  overrides: Partial<Parameters<typeof ConfirmNameDialog>[0]> = {},
): {
  onClose: () => void;
  onConfirm: () => Promise<void>;
  confirmButton: () => HTMLButtonElement | undefined;
  cancelButton: () => HTMLButtonElement | undefined;
  input: () => HTMLInputElement | null;
  dialog: () => HTMLElement | null;
} {
  const onClose = overrides.onClose ?? (() => undefined);
  const onConfirm = overrides.onConfirm ?? (async () => undefined);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => (
    <ConfirmNameDialog
      title="Desabilitar"
      body="Esse usuário não poderá mais fazer login. Digite alice para confirmar."
      target="alice"
      confirmLabel="Desabilitar"
      destructive
      onClose={onClose}
      onConfirm={onConfirm}
      {...overrides}
    />
  ), host);
  disposers.push(dispose);
  return {
    onClose,
    onConfirm,
    confirmButton: () =>
      Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
        /Desabilitar|Disable/i.test(b.textContent ?? ""),
      ) as HTMLButtonElement | undefined,
    cancelButton: () =>
      Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
        /Cancelar|Cancel/i.test(b.textContent ?? ""),
      ) as HTMLButtonElement | undefined,
    input: () => document.querySelector<HTMLInputElement>('[role="dialog"] input'),
    dialog: () => document.querySelector<HTMLElement>('[role="dialog"]'),
  };
}
function type(value: string): void {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  if (!input) throw new Error("campo do diálogo não encontrado");
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(key: string): void {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
  if (!input) throw new Error("campo do diálogo não encontrado");
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

describe("ConfirmNameDialog: digitação exige o nome exato", () => {
  it("o botão de confirmar fica desabilitado até o valor digitado ser igual ao alvo", async () => {
    const d = openDialog();
    await tick();
    expect(d.confirmButton()?.disabled, "vazio não confirma").toBe(true);
    type("ali");
    await tick();
    expect(d.confirmButton()?.disabled, "prefixo não confirma").toBe(true);
    type("alice");
    await tick();
    expect(d.confirmButton()?.disabled, "nome exato habilita").toBe(false);
  });

  it("compara exatamente, sem trim: espaço e maiúscula não confirmam", async () => {
    const d = openDialog();
    await tick();
    for (const wrong of [" alice", "alice ", "Alice", "ALICE"]) {
      type(wrong);
      await tick();
      expect(d.confirmButton()?.disabled, `"${wrong}" não confirma`).toBe(true);
    }
    type("alice");
    await tick();
    expect(d.confirmButton()?.disabled).toBe(false);
  });

  it("nome com espaço e unicode funciona: o alvo exato habilita e variações não", async () => {
    const d = openDialog({ target: "Ana Ñ", body: "Digite Ana Ñ para confirmar." });
    await tick();
    type("Ana");
    await tick();
    expect(d.confirmButton()?.disabled, `"Ana" não confirma o alvo "Ana Ñ"`).toBe(true);
    type("Ana Ñ");
    await tick();
    expect(d.confirmButton()?.disabled, `"Ana Ñ" exato confirma`).toBe(false);
    type("Ana ñ");
    await tick();
    expect(d.confirmButton()?.disabled, `case difere ("Ana ñ" ≠ "Ana Ñ")`).toBe(true);
  });

  it("Enter confirma só quando o nome bate", async () => {
    const onConfirm = vi.fn(async () => undefined);
    const d = openDialog({ onConfirm });
    await tick();
    type("ali");
    await tick();
    press("Enter");
    await tick();
    expect(onConfirm, "Enter com nome errado não confirma").not.toHaveBeenCalled();
    type("alice");
    await tick();
    press("Enter");
    await tick();
    expect(onConfirm, "Enter com nome exato confirma").toHaveBeenCalledTimes(1);
    expect(d.dialog(), "diálogo continua (onConfirm não fecha)").toBeDefined();
  });

  it("o clique no botão de confirmar chama onConfirm quando o nome bate", async () => {
    const onConfirm = vi.fn(async () => undefined);
    openDialog({ onConfirm });
    await tick();
    type("alice");
    await tick();
    d0click();
    await tick();
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("o campo recebe o foco ao abrir e tem rótulo acessível", async () => {
    openDialog();
    await tick();
    await tick();
    const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    expect(input, "campo existe").toBeDefined();
    expect(document.activeElement, "foco no campo ao abrir").toBe(input);
    // Rótulo: o texto que o corpo pede ("Digite <alvo> para confirmar."), em
    // qualquer idioma — o campo é alcançável por esse rótulo.
    const labelled = input?.labels?.[0]?.textContent ?? "";
    expect(labelled).toMatch(/alice/);
    expect(labelled).toMatch(/confirm|confirma/i);
  });

  it("Esc fecha o diálogo quando não está pendente", async () => {
    const onClose = vi.fn();
    openDialog({ onClose });
    await tick();
    press("Escape");
    await tick();
    expect(onClose, "Esc fecha").toHaveBeenCalledTimes(1);
  });

  // Quem ouve o Esc no documento (o popover do grafo) só o ignora quando o
  // diálogo já o marcou como tratado, inclusive com a ação pendente.
  it.each([
    { pending: false, closes: 1 },
    { pending: true, closes: 0 },
  ])("Esc chega ao documento como já tratado (pending: $pending)", async ({ pending, closes }) => {
    const onClose = vi.fn();
    const d = openDialog({ onClose, pending });
    await tick();
    const seen: boolean[] = [];
    const listener = (event: Event) => seen.push(event.defaultPrevented);
    document.addEventListener("keydown", listener);
    try {
      d.input()!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    } finally {
      document.removeEventListener("keydown", listener);
    }
    await tick();
    expect(seen).toEqual([true]);
    expect(onClose).toHaveBeenCalledTimes(closes);
  });

  it("pending desabilita o confirmar mesmo com o nome batendo", async () => {
    const d = openDialog({ pending: true });
    await tick();
    type("alice");
    await tick();
    expect(d.confirmButton()?.disabled, "pending bloqueia o confirmar").toBe(true);
  });

  it("pending desabilita o cancelar e não chama onClose", async () => {
    const onClose = vi.fn();
    const d = openDialog({ pending: true, onClose });
    await tick();
    const cancel = d.cancelButton();
    expect(cancel).toBeDefined();
    expect(cancel?.disabled).toBe(true);
    cancel?.click();
    await tick();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("erro de onConfirm aparece no diálogo, que continua aberto", async () => {
    const onConfirm = vi.fn(async () => {
      throw new Error("engine disse não");
    });
    const d = openDialog({ onConfirm });
    await tick();
    type("alice");
    await tick();
    d0click();
    await tick();
    await tick();
    const alert = d.dialog()?.querySelector('[role="alert"]');
    expect(alert?.textContent, "erro visível").toContain("engine disse não");
    expect(d.dialog(), "diálogo continua aberto no erro").toBeDefined();
  });
});

// Clique no botão de confirmar (helper local: o botão é encontrado pelo rótulo).
function d0click(): void {
  const button = Array.from(document.querySelectorAll('[role="dialog"] button')).find((b) =>
    /Desabilitar|Disable/i.test(b.textContent ?? ""),
  ) as HTMLButtonElement | undefined;
  if (!button) throw new Error("botão de confirmar não encontrado");
  button.click();
}