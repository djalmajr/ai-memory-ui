import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/query", () => ({
  useQuery: () => ({
    data: [],
    error: null,
    isError: false,
    isPending: false,
    refetch: vi.fn(async () => undefined),
  }),
}));

vi.mock("~/lib/admin-api", () => ({
  adminBackup: vi.fn(async () => ({ blob: new Blob(), filename: "backup.db" })),
  adminCheckpoints: vi.fn(async () => []),
}));

vi.mock("~/lib/auth", () => ({
  canMutate: () => true,
  tier: () => "admin",
}));

// O chrome do shell não é o alvo: o teste é o Esc do diálogo de restore.
vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}));

import { BackupsScreen } from "./backups";

// jsdom não tem ResizeObserver, que a ScrollArea da grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("Backups: o Esc do diálogo de restore fecha com preventDefault", () => {
  it("Esc no diálogo chama preventDefault e fecha", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(() => <BackupsScreen />, host);
    await tick();
    await tick();

    const restore = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
      (b) => b.textContent?.trim() === "Restore",
    );
    expect(restore, "botão Restore não encontrado").not.toBeUndefined();
    restore!.click();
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
    await tick();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    dispose();
  });
});