import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "~/lib/api";
import { API_ROOT } from "~/lib/base-path";
import {
  SseParser,
  assistantStatus,
  assistantTurn,
  type AssistantEvent,
} from "~/lib/assistant-api";

const encoder = new TextEncoder();

/** Alimenta o parser com os chunks e devolve os eventos despachados. */
function parse(chunks: Array<Uint8Array | string>): AssistantEvent[] {
  const parser = new SseParser();
  const events: AssistantEvent[] = [];
  for (const chunk of chunks) events.push(...parser.feed(chunk));
  events.push(...parser.close());
  return events;
}

describe("parser SSE (fio do turno)", () => {
  it("evento completo em um chunk: delta tipado", () => {
    expect(parse(['event: delta\ndata: {"text":"oi"}\n\n'])).toEqual([
      { type: "delta", text: "oi" },
    ]);
  });

  it("step e answer tipados, com citações", () => {
    const events = parse([
      'event: step\ndata: {"tool":"search","summary":"12 hits"}\n\n',
      'event: answer\ndata: {"text":"fim","citations":[{"workspace":"default","project":"scratch","path":"notes/x.md","title":"X"}]}\n\n',
    ]);
    expect(events).toEqual([
      { type: "step", tool: "search", summary: "12 hits" },
      {
        type: "answer",
        text: "fim",
        citations: [
          { workspace: "default", project: "scratch", path: "notes/x.md", title: "X" },
        ],
      },
    ]);
  });

  it("error tipado", () => {
    expect(parse(['event: error\ndata: {"code":"llm","message":"falhou"}\n\n'])).toEqual([
      { type: "error", code: "llm", message: "falhou" },
    ]);
  });

  it("bloco partido no meio da linha entre chunks", () => {
    expect(parse(["event: del", 'ta\ndata: {"text":"quebrado"', "}\n", "\n"])).toEqual([
      { type: "delta", text: "quebrado" },
    ]);
  });

  it("UTF-8 multibyte partido entre chunks", () => {
    const bytes = encoder.encode('event: delta\ndata: {"text":"ação"}\n\n');
    // "ã" = 0xC3 0xA3: corta exatamente entre os dois bytes.
    const split = bytes.indexOf(0xc3) + 1;
    expect(parse([bytes.slice(0, split), bytes.slice(split)])).toEqual([
      { type: "delta", text: "ação" },
    ]);
  });

  it("terminadores \\r\\n e \\r sozinho, inclusive \\r no fim do chunk", () => {
    expect(parse(['event: delta\r\ndata: {"text":"crlf"}\r\n\r\n'])).toEqual([
      { type: "delta", text: "crlf" },
    ]);
    expect(parse(['event: delta\rdata: {"text":"cr"}\r\r'])).toEqual([
      { type: "delta", text: "cr" },
    ]);
    // O `\r` final de um chunk espera o próximo decidir se é `\r\n`.
    expect(parse(['event: delta\r', '\ndata: {"text":"tardo"}\r\n\r\n'])).toEqual([
      { type: "delta", text: "tardo" },
    ]);
  });

  it("várias linhas data: juntadas com \\n", () => {
    expect(parse(["event: ping\ndata: linha1\ndata: linha2\n\n"])).toEqual([
      { type: "unknown", event: "ping", data: "linha1\nlinha2" },
    ]);
  });

  it("done chega sem data", () => {
    expect(parse(["event: done\n\n"])).toEqual([{ type: "done" }]);
    // E dentro de um fluxo maior, sem atrapalhar os anteriores.
    expect(parse(['event: delta\ndata: {"text":"a"}\n\nevent: done\n\n'])).toEqual([
      { type: "delta", text: "a" },
      { type: "done" },
    ]);
  });

  it("comentário (`:`) é ignorado", () => {
    expect(parse([": keep-alive\n\nevent: done\n\n"])).toEqual([{ type: "done" }]);
    expect(parse([': ping\n\nevent: delta\ndata: {"text":"a"}\n\n: outro\n\n'])).toEqual([
      { type: "delta", text: "a" },
    ]);
  });

  it("proposal e eventos desconhecidos passam como unknown, sem quebrar", () => {
    expect(
      parse(['event: proposal\ndata: {"action":"write_page","target":"notes/x.md"}\n\n']),
    ).toEqual([
      { type: "unknown", event: "proposal", data: '{"action":"write_page","target":"notes/x.md"}' },
    ]);
    expect(parse(["event: futuro-de-outro-engine\n\n"])).toEqual([
      { type: "unknown", event: "futuro-de-outro-engine", data: null },
    ]);
  });

  it("payload fora do contrato vira unknown em vez de quebrar", () => {
    expect(parse(["event: delta\ndata: não-json\n\n"])).toEqual([
      { type: "unknown", event: "delta", data: "não-json" },
    ]);
    expect(parse(['event: answer\ndata: {"text":"x","citations":[{"workspace":"d"}]}\n\n'])).toEqual([
      { type: "unknown", event: "answer", data: '{"text":"x","citations":[{"workspace":"d"}]}' },
    ]);
    expect(parse(["event: step\ndata: {\"tool\":1}\n\n"])).toEqual([
      { type: "unknown", event: "step", data: '{"tool":1}' },
    ]);
  });
});

describe("cliente do assistente", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    document.cookie = "ai_memory_csrf=; path=/; max-age=0";
  });

  it("status: GET com sessão, e 404 vira ApiError", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ available: true, reason: "ok" }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await expect(assistantStatus()).resolves.toEqual({ available: true, reason: "ok" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_ROOT}/assistant/status`);
    expect(init?.credentials).toBe("include");

    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: "route not found" }), { status: 404 }),
    );
    const error = await assistantStatus().catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, message: "route not found" });
  });

  it("turno: POST com CSRF, credenciais, headers de SSE e URL só de API_ROOT", async () => {
    document.cookie = "ai_memory_csrf=token-de-teste; path=/";
    let captured: { controller: ReadableStreamDefaultController<Uint8Array> } | undefined;
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          captured = { controller };
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream" },
        status: 200,
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const events: AssistantEvent[] = [];
    const pending = assistantTurn(
      { messages: [{ role: "user", text: "oi" }], scope: null },
      { onEvent: (event) => events.push(event) },
    );
    captured!.controller.enqueue(encoder.encode('event: delta\ndata: {"text":"olá"}\n\n'));
    captured!.controller.close();
    await pending;

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${API_ROOT}/assistant/turn`);
    expect(init?.method).toBe("POST");
    expect(init?.credentials).toBe("include");
    const headers = init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers.Accept).toBe("text/event-stream");
    expect(headers["X-CSRF-Token"]).toBe("token-de-teste");
    expect(JSON.parse(init?.body as string)).toEqual({
      messages: [{ role: "user", text: "oi" }],
      scope: null,
    });
    expect(events).toEqual([{ type: "delta", text: "olá" }]);
  });

  it("recusa antes do stream (503) vira ApiError com a mensagem do engine", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ error: "assistant unavailable: the server has no LLM provider configured" }), {
          status: 503,
        }),
      ),
    );
    const error = await assistantTurn({ messages: [], scope: null }, { onEvent: () => undefined }).catch(
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 503,
      message: "assistant unavailable: the server has no LLM provider configured",
    });
  });

  it("abort interrompe a leitura: chega o que veio antes, nada depois", async () => {
    const controller = new AbortController();
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          streamController = c;
          // fetch aborta a requisição: o reader passa a rejeitar.
          init?.signal?.addEventListener("abort", () =>
            c.error(init.signal?.reason ?? new DOMException("aborted", "AbortError")),
          );
        },
      });
      return new Response(stream, { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const events: AssistantEvent[] = [];
    const pending = assistantTurn(
      { messages: [], scope: null },
      { onEvent: (event) => events.push(event), signal: controller.signal },
    );
    streamController!.enqueue(encoder.encode('event: delta\ndata: {"text":"antes"}\n\n'));
    await vi.waitFor(() => expect(events).toHaveLength(1));
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    // Após o abort o reader já rejeita: nada mais chega (o stream está em
    // estado de erro).
    expect(events).toHaveLength(1);
  });
});