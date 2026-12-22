import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Select } from "./select";

// jsdom não tem ResizeObserver, que a ScrollArea da lista usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async () => {
  flush();
  await tick();
  await tick();
  flush();
};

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

const trigger = () => document.querySelector<HTMLButtonElement>('button[aria-haspopup="listbox"]')!;
const options = () => Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
const content = () => document.querySelector<HTMLElement>('[data-slot="select-content"]');
const highlighted = () => options().find((option) => option.hasAttribute("data-highlighted"));
const isClosed = () => {
  const panel = content();
  return !panel || panel.hasAttribute("hidden") || panel.hasAttribute("data-closed");
};
const key = (k: string, init: KeyboardEventInit = {}) => {
  content()!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));
};

async function openSelect() {
  trigger().click();
  await settle();
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("Select: listbox operável por teclado (F12)", () => {
  it("abre com a opção selecionada como ativa", async () => {
    const { dispose } = mount("desc", vi.fn());
    await settle();
    await openSelect();
    expect(options().length).toBe(3);
    const desc = options().find((option) => option.textContent?.includes("Desc"))!;
    expect(highlighted()?.id).toBe(desc.id);
    dispose();
  });

  it("ArrowDown/ArrowUp movem a opção ativa", async () => {
    const { dispose } = mount("asc", vi.fn());
    await settle();
    await openSelect();
    key("ArrowDown");
    await settle();
    const desc = options().find((option) => option.textContent?.includes("Desc"))!;
    expect(highlighted()?.id).toBe(desc.id);
    key("ArrowUp");
    await settle();
    const asc = options().find((option) => option.textContent?.includes("Asc"))!;
    expect(highlighted()?.id).toBe(asc.id);
    key("ArrowUp");
    await settle();
    expect(highlighted()?.id).toBe(asc.id);
    dispose();
  });

  it("Enter seleciona a opção ativa e fecha", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    key("ArrowDown");
    await settle();
    key("Enter");
    await settle();
    expect(onChange).toHaveBeenCalledWith("desc");
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("Espaço seleciona a opção ativa e fecha", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    key("ArrowDown");
    key("ArrowDown");
    await settle();
    key(" ");
    await settle();
    expect(onChange).toHaveBeenCalledWith("auto");
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("Esc fecha sem mudar a seleção", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    key("ArrowDown");
    await settle();
    key("Escape");
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("mouse continua selecionando (clique na opção)", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    options().find((option) => option.textContent?.includes("Auto"))!.click();
    await settle();
    expect(onChange).toHaveBeenCalledWith("auto");
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("dentro de um <label>, clicar na opção escolhe uma vez e não abre a lista de novo", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onChange = vi.fn();
    const dispose = render(
      () => (
        <label>
          Papel
          <Select options={OPTIONS} value="asc" onChange={onChange} />
        </label>
      ),
      host,
    );
    await settle();
    await openSelect();
    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    options().find((option) => option.textContent?.includes("Auto"))!.dispatchEvent(click);
    await settle();
    expect(onChange.mock.calls).toEqual([["auto"]]);
    // É o que impede o navegador de repetir o clique no controle do rótulo.
    expect(click.defaultPrevented).toBe(true);
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("dentro de um diálogo com Esc próprio, o 1º Esc fecha só a lista e o 2º chega ao diálogo", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onEscape = vi.fn();
    const dispose = render(
      () => (
        <div role="dialog" onKeyDown={(event) => event.key === "Escape" && onEscape()}>
          <Select options={OPTIONS} value="asc" onChange={vi.fn()} />
        </div>
      ),
      host,
    );
    await settle();
    await openSelect();
    const escape = () =>
      trigger().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    escape();
    await settle();
    expect(isClosed()).toBe(true);
    expect(onEscape).not.toHaveBeenCalled();
    escape();
    await settle();
    expect(onEscape).toHaveBeenCalledTimes(1);
    dispose();
  });

  it.each([
    ["na opção", '[role="option"]', false, true],
    ["na busca", 'input[role="combobox"]', false, true],
    ["na busca, compondo texto (IME)", 'input[role="combobox"]', true, false],
  ])("Esc %s não chega ao diálogo", async (_name, selector, isComposing, closes) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onEscape = vi.fn();
    const dispose = render(
      () => (
        <div role="dialog" onKeyDown={(event) => event.key === "Escape" && onEscape()}>
          <Select options={OPTIONS} searchable value="asc" onChange={vi.fn()} />
        </div>
      ),
      host,
    );
    await settle();
    await openSelect();
    document.querySelector(selector)!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing }),
    );
    await settle();
    expect(isClosed()).toBe(closes);
    expect(onEscape).not.toHaveBeenCalled();
    dispose();
  });

  it("valor fora das opções mostra o placeholder; quando a opção chega, mostra o rótulo", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [items, setItems] = createSignal<typeof OPTIONS>([]);
    const dispose = render(
      () => <Select options={items()} placeholder="Escolha" value="desc" onChange={vi.fn()} />,
      host,
    );
    await settle();
    expect(trigger().textContent).toContain("Escolha");
    expect(trigger().textContent).not.toContain("desc");
    setItems(OPTIONS);
    await settle();
    expect(trigger().textContent).toContain("Desc");
    dispose();
  });

  it("escolher o mesmo valor fecha a lista sem chamar onChange", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    options().find((option) => option.textContent?.includes("Asc"))!.click();
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("desabilitado não abre", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => <Select disabled options={OPTIONS} value="asc" onChange={vi.fn()} />,
      host,
    );
    await settle();
    expect(trigger().disabled).toBe(true);
    await openSelect();
    expect(isClosed()).toBe(true);
    dispose();
  });

  it("Espaço na busca é texto: não escolhe nem fecha", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange, true);
    await settle();
    await openSelect();
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    const space = new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true });
    input.dispatchEvent(space);
    await settle();
    expect(space.defaultPrevented).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
    expect(isClosed()).toBe(false);
    dispose();
  });

  it("ArrowDown não passa da última opção", async () => {
    const { dispose } = mount("auto", vi.fn());
    await settle();
    await openSelect();
    key("ArrowDown");
    key("ArrowDown");
    await settle();
    const auto = options().find((option) => option.textContent?.includes("Auto"))!;
    expect(highlighted()?.id).toBe(auto.id);
    dispose();
  });

  it("busca sem resultado não aponta para um item inexistente", async () => {
    const { dispose } = mount("asc", vi.fn(), true);
    await settle();
    await openSelect();
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    input.value = "zzz";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    key("ArrowDown");
    await settle();
    expect(options().filter((option) => !option.hasAttribute("hidden")).length).toBe(0);
    expect(input.getAttribute("aria-activedescendant")).toBeNull();
    expect(document.querySelector("[data-slot=select-empty]")?.hasAttribute("data-empty")).toBe(true);
    dispose();
  });

  it("opções ficam fora da ordem de Tab", async () => {
    const { dispose } = mount("asc", vi.fn());
    await settle();
    await openSelect();
    expect(options().every((option) => option.tabIndex === -1)).toBe(true);
    dispose();
  });

  it("Enter escolhe a última opção destacada", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");
    await settle();
    expect(onChange).toHaveBeenCalledWith("auto");
    expect(onChange).not.toHaveBeenCalledWith("asc");
    dispose();
  });

  it("Espaço escolhe a última opção destacada", async () => {
    const onChange = vi.fn();
    const { dispose } = mount("asc", onChange);
    await settle();
    await openSelect();
    key("ArrowDown");
    key("ArrowDown");
    key(" ");
    await settle();
    expect(onChange).toHaveBeenCalledWith("auto");
    dispose();
  });

  it("atualiza o rótulo com a lista aberta sem perder o valor", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [items, setItems] = createSignal(OPTIONS);
    const dispose = render(
      () => <Select options={items()} value="asc" onChange={vi.fn()} />,
      host,
    );
    await settle();
    await openSelect();
    setItems([{ label: "Ascending", value: "asc" }, ...OPTIONS.slice(1)]);
    await settle();
    expect(trigger().textContent).toContain("Ascending");
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    dispose();
  });

  it("o campo controlado conserva texto e cursor ao editar no meio", async () => {
    const { dispose } = mount("asc", vi.fn(), true);
    await settle();
    await openSelect();
    const input = document.querySelector<HTMLInputElement>('input[role="combobox"]')!;
    input.value = "as";
    input.setSelectionRange(1, 1);
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    expect(input.value).toBe("as");
    expect(input.selectionStart).toBe(1);
    input.value = "a b";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    await settle();
    expect(input.value).toBe("a b");
    dispose();
  });
});

describe("Select: nome acessível do gatilho", () => {
  const labelledByIds = () =>
    (trigger().getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);

  it("com <label> wrapper, aria-labelledby aponta o rótulo e o valor", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const label = document.createElement("label");
    host.appendChild(label);
    label.textContent = "sessão";
    const dispose = render(
      () => <Select options={OPTIONS} value="desc" onChange={vi.fn()} />,
      label,
    );
    await settle();
    await settle();
    const ids = labelledByIds();
    expect(ids.length).toBe(2);
    const labelEl = document.getElementById(ids[0]);
    const valueEl = document.getElementById(ids[1]);
    expect(labelEl).toBe(label);
    expect(labelEl!.textContent).toContain("sessão");
    expect(valueEl!.textContent).toContain("Desc");
    dispose();
  });

  it("sem <label> wrapper, aria-labelledby aponta só o valor", async () => {
    const { dispose } = mount("asc", vi.fn());
    await settle();
    await settle();
    const ids = labelledByIds();
    expect(ids.length).toBe(1);
    expect(document.getElementById(ids[0])!.textContent).toContain("Asc");
    dispose();
  });

  it("o valor anunciado é o da seleção atual", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const label = document.createElement("label");
    host.appendChild(label);
    label.textContent = "ordem";
    const dispose = render(
      () => <Select options={OPTIONS} value="desc" onChange={vi.fn()} />,
      label,
    );
    await settle();
    await settle();
    const ids = labelledByIds();
    const valueEl = document.getElementById(ids[1]);
    expect(valueEl!.textContent).toContain("Desc");
    dispose();
  });
});
