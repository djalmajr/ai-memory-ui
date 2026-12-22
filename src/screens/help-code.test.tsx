import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("~/components/shell", () => ({
  Shell: (props: { children?: unknown }) => props.children,
}));

import { HelpScreen } from "./help";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const tick = () => new Promise((r) => setTimeout(r, 0));
const disposers: Array<() => void> = [];

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
});

describe("Ajuda: nome de arquivo no texto corrido dentro de <code>", () => {
  it("CLAUDE.md/AGENTS.md aparece em <code> com o estilo inline (bg-muted)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    disposers.push(render(() => <HelpScreen />, host));
    await tick();

    const codes = Array.from(document.querySelectorAll("code"));
    const fileCodes = codes.filter((c) => c.textContent === "CLAUDE.md/AGENTS.md");
    expect(fileCodes.length).toBeGreaterThanOrEqual(2);
    for (const c of fileCodes) {
      expect(c.className).toContain("bg-muted");
      expect(c.className).toContain("rounded");
    }
    // O bloco .ai-memory.toml já vivia dentro de <pre><code>.
    expect(codes.some((c) => (c.textContent ?? "").includes(".ai-memory.toml"))).toBe(true);
  });
});
