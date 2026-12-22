import { render } from "@solidjs/web";
import { Show, createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "~/components/select";
import { Modal } from "./modal";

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

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function mount(overrides: Partial<Parameters<typeof Modal>[0]> = {}) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const [open, setOpen] = createSignal(true);
  const onClose = vi.fn(() => {
    setOpen(false);
    overrides.onClose?.();
  });
  const dispose = render(
    () => (
      <Show when={open()}>
        <Modal title="Example dialog" {...overrides} onClose={onClose}>
          <button type="button">First action</button>
          <button type="button">Last action</button>
        </Modal>
      </Show>
    ),
    host,
  );
  return { host, onClose, dispose };
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("Modal", () => {
  it("uses the title as the accessible name and closes on Escape", async () => {
    const { onClose, dispose } = mount();
    try {
      await tick();
      await tick();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog).not.toBeNull();
      expect(dialog.getAttribute("aria-modal")).toBe("true");
      const labelId = dialog.getAttribute("aria-labelledby");
      expect(labelId).toBeTruthy();
      expect(document.getElementById(labelId!)?.textContent).toBe("Example dialog");
      const event = new KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      dialog.dispatchEvent(event);
      await tick();
      expect(event.defaultPrevented).toBe(true);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      dispose();
    }
  });

  it("does not dismiss on Escape or backdrop while pending", async () => {
    const { onClose, dispose } = mount({ pending: true });
    try {
      await tick();
      await tick();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
      backdrop.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerType: "mouse", pointerId: 1, isPrimary: true }),
      );
      backdrop.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerType: "mouse", pointerId: 1, isPrimary: true }),
      );
      await tick();
      expect(onClose).not.toHaveBeenCalled();
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    } finally {
      dispose();
    }
  });

  it("closes on a backdrop press when it is not pending", async () => {
    const { onClose, dispose } = mount();
    try {
      await tick();
      await tick();
      const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
      backdrop.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerType: "mouse", pointerId: 1, isPrimary: true }),
      );
      backdrop.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerType: "mouse", pointerId: 1, isPrimary: true }),
      );
      await tick();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.querySelector('[role="dialog"]')).toBeNull();
    } finally {
      dispose();
    }
  });

  it("keeps an inside click open and closes only on the backdrop", async () => {
    const { onClose, dispose } = mount();
    try {
      await tick();
      await tick();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      dialog.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      await tick();
      expect(onClose).not.toHaveBeenCalled();
      const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
      backdrop.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerType: "mouse", pointerId: 1, isPrimary: true }),
      );
      backdrop.dispatchEvent(
        new PointerEvent("pointerup", { bubbles: true, button: 0, clientX: 10, clientY: 10, pointerType: "mouse", pointerId: 1, isPrimary: true }),
      );
      await tick();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      dispose();
    }
  });

  it("uses a right panel without the centered dialog offsets", async () => {
    const { dispose } = mount({ side: "right" });
    try {
      await tick();
      await tick();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      expect(dialog.className).toContain("right-0");
      expect(dialog.className).toContain("left-auto");
      expect(dialog.className).toContain("top-0");
      expect(dialog.className).toContain("translate-x-0");
      expect(dialog.className).not.toContain("top-1/2");
      expect(dialog.className).not.toContain("left-1/2");
      expect(dialog.className).not.toContain("-translate-x-1/2");
    } finally {
      dispose();
    }
  });

  it("closes only the select on the first Escape and the dialog on the second", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onClose = vi.fn();
    const dispose = render(
      () => (
        <Modal title="Selection dialog" onClose={onClose}>
          <Select
            options={[
              { label: "Asc", value: "asc" },
              { label: "Desc", value: "desc" },
            ]}
            value="asc"
            onChange={() => undefined}
          />
        </Modal>
      ),
      host,
    );
    try {
      await tick();
      await tick();
      const trigger = document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
      trigger.click();
      flush();
      await tick();
      await tick();
      const content = document.querySelector<HTMLElement>('[data-slot="select-content"]')!;
      content.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      flush();
      await tick();
      expect(content.hasAttribute("hidden") || content.hasAttribute("data-closed")).toBe(true);
      expect(onClose).not.toHaveBeenCalled();
      trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      flush();
      await tick();
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      dispose();
    }
  });

  it("restores the page when an open modal is unmounted", async () => {
    const { dispose } = mount();
    await tick();
    await tick();
    dispose();
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.querySelector("[inert]")).toBeNull();
    expect(document.body.style.overflow).not.toBe("hidden");
  });

  it("does not lose focus to body when the return trigger was removed", async () => {
    const trigger = document.createElement("button");
    const alternative = document.createElement("button");
    const app = document.createElement("main");
    app.append(trigger, alternative);
    document.body.append(app);
    trigger.focus();
    const { dispose } = mount({ returnFocusTo: trigger });
    await tick();
    await tick();
    trigger.remove();
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    await tick();
    expect(document.activeElement).toBe(alternative);
    dispose();
    app.remove();
  });

  it("uses the fallback when the return trigger becomes disabled", async () => {
    const trigger = document.createElement("button");
    const alternative = document.createElement("button");
    const app = document.createElement("main");
    app.append(trigger, alternative);
    document.body.append(app);
    trigger.focus();
    const { dispose } = mount({ returnFocusTo: trigger });
    await tick();
    await tick();
    trigger.disabled = true;
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    dialog.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await tick();
    await tick();
    expect(document.activeElement).toBe(alternative);
    dispose();
    app.remove();
  });

  it("uses the explicit return target for a button close", async () => {
    const previous = document.createElement("button");
    const requested = document.createElement("button");
    document.body.append(previous, requested);
    previous.focus();
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [open, setOpen] = createSignal(true);
    const dispose = render(
      () => (
        <Show when={open()}>
          <Modal title="Button close" returnFocusTo={requested} onClose={() => setOpen(false)}>
            <button type="button" onClick={() => setOpen(false)}>Close</button>
          </Modal>
        </Show>
      ),
      host,
    );
    await tick();
    await tick();
    const close = document.querySelector<HTMLButtonElement>('[role="dialog"] button')!;
    close.click();
    await tick();
    await tick();
    expect(document.activeElement).toBe(requested);
    dispose();
    previous.remove();
    requested.remove();
  });

  it("returns focus to the requested element", async () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();
    const { dispose } = mount({ returnFocusTo: trigger });
    try {
      await tick();
      await tick();
      const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
      dialog.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
      await tick();
      await tick();
      expect(document.activeElement).toBe(trigger);
    } finally {
      dispose();
      trigger.remove();
    }
  });
});
