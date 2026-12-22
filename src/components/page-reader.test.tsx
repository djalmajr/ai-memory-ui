import { render } from "@solidjs/web";
import { flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { Frontmatter } from "~/components/page-reader";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const disposers: Array<() => void> = [];

async function settle() {
  flush();
  await tick();
  await tick();
  flush();
}

async function mountFrontmatter() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <Frontmatter frontmatter={{ tags: ["alpha"], owner: "Ada" }} />, host);
  disposers.push(dispose);
  await settle();
  return host;
}

function trigger(host: HTMLElement): HTMLButtonElement {
  const element = host.querySelector<HTMLButtonElement>('[data-testid="frontmatter"] button');
  if (!element) throw new Error("frontmatter trigger not found");
  return element;
}

function panel(host: HTMLElement): HTMLElement {
  const element = host.querySelector<HTMLElement>('[data-testid="frontmatter"] [data-slot="collapsible-panel"]');
  if (!element) throw new Error("frontmatter panel not found");
  return element;
}

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.innerHTML = "";
});

describe("page reader frontmatter", () => {
  it("starts closed and toggles the content with a button press", async () => {
    const host = await mountFrontmatter();
    const button = trigger(host);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(panel(host).textContent).toContain("alpha");

    button.click();
    await settle();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(panel(host).hasAttribute("hidden")).toBe(false);

    button.click();
    await settle();
    expect(button.getAttribute("aria-expanded")).toBe("false");
  });

  it("uses a native button and keeps the closed content findable by the browser", async () => {
    const host = await mountFrontmatter();
    // Enter e Espaço são do botão nativo: um tratamento próprio alternaria duas vezes.
    expect(trigger(host).type).toBe("button");
    expect(panel(host).getAttribute("hidden")).toBe("until-found");
  });
});
