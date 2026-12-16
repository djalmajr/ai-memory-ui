import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { switchLocale } from "~/lib/i18n";
import { LanguageSwitcher, ThemeToggle } from "~/components/user-menu";

// jsdom não tem ResizeObserver, que o popover pode usar.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
  switchLocale("en");
});

function mount(node: () => JSX.Element) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(node, host);
  return { dispose, host };
}

describe("nomes acessíveis do cabeçalho seguem o idioma", () => {
  it("botão de tema: Toggle color theme (en) e Alternar tema de cores (pt-BR)", async () => {
    const { dispose, host } = mount(() => <ThemeToggle />);
    await tick();
    const button = host.querySelector<HTMLButtonElement>('[data-testid="theme-toggle"]')!;
    expect(button.getAttribute("aria-label")).toBe("Toggle color theme");

    switchLocale("pt-BR");
    await tick();
    expect(button.getAttribute("aria-label")).toBe("Alternar tema de cores");
    dispose();
  });

  it("seletor de idioma: nome acessível traduzido e troca funciona (não é morto)", async () => {
    const { dispose, host } = mount(() => <LanguageSwitcher />);
    await tick();
    const trigger = host.querySelector<HTMLButtonElement>('[data-testid="language-switcher"]')!;
    expect(trigger.getAttribute("aria-label")).toBe("Language");

    trigger.click();
    await tick();
    await tick();
    const portuguese = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Português",
    )!;
    expect(portuguese).toBeDefined();
    portuguese.click();
    await tick();
    expect(trigger.getAttribute("aria-label")).toBe("Idioma");
    expect(trigger.textContent?.trim()).toBe("PT");
    dispose();
  });
});
