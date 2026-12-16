import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PurgeProjectDialog } from "./workspace-detail";

const tick = () => new Promise((r) => setTimeout(r, 0));

function mount(over: Partial<Parameters<typeof PurgeProjectDialog>[0]> = {}) {
  const props = {
    error: null,
    force: false,
    pending: false,
    project: "alpha",
    onClose: vi.fn(),
    onConfirm: vi.fn(),
    onForceChange: vi.fn(),
    ...over,
  };
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <PurgeProjectDialog {...props} />, host);
  return { props, dispose };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("PurgeProjectDialog: purga como modal", () => {
  it("renderiza role=dialog com nome do projeto, Forçar e Cancelar/Confirmar", async () => {
    const { dispose } = mount();
    await tick();

    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("alpha");
    expect(dialog!.textContent).toMatch(/Forçar|Force/);
    expect(dialog!.textContent).toMatch(/Cancelar|Cancel/);
    expect(dialog!.textContent).toMatch(/Confirmar|Confirm/);
    dispose();
  });

  it("Confirmar chama onConfirm uma vez; pendente desabilita e rotula carregando", async () => {
    const { props, dispose } = mount();
    await tick();
    const buttons = Array.from(document.querySelectorAll('[role="dialog"] button'));
    const confirm = buttons.find((b) => /Confirmar|Confirm/.test(b.textContent ?? ""))! as HTMLElement;
    confirm.click();
    await tick();
    expect(props.onConfirm).toHaveBeenCalledTimes(1);
    dispose();

    const pending = mount({ pending: true });
    await tick();
    const pButtons = Array.from(document.querySelectorAll('[role="dialog"] button'));
    const pConfirm = pButtons.find(
      (b) => (b as HTMLButtonElement).disabled && /Carregando|Loading/.test(b.textContent ?? ""),
    );
    expect(pConfirm).toBeDefined();
    expect(pButtons.every((b) => (b as HTMLButtonElement).disabled)).toBe(true);
    pending.dispose();
  });

  it("erro aparece dentro do diálogo (que continua aberto)", async () => {
    const { dispose } = mount({ error: "boom-purge" });
    await tick();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("boom-purge");
    dispose();
  });
});
