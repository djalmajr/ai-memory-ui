import { render } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CommandPalette } from "~/components/command-palette";
import type { SearchHit } from "~/lib/types";

// Fatia B2, grupo telas de servidor (J6-F1): a busca global mostrava o escore
// cru do engine (ex.: "-2.1e-6") rotulado como resultado de ranking. O escore
// não aparece mais; a ordem é a do engine.

const tick = () => new Promise((r) => setTimeout(r, 0));

// jsdom não tem scrollIntoView; o palette o chama para manter o cursor ativo
// visível (nada a ver com o alvo do teste).
Element.prototype.scrollIntoView = function scrollIntoView() {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };

// jsdom não tem ResizeObserver, que a ScrollArea usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const HIT: SearchHit = {
  kind: "note",
  path: "notes/a.md",
  project: "e2e-proj",
  rank: -2.1e-6,
  snippet: "trecho com <mark>semeada</mark>",
  title: "Página semeada",
  workspace: "e2e-ws",
};

async function mount(): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => (
      <CommandPalette
        loading={false}
        onInput={() => undefined}
        onClose={() => undefined}
        onSelect={vi.fn()}
        onTargetChange={() => undefined}
        open={true}
        query="semeada"
        results={[HIT]}
        submitted="semeada"
        target={{ kind: "global" }}
        workspaces={[]}
      />
    ),
    host,
  );
  await tick();
  await tick();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("server-ops-checkpoints: a busca global não mostra o escore cru", () => {
  it("o resultado aparece sem o rank negativo e sem o rótulo 'rank'", async () => {
    const dispose = await mount();
    const text = document.body.textContent ?? "";
    expect(text).toContain("Página semeada");
    expect(text).not.toContain("-2.1e-6");
    expect(text).not.toContain("rank");
    expect(text).not.toMatch(/-?\d+\.\d+e-?\d+/);
    dispose();
  });
});