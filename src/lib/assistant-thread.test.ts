import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  TURN_MAX_MESSAGES,
  buildTurnMessages,
  clearAssistant,
  stopAssistant,
  useAssistantThread,
} from "~/lib/assistant-thread";

const encoder = new TextEncoder();

// Estado compartilhado do fetch falso: o turno real (`assistantTurn`) corre por
// cima deste mock — caminho de produção, com o stream sob controle do teste.
const h = vi.hoisted(() => ({
  controller: undefined as ReadableStreamDefaultController<Uint8Array> | undefined,
  lastInit: undefined as RequestInit | undefined,
  mode: "stream" as "stream" | "network" | "http",
  httpStatus: 503,
  httpMessage: "assistant unavailable",
}));

vi.stubGlobal(
  "fetch",
  vi.fn(async (_url: string, init?: RequestInit) => {
    h.lastInit = init;
    if (h.mode === "network") throw new TypeError("Failed to fetch");
    if (h.mode === "http") {
      return new Response(JSON.stringify({ error: h.httpMessage }), { status: h.httpStatus });
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        h.controller = controller;
        init?.signal?.addEventListener("abort", () =>
          controller.error(init.signal?.reason ?? new DOMException("aborted", "AbortError")),
        );
      },
    });
    return new Response(stream, { status: 200 });
  }),
);

const thread = useAssistantThread();
const SCOPE = { workspace: "default", project: "scratch" };

function sse(line: string): string {
  return `${line}\n\n`;
}

function push(payload: string): void {
  h.controller?.enqueue(encoder.encode(sse(payload)));
}

async function settle(times = 12): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  }
}

beforeEach(() => {
  clearAssistant();
  flush();
  h.controller = undefined;
  h.lastInit = undefined;
  h.mode = "stream";
  h.httpStatus = 503;
  h.httpMessage = "assistant unavailable";
});

afterEach(() => {
  clearAssistant();
});

describe("assistant-thread: estado da conversa", () => {
  it("o payload do turno leva as últimas 40 mensagens de texto (teto do engine)", () => {
    const history = Array.from({ length: 45 }, (_unused, index) => ({
      role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      text: `m${index + 1}`,
      steps: [{ tool: "search", summary: "resumo" }],
      citations: [
        { workspace: "default", project: "scratch", path: "a.md", title: "A" },
      ],
      error: "erro velho",
    }));
    const payload = buildTurnMessages(history);
    expect(payload).toHaveLength(TURN_MAX_MESSAGES);
    expect(payload[0]).toEqual({ role: "assistant", text: "m6" });
    expect(payload[TURN_MAX_MESSAGES - 1]).toEqual({ role: "user", text: "m45" });
    // Só `role`/`text`: passos, citações e erros não vão no corpo do turno.
    for (const message of payload) {
      expect(Object.keys(message).sort()).toEqual(["role", "text"]);
    }
  });

  it("enviar monta mensagens + escopo da tela e cresce a última mensagem com os deltas", async () => {
    thread.send("oi", SCOPE);
    await settle();
    expect(h.lastInit?.body).toBe(
      JSON.stringify({ messages: [{ role: "user", text: "oi" }], scope: SCOPE }),
    );
    expect(thread.streaming()).toBe(true);

    push('event: delta\ndata: {"text":"Olá"}');
    await settle();
    expect(thread.messages()[1]!.text).toBe("Olá");

    push('event: delta\ndata: {"text":" mundo"}');
    await settle();
    expect(thread.messages()[1]!.text).toBe("Olá mundo");
    expect(thread.messages()[0]).toMatchObject({ role: "user", text: "oi" });
  });

  it("answer substitui o texto pelo completo e grava as citações; done encerra", async () => {
    thread.send("oi", null);
    await settle();
    push('event: delta\ndata: {"text":"parcial"}');
    await settle();
    push(
      'event: answer\ndata: {"text":"completa","citations":[{"workspace":"default","project":"scratch","path":"notes/x.md","title":"X"}]}',
    );
    await settle();
    expect(thread.messages()[1]!.text).toBe("completa");
    expect(thread.messages()[1]!.citations).toEqual([
      { workspace: "default", project: "scratch", path: "notes/x.md", title: "X" },
    ]);
    expect(thread.streaming()).toBe(true); // done ainda não chegou

    push("event: done");
    // O stream fica ABERTO de propósito: `done` sozinho já libera o composer
    // (proteção para um stream que não fecha — o mutant "done não libera"
    // morre aqui, e não no `finally` do fim do turno).
    await settle();
    expect(thread.streaming()).toBe(false);
    h.controller?.close();
    await settle();
  });

  it("step acumula as etapas da mensagem do assistente", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: step\ndata: {"tool":"search_pages","summary":"Buscou 3 páginas"}');
    push('event: step\ndata: {"tool":"read_page","summary":"Leu notes/x.md"}');
    await settle();
    expect(thread.messages()[1]!.steps).toEqual([
      { tool: "search_pages", summary: "Buscou 3 páginas" },
      { tool: "read_page", summary: "Leu notes/x.md" },
    ]);
  });

  it("error marca a mensagem com o erro do engine", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: error\ndata: {"code":"tool_error","message":"a ferramenta falhou"}');
    await settle();
    expect(thread.messages()[1]!.error).toBe("a ferramenta falhou");
    push("event: done");
    h.controller?.close();
    await settle();
    expect(thread.streaming()).toBe(false);
  });

  it("proposal e eventos desconhecidos são ignorados sem erro", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: proposal\ndata: {"action":"write_page"}');
    push("event: invention-do-futuro\ndata: {");
    await settle();
    expect(thread.messages()[1]!.role).toBe("assistant");
    expect(thread.messages()[1]!.text).toBe("");
    expect(thread.messages()[1]!.error).toBeUndefined();
    expect(thread.streaming()).toBe(true); // o stream segue vivo
  });

  it("falha de rede marca a mensagem e libera o composer", async () => {
    h.mode = "network";
    thread.send("oi", SCOPE);
    await settle();
    expect(thread.messages()[1]!.error).toContain("Failed to fetch");
    expect(thread.streaming()).toBe(false);
  });

  it("recusa 503 antes do stream marca a mensagem com a mensagem do engine", async () => {
    h.mode = "http";
    h.httpStatus = 503;
    h.httpMessage = "assistant unavailable: the server has no LLM provider configured";
    thread.send("oi", SCOPE);
    await settle();
    expect(thread.messages()[1]!.error).toBe(h.httpMessage);
    expect(thread.streaming()).toBe(false);
  });

  it("Parar aborta a leitura e mantém a resposta parcial", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: delta\ndata: {"text":"parcial"}');
    await settle();
    stopAssistant();
    await settle();
    expect(h.lastInit?.signal?.aborted).toBe(true);
    expect(thread.streaming()).toBe(false);
    expect(thread.messages()[1]!.text).toBe("parcial");
    expect(thread.messages()[1]!.error).toBeFalsy();
  });

  it("Limpar aborta o turno em curso e zera a conversa", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: delta\ndata: {"text":"parcial"}');
    await settle();
    thread.clear();
    await settle();
    expect(h.lastInit?.signal?.aborted).toBe(true);
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);
  });

  it("Limpar sem conversa em curso só zera", () => {
    thread.send("oi", SCOPE);
    flush();
    // O turno começa em background; limpamos já, sem depender do stream.
    thread.clear();
    flush();
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);
  });

  it("a conversa vive no módulo: um segundo acesso vê a mesma conversa", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: delta\ndata: {"text":"continua"}');
    await settle();
    // "Navegação": novo consumidor do estado (outro componente montado).
    const again = useAssistantThread();
    expect(again.messages()[1]!.text).toBe("continua");
    again.stop();
  });
});