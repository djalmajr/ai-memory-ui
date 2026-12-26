// Onde a conversa fica enquanto a resposta chega. Num arquivo próprio: depois de um
// teste com relógio falso, o jsdom não dispara mais nenhum quadro.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, ask, open, panel, settle, setUpApp, start, tearDownApp } from "~/components/assistant-app.testkit";

beforeEach(() => setUpApp());
afterEach(() => tearDownApp());

// Primeiro do arquivo: depois dele, o markdown já está em memória.
it("the answer is drawn as markdown from its first piece, never as plain text before", async () => {
  await start(A);
  await open();
  await vi.dynamicImportSettled();
  const plain: string[] = [];
  const seen = new MutationObserver((changes) => {
    for (const node of changes.flatMap(({ addedNodes }) => [...addedNodes])) {
      if (!(node instanceof Element)) continue;
      for (const one of [node, ...node.querySelectorAll("*")]) {
        if (one.closest('[data-role="assistant"]') && one.matches(".whitespace-pre-wrap")) plain.push(one.textContent ?? "");
      }
    }
  });
  seen.observe(panel()!, { childList: true, subtree: true });
  for (const text of ["**one**", "**two**"]) {
    const turn = await ask("a question");
    turn.push("delta", { text });
    await vi.waitFor(() => expect(panel()!.textContent).toContain(text.replaceAll("*", "")));
    turn.push("answer", { citations: [], text });
    turn.push("done");
    await settle();
  }
  expect([...panel()!.querySelectorAll('[data-role="assistant"] strong')].map((one) => one.textContent)).toEqual(["one", "two"]);
  seen.disconnect();
  expect(plain).toEqual([]);
});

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
  const tellAll = () => {
    for (const observer of observers) observer.tell();
  };
  function measured() {
    const log = panel()!.querySelector<HTMLElement>('[role="log"]')!;
    const now = { content: 1_100, top: 792, view: 308 };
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
    /** A área muda de altura: a rolagem chega antes do aviso, no mesmo quadro. */
    const resized = (to: typeof now) => {
      Object.assign(now, to);
      log.dispatchEvent(new Event("scroll"));
      requestAnimationFrame(tellAll);
    };
    /** O tamanho é avisado antes da rolagem, que só chega com mais texto na conversa. */
    const late = (to: typeof now, then: Partial<typeof now>) => {
      Object.assign(now, to);
      tellAll();
      Object.assign(now, then);
      log.dispatchEvent(new Event("scroll"));
    };
    const left = () => now.content - now.view - now.top;
    return { late, left, resized, scrolled };
  }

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
    ["who was at the end stays at the end", 792, 0],
    ["nobody moves who was not", 400, 640],
  ])("the card that arrives together with a piece of the answer: %s", async (_name, top, stays) => {
    await start(A);
    await open();
    const { left, resized, scrolled } = measured();
    const turn = await ask("a question");
    turn.push("delta", { text: "a long answer" });
    await settle(60);
    scrolled(792, 1_100);
    await settle(60);
    scrolled(top);
    await settle(60);
    // A conversa cresce na tela e corta a posição; o texto entra no mesmo quadro, e
    // a rolagem que chega parece uma subida.
    resized({ content: 1_440, top: Math.min(top, 700), view: 400 });
    await settle(60);
    expect(left()).toBe(stays);
    // E a altura volta: o cartão saiu.
    resized({ content: 1_440, top: 1_440 - 400 - left(), view: 308 });
    await settle(60);
    expect(left()).toBe(top === 792 ? 0 : 732);
  });

  it.each([
    ["who was at the end stays at the end", null, 0],
    ["who went up right after stays there", 300, 740],
  ])("the card that leaves, with the scroll told only after new text came: %s", async (_name, goes, stays) => {
    await start(A);
    await open();
    const { left, late, scrolled } = measured();
    const turn = await ask("a question");
    turn.push("delta", { text: "a long answer" });
    await settle(60);
    scrolled(792, 1_100);
    await settle(60);
    late({ content: 1_100, top: 700, view: 400 }, { content: 1_440 });
    if (goes !== null) scrolled(goes);
    await settle(100);
    expect(left()).toBe(stays);
  });
});
