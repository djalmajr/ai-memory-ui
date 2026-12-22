import { render } from "@solidjs/web";
import { Show, createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buttonVariants } from "~/components/ui/button";
import type { MyProject } from "~/lib/management-api";
import { cn } from "~/lib/utils";
import { ProjectFilter } from "./my-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea da lista usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};
Element.prototype.getAnimations ??= function () { return []; };
(Document.prototype as unknown as { getAnimations?: unknown }).getAnimations ??= function () { return []; };
HTMLElement.prototype.showPopover ??= function () { this.removeAttribute("popover"); };
HTMLElement.prototype.hidePopover ??= function () { this.removeAttribute("popover"); };
Element.prototype.checkVisibility ??= function () { return true; };
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () { return null; };
(Document.prototype as unknown as { elementsFromPoint?: unknown }).elementsFromPoint ??= function () { return []; };

const tick = () => new Promise((r) => setTimeout(r, 0));

function project(i: number, over: Partial<MyProject> = {}): MyProject {
  return {
    workspace_id: `ws-${i}`,
    workspace_name: "centralit",
    project_id: `p-${i}`,
    project_name: `projeto-${String(i).padStart(2, "0")}`,
    page_count: 0,
    session_count: 0,
    observation_count: 0,
    open_session_count: 0,
    last_updated: "",
    last_activity: "",
    ...over,
  };
}

const keyOf = (p: MyProject) => JSON.stringify([p.workspace_id, p.project_id]);
const labelOf = (p: MyProject) => `${p.workspace_name} / ${p.project_name}`;

function setup(projects: MyProject[], value: string | null, onChange: (key: string) => void) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(
    () => <ProjectFilter projects={projects} value={value} onChange={onChange} />,
    host,
  );
  return { dispose, host };
}

async function openChip() {
  document.querySelector<HTMLElement>("#my-sessions-project")!.click();
  await tick();
  return document.querySelector<HTMLInputElement>('[role="listbox"] input')!;
}

function keydown(target: Element, key: string) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
}

function typeSearch(text: string) {
  const input = document.querySelector<HTMLInputElement>('[role="listbox"] input')!;
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const optionLabels = () =>
  Array.from(document.querySelectorAll('[role="option"]')).map((el) => el.textContent?.trim());

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("ProjectFilter: gatilho de select na barra da grade", () => {
  it("mostra Projeto: workspace / projeto no gatilho, e abre a lista ao clicar", async () => {
    const projects = [project(0), project(1), project(2)];
    const { dispose } = setup(projects, keyOf(projects[1]), () => {});
    await tick();

    const trigger = document.querySelector<HTMLElement>("#my-sessions-project")!;
    // Gatilho de barra comum: outline do Restaurar + font-normal, sem o
    // tracejado de faceta (pin 6: é select comum, não filtro de faceta).
    const expected = cn(buttonVariants({ variant: "outline" }), "font-normal").split(/\s+/);
    expect(trigger.className.split(/\s+/).sort()).toEqual([...new Set(expected)].sort());
    expect(trigger.textContent).toContain(labelOf(projects[1]));

    const input = await openChip();
    expect(input).not.toBeNull();
    expect(optionLabels()).toEqual(projects.map(labelOf));
    dispose();
  });

  it("sem texto de obrigatório e sem botão de limpar a seleção (pins 5–6)", async () => {
    const projects = [project(0), project(1)];
    const { dispose } = setup(projects, keyOf(projects[0]), () => {});
    await tick();
    const trigger = document.querySelector<HTMLElement>("#my-sessions-project")!;
    expect(trigger.textContent).toContain(`Project: ${labelOf(projects[0])}`);
    expect(trigger.textContent).not.toMatch(/required|obrigatório|obligatorio/i);
    // Nada de botão de limpar aninhado nem de × de remoção no gatilho.
    expect(trigger.querySelector("button")).toBeNull();
    expect(trigger.textContent).not.toContain("×");
    dispose();
  });

  it("busca por workspace/projeto filtra a lista sem diferenciar maiúsculas", async () => {
    const projects = [
      project(0, { project_name: "alpha" }),
      project(1, { workspace_id: "ws-labs", workspace_name: "labs", project_name: "beta" }),
      project(2, { project_name: "gama" }),
    ];
    const { dispose } = setup(projects, keyOf(projects[0]), () => {});
    await tick();
    await openChip();

    typeSearch("labs");
    await tick();
    expect(optionLabels()).toEqual(["labs / beta"]);

    typeSearch("CENTRALIT");
    await tick();
    expect(optionLabels()).toEqual(["centralit / alpha", "centralit / gama"]);

    typeSearch("não-existe");
    await tick();
    expect(optionLabels()).toEqual([]);
    dispose();
  });

  it("rola o item destacado para dentro da lista ao descer com a seta", async () => {
    // jsdom não implementa scrollIntoView: registra quem foi rolado.
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.id);
    });
    const projects = Array.from({ length: 20 }, (_, i) => project(i));
    const { dispose } = setup(projects, null, () => {});
    await tick();
    const input = await openChip();
    for (let i = 0; i < 12; i++) {
      keydown(input, "ArrowDown");
    }
    await tick();
    expect(scrolled.at(-1)).toBe("my-sessions-project-option-12");
    dispose();
  });

  // F3 (rodada 3): abrir o seletor com um projeto selecionado que NÃO é o
  // primeiro — o destaque (cursor do teclado) abre sobre a seleção,
  // senão o Enter sem seta trocaria o projeto para o primeiro da lista. O
  // mutante da revisão (`setHighlight(idx >= 0 ? idx : 0)` →
  // `setHighlight(0)`) deixa o destaque sempre em 0 e este teste falha.
  it("abre com o destaque no projeto selecionado quando a seleção não é a primeira", async () => {
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.id);
    });
    const chosen: string[] = [];
    const projects = [project(0), project(1), project(2)];
    const { dispose } = setup(projects, keyOf(projects[1]), (key) => chosen.push(key));
    await tick();
    const input = await openChip();
    await tick();

    // O item rolado ao abrir é o selecionado (índice 1), não o primeiro —
    // o destaque abriu sobre a seleção.
    expect(scrolled.at(-1), "destaque rolado ao abrir").toBe("my-sessions-project-option-1");
    // O item em destaque é o selecionado (classe de destaque da barra).
    const selected = document.querySelector('[role="option"][aria-selected="true"]');
    expect(selected?.id).toBe("my-sessions-project-option-1");
    expect(selected?.className).toContain("bg-accent/60");

    // Enter sem seta escolhe o projeto em destaque — o selecionado de
    // volta, não o primeiro da lista (com o mutante, escolheria o 0).
    keydown(input, "Enter");
    await tick();
    expect(chosen).toEqual([keyOf(projects[1])]);
    dispose();
  });

  it("Enter escolhe o projeto destacado e fecha a lista", async () => {
    const chosen: string[] = [];
    const projects = [project(0), project(1), project(2)];
    const { dispose } = setup(projects, keyOf(projects[0]), (key) => chosen.push(key));
    await tick();
    const input = await openChip();

    keydown(input, "ArrowDown");
    await tick();
    keydown(input, "Enter");
    await tick();

    expect(chosen).toEqual([keyOf(projects[1])]);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    dispose();
  });

  it("Esc fecha a lista sem escolher projeto", async () => {
    const chosen: string[] = [];
    const projects = [project(0), project(1)];
    const { dispose } = setup(projects, keyOf(projects[0]), (key) => chosen.push(key));
    await tick();
    const input = await openChip();

    keydown(input, "Escape");
    await tick();

    expect(chosen).toEqual([]);
    expect(document.querySelector('[role="listbox"]')).toBeNull();
    // O Esc do painel devolve o foco ao gatilho.
    expect(document.activeElement).toBe(document.querySelector("#my-sessions-project"));
    dispose();
  });

  it("Enter escolhe e devolve o foco ao gatilho", async () => {
    const projects = [project(0), project(1)];
    const { dispose } = setup(projects, keyOf(projects[0]), () => {});
    await tick();
    const input = await openChip();

    keydown(input, "ArrowDown");
    await tick();
    keydown(input, "Enter");
    await tick();
    await tick();

    expect(document.activeElement).toBe(document.querySelector("#my-sessions-project"));
    dispose();
  });

  it("depois da escolha, o chip retoma o foco a cada remontagem da tela (carregando → grade)", async () => {
    // A tela monta o chip em estados diferentes: a escolha leva a
    // "carregando" e, quando a consulta responde, à grade. Cada troca
    // remonta o chip e tira do DOM o gatilho focado.
    const projects = [project(0), project(1)];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [value, setValue] = createSignal<string | null>(keyOf(projects[0]));
    const [phase, setPhase] = createSignal<"grid" | "loading">("grid");
    const [refocus, setRefocus] = createSignal(false);
    const chip = () => (
      <ProjectFilter
        projects={projects}
        refocus={refocus}
        value={value()}
        onChange={(key) => {
          setRefocus(true);
          setValue(key);
          setPhase("loading");
        }}
        onRefocusDone={() => setRefocus(false)}
      />
    );
    const dispose = render(
      () => (
        <Show when={phase() === "grid"} fallback={<section>{chip()}</section>}>
          <article>{chip()}</article>
        </Show>
      ),
      host,
    );
    await tick();
    const input = await openChip();

    keydown(input, "ArrowDown");
    await tick();
    keydown(input, "Enter");
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement?.closest("section")).not.toBeNull();

    // A consulta responde depois: a grade volta com outra instância do chip.
    setPhase("grid");
    await tick();
    await tick();

    const trigger = document.querySelector("#my-sessions-project");
    expect(trigger?.closest("article")).not.toBeNull();
    expect(document.activeElement).toBe(trigger);
    dispose();
  });

  it("não rouba o foco depois que o usuário clicou fora (foco no body) e foi para outro controle", async () => {
    const projects = [project(0), project(1)];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [value, setValue] = createSignal<string | null>(keyOf(projects[0]));
    const [phase, setPhase] = createSignal<"grid" | "loading">("grid");
    const [refocus, setRefocus] = createSignal(false);
    const chip = () => (
      <ProjectFilter
        projects={projects}
        refocus={refocus}
        value={value()}
        onChange={(key) => {
          setRefocus(true);
          setValue(key);
        }}
        onRefocusDone={() => setRefocus(false)}
      />
    );
    const dispose = render(
      () => (
        <>
          <Show when={phase() === "grid"} fallback={<section>{chip()}</section>}>
            <article>{chip()}</article>
          </Show>
          <button id="next-page" type="button">próxima</button>
        </>
      ),
      host,
    );
    await tick();
    const input = await openChip();
    keydown(input, "ArrowDown");
    await tick();
    keydown(input, "Enter");
    await new Promise((r) => setTimeout(r, 20));
    expect(document.activeElement).toBe(document.querySelector("#my-sessions-project"));

    // Clique numa célula não focável: o foco vai para o body.
    (document.activeElement as HTMLElement).blur();
    await tick();
    // Depois o usuário vai para outro controle (paginar), que remonta o chip.
    const next = document.querySelector<HTMLButtonElement>("#next-page")!;
    next.focus();
    setPhase("loading");
    await tick();
    setPhase("grid");
    await tick();
    await tick();

    expect(document.activeElement).toBe(next);
    dispose();
  });

  // F3: o rótulo do gatilho tem de acompanhar o projeto selecionado mesmo
  // quando o chip NÃO é remontado (a consulta do projeto destino já vem do
  // cache e a grade não troca de estado). O bug original: o `value` era
  // ligado uma única vez na montagem, então o rótulo ficava para trás
  // ("grade troca, rótulo fica para trás" — R2-F1).
  it("o rótulo do gatilho acompanha o projeto quando o value muda sem remontar o chip", async () => {
    const projects = [
      project(0, { workspace_name: "ws", project_name: "alpha" }),
      project(1, { workspace_name: "ws", project_name: "beta" }),
    ];
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [value, setValue] = createSignal<string | null>(keyOf(projects[0]));
    // Chip inline como na tela: lê o sinal no render do chip.
    const Chip = () => <ProjectFilter projects={projects} value={value()} onChange={() => {}} />;
    const dispose = render(() => <Chip />, host);
    await tick();
    const trigger = () => document.querySelector<HTMLElement>("#my-sessions-project")!;
    expect(trigger().textContent).toContain("alpha");
    setValue(keyOf(projects[1]));
    await tick();
    await tick();
    expect(trigger().textContent).toContain("beta");
    dispose();
  });
});
