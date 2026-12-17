import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "./select";

// jsdom não tem ResizeObserver, que a ScrollArea da lista usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

const OPTIONS = [
  { label: "Asc", value: "asc" },
  { label: "Desc", value: "desc" },
  { label: "Auto", value: "auto" },
];

function mount(value: string, onChange: (v: string) => void, searchable = false) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => <Select options={OPTIONS} value={value} onChange={onChange} searchable={searchable} />,
    host,
  );
  return { dispose };
}

async function openSelect() {
  document.querySelector<HTMLElement>('button[aria-haspopup="listbox"]')!.click();
  await tick();
  await tick();
}

const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const listbox = () => document.querySelector<HTMLElement>('[role="listbox"]')!;
const key = (k: string, init: KeyboardEventInit = {}) =>
  listbox().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("Select: listbox operável por teclado (F12)", () => {
  it("abre com a opção selecionada como ativa (aria-activedescendant)", async () => {
    const { dispose } = mount("desc", vi.fn());
    await tick();
    await openSelect();
    expect(options().length).toBe(3);
    const desc = options().find((o) => o.textContent?.includes("Desc"))!;
    expect(listbox().getAttribute("aria-activedescendant")).toBe(desc.id);
    dispose();
  });

  it("ArrowDown/ArrowUp movem a opção ativa", async () => {
    const { dispose } = mount("asc", vi.fn());
    await tick();
    await openSelect();
    // Começa em asc (índice 0); desce até desc (índice 1).
    key("ArrowDown");
    await tick();
    const desc = options().find((o) => o.textContent?.includes("Desc"))!;
    expect(listbox().getAttribute("aria-activedescendant")).toBe(desc.id);
    // Sobe de volta.
    key("ArrowUp");
    await tick();
    const asc = options().find((o) => o.textContent?.includes("Asc"))!;
    expect(listbox().getAttribute("aria-activedescendant")).toBe(asc.id);
    // Não passa do primeiro.
    key("ArrowUp");
    await tick();
    expect(listbox().getAttribute("aria-activedescendant")).toBe(asc.id);
    dispose();
  });

  it("Enter seleciona a opção ativa e fecha", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await tick();
    await openSelect();
    key("ArrowDown");
    await tick();
    key("Enter");
    await tick();
    expect(onChange).toHaveBeenCalledWith("desc");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    dispose();
  });

  it("Espaço seleciona a opção ativa e fecha", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await tick();
    await openSelect();
    key("ArrowDown");
    key("ArrowDown");
    await tick();
    key(" ");
    await tick();
    expect(onChange).toHaveBeenCalledWith("auto");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    dispose();
  });

  it("Esc fecha sem mudar a seleção", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await tick();
    await openSelect();
    key("ArrowDown");
    await tick();
    // Esc é tratado pelo popover (fecha e devolve o foco ao gatilho).
    key("Escape");
    await tick();
    await tick();
    expect(onChange).not.toHaveBeenCalled();
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    dispose();
  });

  it("mouse continua selecionando (clique na opção)", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await tick();
    await openSelect();
    options().find((o) => o.textContent?.includes("Auto"))!.click();
    await tick();
    expect(onChange).toHaveBeenCalledWith("auto");
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    dispose();
  });

  it("ArrowDown não passa da última opção", async () => {
    const { dispose } = mount("auto", vi.fn());
    await tick();
    await openSelect();
    key("ArrowDown");
    key("ArrowDown");
    await tick();
    const auto = options().find((o) => o.textContent?.includes("Auto"))!;
    expect(listbox().getAttribute("aria-activedescendant")).toBe(auto.id);
    dispose();
  });

  it("busca sem resultado não aponta aria-activedescendant para id inexistente", async () => {
    const { dispose } = mount("asc", vi.fn(), true);
    await tick();
    await openSelect();
    const input = listbox().querySelector("input")!;
    input.value = "zzz";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await tick();
    key("ArrowDown");
    await tick();
    expect(options().length).toBe(0);
    expect(listbox().getAttribute("aria-activedescendant")).toBeNull();
    dispose();
  });

  it("opções ficam fora da ordem de Tab", async () => {
    const { dispose } = mount("asc", vi.fn());
    await tick();
    await openSelect();
    expect(options().every((o) => o.tabIndex === -1)).toBe(true);
    dispose();
  });

  it("Enter numa opção focada escolhe essa opção, não a ativa", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await tick();
    await openSelect();
    const auto = options().find((o) => o.textContent?.includes("Auto"))!;
    auto.focus();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    auto.dispatchEvent(event);
    // jsdom não sintetiza o clique da ativação nativa: o handler só não pode
    // cancelar a ativação nem escolher a opção ativa (asc).
    expect(event.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalledWith("asc");
    auto.click();
    await tick();
    expect(onChange).toHaveBeenCalledWith("auto");
    expect(onChange).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("Espaço numa opção focada não escolhe a opção ativa", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await tick();
    await openSelect();
    const auto = options().find((o) => o.textContent?.includes("Auto"))!;
    auto.focus();
    const event = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    auto.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    dispose();
  });
});
