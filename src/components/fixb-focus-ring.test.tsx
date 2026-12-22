import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { Frontmatter } from "~/components/page-reader";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";

// Fatia B2, grupo foco (r4-F4, r2-F1): o `<summary>` do Frontmatter e o
// painel de abas ganham anel `focus-visible` (tokens do DESIGN.md — `ring`).
// O painel só é parada de foco (tabindex) quando não há nada focável dentro;
// com controle dentro, o tabindex sai (a parada invisível competia com o Tab
// real e o foco parava sem indicador).

const tick = () => new Promise((r) => setTimeout(r, 0));

async function mount(make: () => JSX.Element): Promise<() => void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(make, host);
  await tick();
  await tick();
  return dispose;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("scope-page-reader: o anel de foco aparece pelo focus-visible no summary e no painel de abas", () => {
  it("o gatilho do Frontmatter tem anel focus-visible (r4-F4)", async () => {
    const dispose = await mount(() => <Frontmatter frontmatter={{ tags: ["alpha"] }} />);
    const trigger = document.querySelector<HTMLButtonElement>('[data-testid="frontmatter"] button');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute("aria-expanded")).toBe("false");
    expect(trigger?.className).toContain("focus-visible:ring-2");
    expect(trigger?.className).toContain("focus-visible:ring-ring");
    dispose();
  });

  it("o painel de abas tem anel focus-visible e tabindex só sem conteúdo focável (r2-F1)", async () => {
    const dispose = await mount(() => (
      <Tabs defaultValue="empty">
        <TabsList>
          <TabsTrigger value="empty">Empty</TabsTrigger>
          <TabsTrigger value="full">Full</TabsTrigger>
        </TabsList>
        <TabsContent keepMounted value="empty">Só texto estático.</TabsContent>
        <TabsContent keepMounted value="full">
          <button type="button">Controle focável</button>
        </TabsContent>
      </Tabs>
    ));

    const emptyPanel = document.querySelector('[role="tabpanel"][id$="-panel-empty"]');
    const fullPanel = document.querySelector('[role="tabpanel"][id$="-panel-full"]');
    expect(emptyPanel).not.toBeNull();
    expect(fullPanel).not.toBeNull();

    // Anel de foco nos dois painéis (a parada visível quando focável).
    expect(emptyPanel?.className).toContain("focus-visible:ring-2");
    expect(fullPanel?.className).toContain("focus-visible:ring-2");

    // Sem nada focável dentro, o painel é parada de foco (tabindex=0).
    expect(emptyPanel?.getAttribute("tabindex")).toBe("0");
    // Com controle focável dentro, o tabindex sai — o Tab vai para o controle.
    expect(fullPanel?.hasAttribute("tabindex")).toBe(false);
    dispose();
  });

  it("o tabindex do painel acompanha conteúdo que entra depois (MutationObserver)", async () => {
    const dispose = await mount(() => (
      <Tabs defaultValue="dyn">
        <TabsList>
          <TabsTrigger value="dyn">Dyn</TabsTrigger>
        </TabsList>
        <TabsContent keepMounted value="dyn">Só texto estático.</TabsContent>
      </Tabs>
    ));
    const panel = document.querySelector('[role="tabpanel"][id$="-panel-dyn"]');
    expect(panel?.getAttribute("tabindex")).toBe("0");

    // Insere um controle focável direto no painel: o observer remove o
    // tabindex (o painel deixa de ser parada de foco).
    const button = document.createElement("button");
    button.type = "button";
    panel?.appendChild(button);
    await tick();
    await tick();
    expect(panel?.hasAttribute("tabindex")).toBe(false);
    dispose();
  });
});