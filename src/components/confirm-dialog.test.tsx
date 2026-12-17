import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialog } from "./confirm-dialog";

const tick = () => new Promise((r) => setTimeout(r, 0));

function mount(over: Partial<Parameters<typeof ConfirmDialog>[0]> = {}) {
  const props = {
    body: "ação irreversível",
    confirmLabel: "Confirmar",
    title: "Confirmar",
    onClose: vi.fn(),
    onConfirm: vi.fn(),
    ...over,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <ConfirmDialog {...props} />, host);
  return { props, dispose };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("ConfirmDialog: o Esc é do diálogo (preventDefault) e fecha", () => {
  it("Esc chama preventDefault e fecha o diálogo", async () => {
    const { props, dispose } = mount();
    await tick();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.getAttribute("aria-modal")).toBe("true");
    const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    dialog!.dispatchEvent(event);
    // O diálogo é dono do Esc: `preventDefault` marca isso para quem ouve o
    // Esc no documento (o popover do nó no /graph não fecha por cima dele).
    expect(event.defaultPrevented).toBe(true);
    expect(props.onClose).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("Esc não fecha o diálogo pendente", async () => {
    const { props, dispose } = mount({ pending: true });
    await tick();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    dialog!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect(props.onClose).not.toHaveBeenCalled();
    dispose();
  });
});

describe("ConfirmDialog: o foco prende dentro do diálogo (F5)", () => {
  it("Tab no último foco volta ao primeiro; Shift+Tab no primeiro volta ao último", async () => {
    const { dispose } = mount();
    await tick();
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const buttons = Array.from(dialog.querySelectorAll<HTMLElement>("button"));
    // Cancelar + confirmar — só eles participam do ciclo.
    expect(buttons.length).toBe(2);
    const [first, last] = buttons;

    // Do último (confirmar), Tab circula de volta ao primeiro (cancelar).
    last.focus();
    expect(document.activeElement).toBe(last);
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    dialog.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);

    // Do primeiro (cancelar), Shift+Tab circula de volta ao último.
    const shiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    dialog.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);

    dispose();
  });
});