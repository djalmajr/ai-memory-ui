// Onde a conversa fica enquanto a resposta chega. Num arquivo próprio: depois de um
// teste com relógio falso, o jsdom não dispara mais nenhum quadro.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, ask, button, open, panel, settle, setUpApp, start, tearDownApp } from "~/components/assistant-app.testkit";

beforeEach(() => setUpApp());
afterEach(() => tearDownApp());

describe("where the conversation is while an answer arrives", () => {
  // O do testkit não avisa nunca, e a rolagem só mede depois do primeiro aviso.
  const observers = new Set<{ tell: () => void }>();
  beforeEach(() => {
    observers.clear();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        callback: ResizeObserverCallback;
        targets = new Set<Element>();
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
          observers.add(this);
        }
        tell() {
          const contentRect = { height: 0, width: 0 } as DOMRectReadOnly;
          const entries = [...this.targets].map((target) => ({ contentRect, target }) as ResizeObserverEntry);
          if (entries.length > 0) this.callback(entries, this as unknown as ResizeObserver);
        }
        observe(target: Element) {
          this.targets.add(target);
        }
        unobserve(target: Element) {
          this.targets.delete(target);
        }
        disconnect() {
          this.targets.clear();
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  /** O jsdom não mede: a conversa ganha uma altura, e a rolagem é a do navegador,
   * que corta a posição quando o fim desce. */
  let size = () => ({ content: 0, top: 0, view: 0 });
  const tellAll = () => {
    for (const observer of observers) observer.tell();
  };
  /** Outra altura; a posição não passa do fim novo. */
  const fits = (content: number) => {
    const now = size();
    Object.assign(now, { content, top: Math.min(now.top, content - now.view) });
    tellAll();
  };
  function measured() {
    const log = panel()!.querySelector<HTMLElement>('[role="log"]')!;
    const now = { content: 1_100, top: 792, view: 308 };
    size = () => now;
    Object.defineProperties(log, {
      clientHeight: { configurable: true, get: () => now.view },
      clientWidth: { configurable: true, get: () => 384 },
      scrollHeight: { configurable: true, get: () => now.content },
      scrollTop: { configurable: true, get: () => now.top, set: (top: number) => (now.top = top) },
    });
    log.scrollTo = ((to: ScrollToOptions) => {
      now.top = Math.min(to.top ?? 0, now.content - now.view);
      log.dispatchEvent(new Event("scroll"));
    }) as typeof log.scrollTo;
    const scrolled = (top: number, content = now.content) => {
      Object.assign(now, { content, top });
      log.dispatchEvent(new Event("scroll"));
      // No navegador, o aviso de tamanho vem depois do quadro que trata a rolagem.
      requestAnimationFrame(tellAll);
    };
    const left = () => now.content - now.view - now.top;
    return { left, log, scrolled };
  }

  it.each([
    ["goes on at the end when the line that leaves cut the place, and the text that came hid it", 760, 0],
    ["stays where the person jumped to as that line leaves", 0, 1_596],
  ])("%s", async (_name, top, stays) => {
    await start(A);
    await open();
    const { left, log, scrolled } = measured();
    const turn = await ask("a question");
    const line = panel()!.querySelector('[data-testid="assistant-thinking"]')!;
    Object.defineProperty(line, "offsetHeight", { configurable: true, get: () => 40 });
    await settle(60);
    scrolled(792, 1_100);
    await settle(100);
    // "Pensando…" sai e corta 32 px; o texto entra antes de alguém medir.
    let cut = 0;
    const seen = new MutationObserver((changes) => {
      if (!changes.some(({ removedNodes }) => removedNodes.length > 0)) return;
      seen.disconnect();
      scrolled(top, 1_904);
      cut = left();
    });
    seen.observe(log.firstElementChild!, { childList: true });
    turn.push("delta", { text: "a long answer" });
    await vi.waitFor(() => expect(cut).toBe(1_596 - top));
    await settle(100);
    await vi.waitFor(() => expect(left()).toBe(stays), { timeout: 5_000 });
  });

  it.each([
    ["a little", 760],
    ["to the top", 0],
  ])("stays where the person went, %s, by any means, while the text grows", async (_name, top) => {
    await start(A);
    await open();
    const { left, scrolled } = measured();
    const turn = await ask("a question");
    turn.push("delta", { text: "a long answer" });
    await settle(60);
    scrolled(792, 1_100);
    // A altura acabou de mudar, como a cada pedaço do texto.
    await settle(60);
    turn.push("delta", { text: ", and more" });
    scrolled(top, 1_140);
    await settle(60);
    turn.push("delta", { text: ", and more" });
    await settle(60);
    expect(left()).toBe(832 - top);
  });

  it.each([
    ["follows the first answer after the conversation is cleared", true, 0],
    ["does not move under who went up, while everything fits for a moment", false, 200],
  ])("%s", async (_name, clear, stays) => {
    await start(A);
    await open();
    const { left, scrolled } = measured();
    let turn = await ask("a question");
    turn.push("answer", { citations: [], text: "a long answer" });
    turn.push("done");
    await settle(60);
    scrolled(792, 1_100);
    await settle(60);
    scrolled(0, 1_100);
    await settle(60);
    if (clear) button("Clear conversation")!.click();
    // Cabe tudo, e a posição não muda: nenhuma rolagem avisa.
    fits(308);
    await settle(60);
    if (clear) {
      turn = await ask("another question");
      turn.push("delta", { text: "text" });
    }
    fits(508);
    await settle(100);
    await vi.waitFor(() => expect(left()).toBe(stays));
  });
});
