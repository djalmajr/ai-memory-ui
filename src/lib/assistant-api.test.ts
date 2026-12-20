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

  it("proposal válida é tipada com o body intacto", () => {
    const body = {
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      content: "# X\n",
      create_only: true,
    };
    const payload = {
      id: "p1",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar nota",
      body,
    };
    expect(parse([`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`])).toEqual([
      { type: "proposal", ...payload },
    ]);
  });

  it("proposal com action inválida vira unknown", () => {
    const payload = {
      id: "p1",
      action: "admin_delete",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "apagar",
      body: {},
    };
    expect(parse([`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(payload) },
    ]);
  });

  it("proposal sem campos obrigatórios vira unknown", () => {
    const payload = {
      id: "p1",
      action: "patch_page",
      workspace: "default",
      project: "scratch",
      summary: "sem path nem body",
    };
    expect(parse([`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(payload) },
    ]);
  });

  it("proposal com body array vira unknown", () => {
    const payload = {
      id: "p-array",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "array",
      body: [],
    };
    const wire = ["event: proposal", `data: ${JSON.stringify(payload)}`, "", ""].join(
      String.fromCharCode(10),
    );
    expect(parse([wire])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(payload) },
    ]);
  });

  it("proposal com body null vira unknown", () => {
    const payload = {
      id: "p-null",
      action: "delete_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "null",
      body: null,
    };
    const wire = ["event: proposal", `data: ${JSON.stringify(payload)}`, "", ""].join(
      String.fromCharCode(10),
    );
    expect(parse([wire])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(payload) },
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

describe("cliente do assistente: geração do turno (E4a-2)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  /** Stream VIVO que ignora o abort: só `isCurrent` pode parar a leitura. */
  function liveStreamFetch() {
    const handle: { controller?: ReadableStreamDefaultController<Uint8Array>; reads: number } = {
      reads: 0,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            handle.controller = c;
          },
          pull() {
            handle.reads += 1;
          },
        });
        return new Response(stream, { status: 200 });
      }),
    );
    return handle;
  }

  it("geração mudou na resposta do fetch: nem lê o stream, nem lança o erro HTTP", async () => {
    let current = true;
    let resolveFetch!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveFetch = resolve;
          }),
      ),
    );
    const events: AssistantEvent[] = [];
    const pending = assistantTurn(
      { messages: [], scope: null },
      { isCurrent: () => current, onEvent: (event) => events.push(event) },
    );
    current = false; // Limpar enquanto a resposta voava
    resolveFetch(new Response(JSON.stringify({ error: "auth required" }), { status: 401 }));
    await expect(pending, "sem ApiError 401 de um turno invalidado").resolves.toBeUndefined();
    expect(events).toEqual([]);

    // Controle: o mesmo 401 com a geração intacta continua sendo ApiError.
    current = true;
    const controlled = assistantTurn(
      { messages: [], scope: null },
      { isCurrent: () => current, onEvent: () => undefined },
    );
    resolveFetch(new Response(JSON.stringify({ error: "auth required" }), { status: 401 }));
    await expect(controlled).rejects.toMatchObject({ status: 401 });
  });

  it("geração mudou durante a leitura: um bloco sem evento completo encerra o turno com o stream vivo", async () => {
    let current = true;
    const live = liveStreamFetch();
    const events: AssistantEvent[] = [];
    const pending = assistantTurn(
      { messages: [], scope: null },
      { isCurrent: () => current, onEvent: (event) => events.push(event) },
    );
    await vi.waitFor(() => expect(live.controller).toBeDefined());
    live.controller!.enqueue(encoder.encode('event: delta\ndata: {"text":"antes"}\n\n'));
    await vi.waitFor(() => expect(events).toHaveLength(1));

    current = false; // Limpar com a leitura pendurada no stream vivo
    live.controller!.enqueue(encoder.encode("event: delta\ndata: {"));
    // Sem a conferência depois da leitura o laço volta a `read()` num stream
    // que nunca fecha e a promessa não resolve.
    await expect(pending).resolves.toBeUndefined();
    expect(events).toHaveLength(1);
  });

  it("geração mudou durante a leitura que termina o stream: o bloco final sem linha em branco não é entregue", async () => {
    let current = true;
    const live = liveStreamFetch();
    const events: AssistantEvent[] = [];
    const pending = assistantTurn(
      { messages: [], scope: null },
      { isCurrent: () => current, onEvent: (event) => events.push(event) },
    );
    await vi.waitFor(() => expect(live.controller).toBeDefined());
    // Bloco inacabado (sem linha em branco) já lido com a geração válida: só
    // o `close()` do parser o despacharia.
    live.controller!.enqueue(encoder.encode('event: delta\ndata: {"text":"STALE"}'));
    await vi.waitFor(() => expect(live.reads).toBeGreaterThan(1)); // nova leitura pendurada
    current = false; // Limpar com a leitura pendente
    live.controller!.close(); // a leitura termina com `done`
    await expect(pending).resolves.toBeUndefined();
    expect(events).toEqual([]);
  });

  it("geração mudou no meio do bloco: os eventos seguintes do mesmo chunk não são entregues", async () => {
    let current = true;
    const live = liveStreamFetch();
    const events: AssistantEvent[] = [];
    const pending = assistantTurn(
      { messages: [], scope: null },
      {
        isCurrent: () => current,
        onEvent: (event) => {
          events.push(event);
          if (event.type === "done") current = false; // `done` encerra o turno no thread
        },
      },
    );
    await vi.waitFor(() => expect(live.controller).toBeDefined());
    live.controller!.enqueue(
      encoder.encode(
        'event: delta\ndata: {"text":"a"}\n\nevent: done\n\nevent: delta\ndata: {"text":"STALE"}\n\n',
      ),
    );
    await expect(pending).resolves.toBeUndefined();
    expect(events.map((event) => event.type)).toEqual(["delta", "done"]);
  });

  it("geração mudou antes da leitura (done no bloco anterior): não pendura outra leitura", async () => {
    let current = true;
    const live = liveStreamFetch();
    const pending = assistantTurn(
      { messages: [], scope: null },
      {
        isCurrent: () => current,
        onEvent: () => {
          current = false;
        },
      },
    );
    await vi.waitFor(() => expect(live.controller).toBeDefined());
    live.controller!.enqueue(encoder.encode("event: done\n\n"));
    await expect(pending).resolves.toBeUndefined();
    const readsAfterDone = live.reads;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(live.reads, "nenhuma leitura nova depois da invalidação").toBe(readsAfterDone);
  });
});

describe("operation proposals (E3b contract)", () => {
  const valid = [
    {
      id: "op-commit",
      action: "operation",
      operation: "commit",
      summary: "commit",
      target: {},
      body: { message: "update pages" },
      preview: false,
    },
    {
      id: "op-reorg",
      action: "operation",
      operation: "reorg",
      summary: "reorg",
      target: {},
      body: { dry_run: false },
      preview: true,
    },
    {
      id: "op-lint",
      action: "operation",
      operation: "lint",
      summary: "lint",
      target: { workspace: "default", project: "scratch" },
      body: { workspace: "default", project: "scratch", dry_run: false, no_llm: false },
      preview: true,
    },
    {
      id: "op-embed",
      action: "operation",
      operation: "embed",
      summary: "embed",
      target: { workspace: "default", project: "scratch" },
      body: {
        workspace: "default",
        project: "scratch",
        reembed: true,
        dry_run: false,
        all_projects: false,
      },
      preview: true,
    },
    {
      id: "op-sweep",
      action: "operation",
      operation: "forget_sweep",
      summary: "sweep",
      target: { workspace: "default", project: "scratch" },
      body: { workspace: "default", project: "scratch", dry_run: false },
      preview: true,
    },
    {
      id: "op-compact",
      action: "operation",
      operation: "compact",
      summary: "compact",
      target: {},
      body: { confirm: true, background: true },
      preview: false,
    },
    {
      id: "op-approve",
      action: "operation",
      operation: "approve_pending",
      summary: "approve",
      target: { workspace: "default", project: "scratch", path: "notes/x.md" },
      body: { workspace: "default", project: "scratch", id: "pending/1" },
      preview: false,
    },
    {
      id: "op-reject",
      action: "operation",
      operation: "reject_pending",
      summary: "reject",
      target: { workspace: "default", project: "scratch", path: "notes/x.md" },
      body: { workspace: "default", project: "scratch", id: "pending/1", reason: "no" },
      preview: false,
    },
  ];

  for (const payload of valid) {
    it(`parses ${payload.operation} without changing its body`, () => {
      const wire = `event: proposal\ndata: ${JSON.stringify(payload)}\n\n`;
      expect(parse([wire])).toEqual([{ type: "proposal", ...payload }]);
    });
  }

  it("ignores unknown operations, wrong targets, and missing bodies", () => {
    const invalid = [
      { ...valid[0], operation: "not_an_operation" },
      { ...valid[2], target: { workspace: "default" } },
      { ...valid[0], body: undefined },
      { ...valid[0], preview: true },
    ];
    for (const payload of invalid) {
      const wire = `event: proposal\ndata: ${JSON.stringify(payload)}\n\n`;
      expect(parse([wire])).toEqual([
        { type: "unknown", event: "proposal", data: JSON.stringify(payload) },
      ]);
    }
  });

  it("rejects an operation target/body scope mismatch", () => {
    const payload = { ...valid[2], target: { workspace: "other", project: "scratch" } };
    const wire = `event: proposal\ndata: ${JSON.stringify(payload)}\n\n`;
    expect(parse([wire])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(payload) },
    ]);
  });

  it("enforces the 500-character pending reject reason limit", () => {
    const accepted = {
      ...valid[7],
      body: { ...valid[7].body, reason: "x".repeat(500) },
    };
    const acceptedWire = `event: proposal\ndata: ${JSON.stringify(accepted)}\n\n`;
    expect(parse([acceptedWire])).toEqual([{ type: "proposal", ...accepted }]);
    const rejected = {
      ...accepted,
      body: { ...accepted.body, reason: "x".repeat(501) },
    };
    const rejectedWire = `event: proposal\ndata: ${JSON.stringify(rejected)}\n\n`;
    expect(parse([rejectedWire])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(rejected) },
    ]);
  });

  it("enforces the 200-character commit message limit", () => {
    const accepted = { ...valid[0], body: { message: "x".repeat(200) } };
    const acceptedWire = `event: proposal\ndata: ${JSON.stringify(accepted)}\n\n`;
    expect(parse([acceptedWire])).toEqual([{ type: "proposal", ...accepted }]);
    const rejected = { ...accepted, body: { message: "x".repeat(201) } };
    const rejectedWire = `event: proposal\ndata: ${JSON.stringify(rejected)}\n\n`;
    expect(parse([rejectedWire])).toEqual([
      { type: "unknown", event: "proposal", data: JSON.stringify(rejected) },
    ]);
  });
});
