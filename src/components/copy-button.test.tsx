import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CodeBlock } from "~/components/code-block";
import { CopyButton } from "~/components/copy-button";

const tick = () => new Promise((r) => setTimeout(r, 0));

function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
}

function mountCopyButton() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <CopyButton copiedLabel="Copied" errorLabel="Copy failed" label="Copy" text="hello" />
    ),
    host,
  );
  const button = () => document.querySelector<HTMLButtonElement>("button")!;
  return { button, dispose, host };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("CopyButton: retorno visível de cópia", () => {
  it("sucesso mostra Copiado e volta a Copiar sozinho após ~2s", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    stubClipboard(writeText);
    const { button, dispose } = mountCopyButton();
    await tick();
    expect(button().textContent).toContain("Copy");

    button().click();
    await tick();
    await tick();
    expect(writeText).toHaveBeenCalledWith("hello");
    expect(button().textContent).toContain("Copied");

    await new Promise((r) => setTimeout(r, 2100));
    expect(button().textContent).toContain("Copy");
    expect(button().textContent).not.toContain("Copied");
    dispose();
  }, 10000);

  it("clipboard negado mostra mensagem de erro, sem fingir sucesso", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    const { button, dispose, host } = mountCopyButton();
    await tick();
    button().click();
    await tick();
    await tick();
    expect(host.textContent).toContain("Copy failed");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Copy failed");
    expect(button().textContent).not.toContain("Copied");
    dispose();
  });
});

describe("CodeBlock: retorno visível de cópia", () => {
  function mountCodeBlock() {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CodeBlock
          copiedLabel="Copied"
          copyLabel="Copy"
          errorLabel="Copy failed"
          snippets={[{ id: "a", label: "A", code: "cmd-a" }]}
        />
      ),
      host,
    );
    return { dispose, host };
  }

  it("clipboard negado mostra a mensagem de erro no bloco", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    const { dispose, host } = mountCodeBlock();
    await tick();
    const button = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Copy"),
    )!;
    button.click();
    await tick();
    await tick();
    expect(host.textContent).toContain("Copy failed");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Copy failed");
    dispose();
  });

  it("sucesso troca o botão para Copiado", async () => {
    stubClipboard(async () => undefined);
    const { dispose, host } = mountCodeBlock();
    await tick();
    const button = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Copy"),
    )!;
    button.click();
    await tick();
    await tick();
    expect(host.textContent).toContain("Copied");
    dispose();
  });

  it("troca de snippet pelo papel de aba", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <CodeBlock
          copiedLabel="Copied"
          copyLabel="Copy"
          errorLabel="Copy failed"
          snippets={[
            { id: "a", label: "A", code: "cmd-a" },
            { id: "b", label: "B", code: "cmd-b" },
          ]}
        />
      ),
      host,
    );
    await tick();
    const tabs = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    expect(tabs.map((tab) => tab.getAttribute("aria-selected"))).toEqual(["true", "false"]);
    tabs[1]!.click();
    await tick();
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect(host.querySelector("code")?.textContent).toBe("cmd-b");
    dispose();
  });
});
