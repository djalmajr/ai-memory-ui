import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  applyServerIdentity,
  authMe,
  refreshTier,
  setAuthMe,
  signOut,
  tier,
  type AuthMe,
} from "~/lib/auth";
import {
  TURN_MAX_MESSAGES,
  buildTurnMessages,
  clearAssistant,
  type ProposalStatus,
  stopAssistant,
  TURN_MAX_TEXT_CHARS,
  useAssistantThread,
} from "~/lib/assistant-thread";

const encoder = new TextEncoder();

type FakeAuthMe = AuthMe;

// Estado compartilhado do fetch falso: o turno real (`assistantTurn`) corre por
// cima deste mock — caminho de produção, com o stream sob controle do teste.
// `/auth/me` e `/auth/logout` respondem a identidade falsa dos testes de F1.
const h = vi.hoisted(() => ({
  controller: undefined as ReadableStreamDefaultController<Uint8Array> | undefined,
  controllers: [] as ReadableStreamDefaultController<Uint8Array>[],
  lastInit: undefined as RequestInit | undefined,
  signals: [] as AbortSignal[],
  turnCount: 0,
  bodies: [] as string[],
  authCalls: 0,
  authMe: null as FakeAuthMe | null,
  abortKillsStream: true,
  mode: "stream" as "stream" | "network" | "http",
  httpStatus: 503,
  httpCode: undefined as string | undefined,
  httpMessage: "assistant unavailable",
  // E4a-2: portões para segurar `/auth/me` e a resposta do turno no meio do
  // voo (promessas que o teste resolve/rejeita quando quer).
  authGates: [] as Promise<void>[],
  turnGates: [] as Promise<Response | void>[],
}));

vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string, init?: RequestInit) => {
    const target = String(url);
    if (target.endsWith("/auth/me")) {
      h.authCalls += 1;
      const gate = h.authGates.shift();
      if (gate) await gate;
      return new Response(JSON.stringify(h.authMe), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    }
    if (target.endsWith("/auth/logout")) {
      return new Response("{}", { status: 200 });
    }
    h.lastInit = init;
    h.turnCount += 1;
    h.bodies.push(String(init?.body));
    const turnGate = h.turnGates.shift();
    if (turnGate) {
      const held = await turnGate;
      if (held) return held;
    }
    if (h.mode === "network") throw new TypeError("Failed to fetch");
    if (h.mode === "http") {
      return new Response(JSON.stringify({ code: h.httpCode, error: h.httpMessage }), { status: h.httpStatus });
    }
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        h.controllers.push(controller);
        h.controller = controller;
        if (init?.signal) h.signals.push(init.signal);
        // `abortKillsStream: false` mantém o stream VIVO após o abort — os
        // testes do `turnSeq` precisam de eventos atrasados reais (F4).
        if (init?.signal && h.abortKillsStream) {
          init.signal.addEventListener("abort", () =>
            controller.error(init.signal?.reason ?? new DOMException("aborted", "AbortError")),
          );
        }
      },
    });
    return new Response(stream, { status: 200 });
  }),
);

const thread = useAssistantThread();
const SCOPE = { workspace: "default", project: "scratch" };

// Identidade padrão da sessão (a checagem pré-envio de F1 exige `/auth/me`).
const USER_A: FakeAuthMe = {
  username: "ana",
  name: "Ana",
  role: "user",
  must_change_password: false,
  via: "session",
  capabilities: { normal_read: true, normal_write: false, admin: false, user_management: false },
};

function sse(line: string): string {
  return `${line}\n\n`;
}

function push(payload: string): void {
  h.controller?.enqueue(encoder.encode(sse(payload)));
}

function pushAt(index: number, payload: string): void {
  h.controllers[index]?.enqueue(encoder.encode(sse(payload)));
}

async function settle(times = 12): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
  }
}

beforeEach(() => {
  clearAssistant();
  // Modo de produção: o app já mostra o usuário que o `/auth/me` devolve (a
  // checagem pré-envio compara com `authMe`); os testes que precisam de
  // `authMe` nulo declaram isso (`signedOut()`).
  applyServerIdentity(USER_A);
  flush();
  h.controller = undefined;
  h.controllers = [];
  h.lastInit = undefined;
  h.signals = [];
  h.turnCount = 0;
  h.bodies = [];
  h.authCalls = 0;
  h.authGates = [];
  h.turnGates = [];
  h.authMe = USER_A;
  h.abortKillsStream = true;
  h.mode = "stream";
  h.httpStatus = 503;
  h.httpCode = undefined;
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

  it("conta ao modelo, na mensagem seguinte da pessoa, o desfecho de cada proposta", () => {
    const page = (id: string, status: ProposalStatus) => ({
      id,
      action: "write_page" as const,
      workspace: "default",
      project: "scratch",
      path: `notes/${id}.md`,
      summary: "resumo",
      body: {},
      status,
    });
    const operation = {
      id: "op",
      action: "operation" as const,
      operation: "lint" as const,
      target: { workspace: "default", project: "scratch" },
      body: { workspace: "default", project: "scratch", dry_run: false as const, no_llm: false },
      preview: true as const,
      summary: "resumo",
      status: "done" as const,
    };
    const payload = buildTurnMessages([
      { role: "user", text: "crie" },
      {
        role: "assistant",
        text: "Proposta enviada.",
        proposals: [
          page("a", "done"),
          page("b", "dismissed"),
          page("c", "failed"),
          page("d", "pending"),
          page("e", "running"),
          operation,
        ],
      },
      { role: "user", text: "e agora?" },
      { role: "assistant", text: "Certo." },
      { role: "user", text: "obrigado" },
    ]);
    expect(payload.map((message) => message.text)).toEqual([
      "crie",
      "Proposta enviada.",
      [
        "[State of your earlier proposals in the panel]",
        '- write_page "default/scratch/notes/a.md": confirmed by the user and applied',
        '- write_page "default/scratch/notes/b.md": discarded by the user, nothing changed',
        '- write_page "default/scratch/notes/c.md": confirmed by the user, but it failed',
        '- write_page "default/scratch/notes/d.md": still waiting for the user\'s confirmation',
        '- write_page "default/scratch/notes/e.md": confirmed by the user and still running',
        '- lint "default/scratch": confirmed by the user and applied',
        "",
        "e agora?",
      ].join("\n"),
      "Certo.",
      "obrigado",
    ]);
  });

  it("mantém o desfecho no corte de 40 e em uma linha só, mesmo com caminho estranho", () => {
    const proposals = [
      {
        id: "a",
        action: "write_page" as const,
        workspace: "default",
        project: "scratch",
        path: 'a"\n- delete_page "b',
        summary: "",
        body: {},
        status: "done" as const,
      },
    ];
    const payload = buildTurnMessages([
      { role: "assistant", text: "fora do corte", proposals },
      ...Array.from({ length: TURN_MAX_MESSAGES }, (_unused, index) => ({
        role: (index % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
        text: `m${index}`,
      })),
    ]);
    expect(payload).toHaveLength(TURN_MAX_MESSAGES);
    expect(payload[0]!.text.split("\n")).toEqual([
      "[State of your earlier proposals in the panel]",
      '- write_page "default/scratch/a\\"\\n- delete_page \\"b": confirmed by the user and applied',
      "",
      "m0",
    ]);
  });

  it("nenhuma mensagem passa do teto do engine, e o texto da pessoa nunca é cortado", () => {
    const proposals = [
      {
        id: "a",
        action: "write_page" as const,
        workspace: "default",
        project: "scratch",
        path: "x".repeat(200),
        summary: "",
        body: {},
        status: "done" as const,
      },
    ];
    const size = (text: string) => Array.from(text).length;
    const build = (question: string) =>
      buildTurnMessages([
        { role: "assistant", text: "😀".repeat(TURN_MAX_TEXT_CHARS + 5), proposals },
        { role: "user", text: question },
      ]);
    const [answer, near] = build("p".repeat(TURN_MAX_TEXT_CHARS - 50));
    expect(answer!.text).toBe("😀".repeat(TURN_MAX_TEXT_CHARS));
    expect(size(near!.text)).toBe(TURN_MAX_TEXT_CHARS);
    expect(near!.text.endsWith("p".repeat(TURN_MAX_TEXT_CHARS - 50))).toBe(true);
    const full = "p".repeat(TURN_MAX_TEXT_CHARS);
    expect(build(full)[1]!.text).toBe(full);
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
    try {
      h.controller?.close(); // `done` já abortou o leitor; close em stream em erro é no-op esperado.
    } catch {
      // stream em estado de erro — o turno já morreu no `done`.
    }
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
    try {
      h.controller?.close(); // `done` já abortou o leitor; close em stream em erro é no-op esperado.
    } catch {
      // stream em estado de erro — o turno já morreu no `done`.
    }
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

  it("proposal válida entra na mensagem do assistente como pending", async () => {
    thread.send("oi", SCOPE);
    await settle();
    const payload = {
      id: "proposal-1",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar a nota",
      body: { content: "# X", create_only: true },
    };
    push(`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`);
    await settle();
    expect(thread.messages()[1]?.proposals).toEqual([
      { ...payload, status: "pending" },
    ]);
    thread.clear();
    await settle();
    expect(thread.messages()).toEqual([]);
  });

  it("proposal de geração velha não entra na conversa", async () => {
    h.abortKillsStream = false;
    thread.send("velho", SCOPE);
    await settle();
    pushAt(0, "event: done");
    await settle();
    const payload = {
      id: "proposal-old",
      action: "delete_page",
      workspace: "default",
      project: "scratch",
      path: "notes/old.md",
      summary: "apagar",
      body: { expected_page_id: "old" },
    };
    pushAt(0, `event: proposal\ndata: ${JSON.stringify(payload)}\n\n`);
    await settle();
    expect(thread.messages().at(-1)?.proposals ?? []).toEqual([]);
  });

  it("transição não-failed remove o erro antigo da proposta", async () => {
    thread.send("oi", SCOPE);
    await settle();
    const payload = {
      id: "proposal-error",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# X", create_only: true },
    };
    push(`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`);
    await settle();
    thread.setProposalStatus(payload.id, "failed", { status: 500, code: "internal_error" });
    await settle();
    expect(thread.messages()[1]?.proposals?.[0]?.error?.status).toBe(500);
    thread.setProposalStatus(payload.id, "pending");
    await settle();
    expect(thread.messages()[1]?.proposals?.[0]?.error).toBeUndefined();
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

  it("a recusa com código guarda o código, para a tela traduzir", async () => {
    h.mode = "http";
    h.httpStatus = 400;
    h.httpCode = "image_too_large";
    h.httpMessage = "an image is too large";
    thread.send("oi", SCOPE);
    await settle();
    expect(thread.messages()[1]).toMatchObject({ errorCode: "image_too_large" });
    const code = () => thread.messages()[1]!.errorCode;

    // Refazer recusado de novo continua com o código; a falha de rede não tem um.
    expect(thread.redo()).toBe(true);
    await settle();
    expect(code()).toBe("image_too_large");
    h.mode = "network";
    expect(thread.redo()).toBe(true);
    await settle();
    expect(thread.messages()[1]!.error).toBeTruthy();
    expect(code()).toBeUndefined();
  });

  it("a queda da rede depois de um erro com código não fica com o código dele", async () => {
    thread.send("oi", SCOPE);
    await settle();
    push('event: error\ndata: {"code":"provider_error","message":"x"}');
    await settle();
    expect(thread.messages()[1]).toMatchObject({ errorCode: "provider_error" });
    h.controllers.at(-1)!.error(new TypeError("network lost"));
    await settle();
    expect(thread.messages()[1]!.errorCode).toBeUndefined();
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
    expect(thread.messages()[1]!.at, "a hora em que parou").toEqual(expect.any(Number));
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
describe("assistente: identidade e turnos sobrepostos (F1/F6)", () => {
  it("F1: logout → login de outro usuário: o próximo POST não contém o texto anterior", async () => {
    h.authMe = USER_A;
    await refreshTier(); // caminho real: GET /auth/me → setAuthMe
    flush();
    thread.send("private conversation", null);
    await settle();

    await signOut(); // caminho real: POST /auth/logout → setAuthMe(null)
    await settle();
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);
    // O stream do turno velho foi abortado pela troca de identidade.
    expect(() => pushAt(0, "event: delta\ndata: {\"text\":\"x\"}")).toThrow();

    h.authMe = { ...USER_A, username: "bob", name: "Bob" };
    await refreshTier(); // "/auth/me devolvendo outro usuário"
    await settle();
    thread.send("next user question", null);
    await settle();

    expect(String(h.lastInit?.body)).not.toContain("private conversation");
    expect(JSON.parse(h.lastInit?.body as string).messages).toEqual([
      { role: "user", text: "next user question" },
    ]);
  });

  it("F6: dois envios síncronos no mesmo tick produzem um POST só", async () => {
    thread.send("first", null);
    thread.send("second", null); // mesmo tick: a trava síncrona barra
    await settle();
    expect(h.turnCount).toBe(1);
    expect(thread.messages()).toHaveLength(2); // user + assistant, sem duplicar
  });

  it("F6: done aborta o leitor; o stream atrasado não contamina o turno seguinte", async () => {
    thread.send("first", null);
    await settle();
    pushAt(0, 'event: delta\ndata: {"text":"first-"}');
    await settle();
    pushAt(0, "event: done");
    await settle();
    expect(thread.streaming()).toBe(false);

    thread.send("second", null);
    await settle();
    pushAt(1, 'event: delta\ndata: {"text":"second"}');
    await settle();

    // O leitor velho foi abortado pelo `done` (enqueue estoura); mesmo que um
    // evento atrasado chegasse, o id do turno o descartaria.
    try {
      pushAt(0, 'event: delta\ndata: {"text":"STALE"}');
    } catch {
      // stream em estado de erro — esperado após o abort do `done`.
    }
    await settle();
    expect(thread.messages().at(-1)?.text).toBe("second");
  });
});

// Probes da revisão 2 (assistant-ui-rev2-20261220T025506.probe.thread.test.ts)
// convertidos em testes permanentes: identidade conferida no servidor a cada
// envio (F1), limpeza síncrona (F5) e `turnSeq` independente do abort (F4).
describe("assistente: identidade conferida a cada envio (correção 2)", () => {
  const BOB = { ...USER_A, username: "bob", name: "Bob" };

  it("login em outra aba: /auth/me de outro usuário — o POST não sai nem leva o texto anterior", async () => {
    thread.send("private conversation", null);
    await settle();
    pushAt(0, "event: done");
    await settle();
    expect(h.turnCount).toBe(1);

    // O cookie do servidor agora é do outro usuário; esta aba não recebe
    // nenhuma notificação (sem storage listener / BroadcastChannel).
    h.authMe = BOB;
    window.dispatchEvent(new Event("focus"));
    thread.send("next user question", null);
    await settle();

    expect(h.turnCount, "envio bloqueado: nenhum POST novo").toBe(1);
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);
    expect(thread.notice()).toBe("session_changed");
  });

  it("identidade difere sem gancho (dona != /auth/me): limpa, avisa e não envia", async () => {
    await refreshTier();
    flush();
    thread.send("private conversation", null);
    await settle();
    pushAt(0, "event: done");
    await settle();
    h.authMe = BOB; // sem refreshTier: o gancho local não dispara
    thread.send("outro", null);
    await settle();
    expect(h.turnCount).toBe(1);
    expect(thread.messages()).toEqual([]);
    expect(thread.notice()).toBe("session_changed");
  });

  it("401 no turno: limpa a conversa e atualiza a autenticação; o envio seguinte do outro usuário sai limpo", async () => {
    h.mode = "http";
    h.httpStatus = 401;
    h.httpMessage = "auth required";
    thread.send("private conversation", null);
    await settle();

    expect(thread.messages(), "401 limpa a conversa").toEqual([]);
    flush();
    expect(authMe(), "401 atualiza auth pelo caminho do app (setAuthMe(null))").toBeNull();

    expect(tier(), "o 401 também leva o tier ao do servidor").toBe("unauthenticated");

    h.authMe = BOB;
    thread.send("next user question", null);
    await settle();
    // O app não mostrava ninguém e o servidor devolveu Bob: troca de
    // identidade — aplica Bob, avisa e NÃO envia; Bob reenvia já visto.
    expect(h.turnCount).toBe(1);
    expect(authMe()?.username).toBe("bob");
    expect(thread.notice()).toBe("session_changed");
    thread.send("next user question", null);
    await settle();
    expect(h.turnCount).toBe(2);
    expect(String(h.lastInit?.body)).not.toContain("private conversation");
    expect(JSON.parse(h.lastInit?.body as string).messages).toEqual([
      { role: "user", text: "next user question" },
    ]);
  });

  it("must_change_password: o gancho limpa e o envio não sai (com aviso)", async () => {
    thread.send("private conversation", null);
    await settle();
    pushAt(0, "event: done");
    await settle();

    h.authMe = { ...USER_A, must_change_password: true };
    await refreshTier(); // caminho real: /auth/me → setAuthMe → gancho
    flush();
    expect(thread.messages(), "gancho: must_change_password é troca de identidade").toEqual([]);

    thread.send("next user question", null);
    await settle();
    expect(h.turnCount, "envio bloqueado com troca de senha obrigatória").toBe(1);
    expect(thread.notice()).toBe("session_changed");
  });

  it("sem sessão (/auth/me null): limpa e o envio não sai", async () => {
    await refreshTier(); // o app mostra a identidade (a troca para null limpa pelo gancho)
    flush();
    thread.send("private conversation", null);
    await settle();
    h.authMe = null;
    await refreshTier();
    flush();
    thread.send("next user question", null);
    await settle();
    expect(h.turnCount, "sem sessão não sai POST").toBe(1);
    expect(thread.messages()).toEqual([]);
  });

  it("F5: setAuthMe(null) e envio no MESMO tick não levam o histórico (espelho plano)", async () => {
    await refreshTier(); // identidade real no sinal (o gancho compara chaves)
    flush();
    thread.send("private conversation", null);
    await settle();

    setAuthMe(null); // gancho limpa; setMessages é staged no Solid 2
    thread.send("next user question", null); // mesmo tick, sem flush
    await settle();
    // App sem identidade e servidor com usuário: troca, nada sai.
    expect(h.turnCount).toBe(1);
    expect(thread.messages()).toEqual([]);

    thread.send("next user question", null);
    await settle();
    expect(h.turnCount).toBe(2);
    expect(String(h.lastInit?.body)).not.toContain("private conversation");
    expect(JSON.parse(h.lastInit?.body as string).messages).toEqual([
      { role: "user", text: "next user question" },
    ]);
  });

  it("F5: signOut e envio no MESMO tick (sem flush entre) não levam o histórico", async () => {
    await refreshTier(); // identidade real no sinal (o gancho compara chaves)
    flush();
    thread.send("private conversation", null);
    await settle();

    await signOut();
    thread.send("next user question", null); // sem flush intermediário
    await settle();
    expect(h.turnCount, "app sem identidade: troca, nada sai").toBe(1);
    expect(thread.messages()).toEqual([]);

    thread.send("next user question", null);
    await settle();
    expect(h.turnCount).toBe(2);
    expect(String(h.lastInit?.body)).not.toContain("private conversation");
  });

  it("F5: clear and send in the same tick does not reuse staged history", async () => {
    thread.send("private conversation", null);
    await settle();

    thread.clear();
    thread.send("next user question", null);
    await settle();

    expect(h.turnCount).toBe(2);
    expect(JSON.parse(h.lastInit?.body as string).messages).toEqual([
      { role: "user", text: "next user question" },
    ]);
  });

  it("F4: evento atrasado de turno velho é descartado pelo id, mesmo com o abort inerte no mock", async () => {
    h.abortKillsStream = false; // o stream do turno velho continua VIVO
    thread.send("first", null);
    await settle();
    pushAt(0, 'event: delta\ndata: {"text":"first-"}');
    await settle();
    pushAt(0, "event: done");
    await settle();
    expect(thread.streaming()).toBe(false);

    // Sem abort no mock, o stream velho ainda entrega eventos: o `turnSeq`
    // sozinho precisa descartá-los (mutante sem a guarda contamina aqui).
    pushAt(0, 'event: delta\ndata: {"text":"STALE"}');
    await settle();
    expect(thread.messages().at(-1)?.text).toBe("first-");
  });
});

/** Portão: `open()` libera a promessa que o fetch falso está segurando. */
function gate<T = void>() {
  let open!: (value: T) => void;
  let fail!: (reason: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}

describe("E4a-2 F1: geração — Limpar, troca de identidade e 401 invalidam envios pendentes", () => {
  const BOB = { ...USER_A, username: "bob", name: "Bob" };

  it("Limpar com o /auth/me pendente: nenhum POST sai", async () => {
    const auth = gate();
    h.authGates.push(auth.promise);
    expect(thread.send("private from A", null)).toBe(true);
    thread.clear();
    auth.open();
    await settle();

    expect(h.turnCount, "nenhum POST depois de Limpar").toBe(0);
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);
    expect(thread.notice(), "continuação velha não escreve aviso").toBeNull();
  });

  it("Limpar com o /auth/me pendente e histórico existente: nenhum segundo POST", async () => {
    thread.send("first", null);
    await settle();
    pushAt(0, "event: done");
    await settle();
    expect(h.turnCount).toBe(1);
    expect(thread.messages()).toHaveLength(2);

    const auth = gate();
    h.authGates.push(auth.promise);
    thread.send("second", null);
    thread.clear();
    auth.open();
    await settle();

    expect(h.turnCount, "o segundo envio morreu com Limpar").toBe(1);
    expect(thread.messages(), "o histórico não renasce").toEqual([]);
  });

  it("logout e login como B com o /auth/me pendente: nenhum POST leva o texto de A", async () => {
    await refreshTier();
    flush();
    const auth = gate();
    h.authGates.push(auth.promise);
    thread.send("private from A", null);
    await signOut();
    h.authMe = BOB;
    await refreshTier(); // login de B: gancho de identidade
    flush();
    auth.open();
    await settle();

    expect(h.turnCount).toBe(0);
    expect(h.bodies.join("")).not.toContain("private from A");
    expect(thread.messages()).toEqual([]);

    // Controle: o próximo envio, já como B, sai limpo.
    thread.send("question from B", null);
    await settle();
    expect(h.turnCount).toBe(1);
    expect(JSON.parse(h.bodies[0]).messages).toEqual([{ role: "user", text: "question from B" }]);
  });

  it("a continuação velha não solta a trava de um envio novo", async () => {
    const stale = gate();
    h.authGates.push(stale.promise);
    thread.send("old", null);
    thread.clear();
    expect(thread.send("new", null), "Limpar soltou a trava").toBe(true);
    await settle();
    expect(h.turnCount).toBe(1);

    stale.open(); // a checagem velha volta com a trava já nas mãos do envio novo
    await settle();
    expect(h.turnCount, "a velha não envia").toBe(1);
    expect(thread.streaming(), "a velha não desliga o stream do novo").toBe(true);
    expect(thread.send("third", null), "a trava continua tomada pelo novo").toBe(false);
  });

  it("falha do /auth/me depois de Limpar: sem aviso check_failed", async () => {
    const auth = gate();
    h.authGates.push(auth.promise.then(() => Promise.reject(new Error("network down"))));
    thread.send("x", null);
    thread.clear();
    auth.open();
    await settle();
    expect(thread.notice()).toBeNull();
    expect(h.turnCount).toBe(0);
  });

  it("Limpar com a resposta do turno em voo: a resposta velha não escreve nada", async () => {
    const response = gate<Response>();
    h.turnGates.push(response.promise);
    thread.send("first", null);
    await settle();
    expect(h.turnCount, "POST já saiu").toBe(1);
    thread.clear();
    response.open(
      new Response(
        new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode(sse('event: delta\ndata: {"text":"STALE"}')));
          },
        }),
        { status: 200 },
      ),
    );
    await settle();
    expect(thread.messages()).toEqual([]);
  });

  it("401 de um turno já invalidado não derruba a autenticação nem a conversa nova", async () => {
    h.authMe = USER_A;
    await refreshTier();
    flush();
    const response = gate<Response>();
    h.turnGates.push(response.promise);
    thread.send("old", null);
    await settle();
    thread.clear();
    thread.send("new", null);
    await settle();
    expect(h.turnCount).toBe(2);

    response.open(new Response(JSON.stringify({ error: "auth required" }), { status: 401 }));
    await settle();
    flush();
    expect(authMe()?.username, "401 velho não chama setAuthMe(null)").toBe("ana");
    expect(thread.messages().at(0)?.text, "conversa nova intacta").toBe("new");
  });

  it("falha de rede de um turno invalidado não escreve erro na conversa nova", async () => {
    const response = gate<Response>();
    h.turnGates.push(response.promise);
    thread.send("old", null);
    await settle();
    thread.clear();
    thread.send("new", null);
    await settle();

    response.fail(new TypeError("Failed to fetch"));
    await settle();
    expect(thread.messages().at(-1)?.error ?? null, "erro velho não vaza").toBeNull();
    expect(thread.streaming(), "stream novo segue vivo").toBe(true);
  });

  it("leitura do stream depois de Limpar: o evento velho de um stream vivo não escreve", async () => {
    h.abortKillsStream = false;
    thread.send("first", null);
    await settle();
    pushAt(0, 'event: delta\ndata: {"text":"antes"}');
    await settle();
    thread.clear();
    pushAt(0, 'event: delta\ndata: {"text":"STALE"}');
    await settle();
    expect(thread.messages()).toEqual([]);
  });
});

describe("E4a-2 F2: a checagem pré-envio sincroniza o estado de autenticação", () => {
  const BOB = { ...USER_A, username: "bob", name: "Bob" };

  async function signedInAsAna(): Promise<void> {
    h.authMe = USER_A;
    await refreshTier();
    flush();
    expect(authMe()?.username).toBe("ana");
  }

  it("401 na checagem: setAuthMe(null) — o app reflete o servidor, sem POST", async () => {
    await signedInAsAna();
    h.authMe = null;
    thread.send("next", null);
    await settle();
    expect(authMe()).toBeNull();
    expect(h.turnCount).toBe(0);
    expect(thread.streaming()).toBe(false);
  });

  it("must_change_password: setAuthMe(me) — o app reflete a troca de senha obrigatória", async () => {
    await signedInAsAna();
    h.authMe = { ...USER_A, must_change_password: true };
    thread.send("next", null);
    await settle();
    expect(authMe()?.must_change_password).toBe(true);
    expect(h.turnCount).toBe(0);
    expect(thread.notice()).toBe("session_changed");
  });

  it("outro usuário na checagem: setAuthMe(me) — o app passa a Bob, o aviso aparece e nada sai", async () => {
    await signedInAsAna();
    thread.send("private conversation", null);
    await settle();
    pushAt(0, "event: done");
    await settle();

    h.authMe = BOB;
    thread.send("next", null);
    await settle();
    expect(authMe()?.username).toBe("bob");
    expect(h.turnCount).toBe(1);
    expect(thread.messages()).toEqual([]);
    expect(thread.notice(), "o aviso sobrevive à segunda limpeza").toBe("session_changed");
    expect(thread.streaming()).toBe(false);
  });
});

describe("E4a-2 F3: trava e rascunho", () => {
  it("send devolve false quando a trava está ocupada e true quando aceita", async () => {
    const auth = gate();
    h.authGates.push(auth.promise);
    expect(thread.send("one", null)).toBe(true);
    flush();
    expect(thread.streaming(), "streaming cobre a checagem").toBe(true);
    expect(thread.send("two", null)).toBe(false);
    auth.open();
    await settle();
    expect(h.turnCount).toBe(1);
  });
});

describe("E4a-2 complemento Q1/Q2: tier e identidade diferente da mostrada", () => {
  const BOB = { ...USER_A, username: "bob", name: "Bob" };

  async function signedInAsAna(): Promise<void> {
    h.authMe = USER_A;
    await refreshTier();
    flush();
    expect(authMe()?.username).toBe("ana");
    expect(tier()).toBe("user");
  }

  it("Q1: 401 na checagem pré-envio leva o tier a unauthenticated (redireciona ao login)", async () => {
    await signedInAsAna();
    h.authMe = null;
    thread.send("next", null);
    await settle();
    expect(authMe()).toBeNull();
    expect(tier(), "o tier reflete o servidor, como numa sessão expirada").toBe("unauthenticated");
    expect(h.turnCount).toBe(0);
  });

  it("Q1: must_change_password na checagem pré-envio leva o tier a must-change-password", async () => {
    await signedInAsAna();
    h.authMe = { ...USER_A, must_change_password: true };
    thread.send("next", null);
    await settle();
    expect(tier(), "o app vai à troca de senha").toBe("must-change-password");
    expect(authMe()?.must_change_password).toBe(true);
    expect(h.turnCount).toBe(0);
  });

  it("Q2: conversa vazia e /auth/me de outra identidade que a mostrada: troca, aviso, nada sai", async () => {
    await signedInAsAna();
    expect(thread.messages()).toEqual([]);
    h.authMe = BOB; // o cookie mudou em outra aba; esta aba ainda mostra Ana
    thread.send("primeira de Bob", null);
    await settle();
    expect(h.turnCount, "o envio não sai").toBe(0);
    expect(authMe()?.username, "o app passa a mostrar Bob").toBe("bob");
    expect(thread.notice()).toBe("session_changed");
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);

    // Reenvio já vendo a identidade certa: sai e limpa o aviso.
    thread.send("primeira de Bob", null);
    await settle();
    expect(h.turnCount).toBe(1);
    expect(JSON.parse(h.bodies[0]).messages).toEqual([{ role: "user", text: "primeira de Bob" }]);
    expect(thread.notice()).toBeNull();
  });

  it("Q2: identidade igual à mostrada não é troca (controle)", async () => {
    await signedInAsAna();
    thread.send("oi", null);
    await settle();
    expect(h.turnCount).toBe(1);
    expect(thread.notice()).toBeNull();
  });
});

describe("E4a-2 correção 1: uma função aplica a identidade do servidor, sem segundo /auth/me", () => {
  const ROOT: AuthMe = {
    ...USER_A,
    username: "root",
    name: "Root",
    role: "root",
    capabilities: { normal_read: true, normal_write: true, admin: true, user_management: true },
  };
  const BOB = { ...USER_A, username: "bob", name: "Bob" };
  /** Segura QUALQUER requisição `/auth/me` além da primeira (nunca resolve). */
  const holdAnySecondRequest = () => h.authGates.push(Promise.resolve(), new Promise<void>(() => {}));

  function signedOut(): void {
    applyServerIdentity(null);
    flush();
    expect(authMe()).toBeNull();
  }

  it("F1: root → bob (papel diferente): o tier vira o de bob na hora e o envio não sai", async () => {
    h.authMe = ROOT;
    applyServerIdentity(ROOT);
    flush();
    expect(tier()).toBe("root");

    h.authMe = BOB;
    holdAnySecondRequest();
    thread.send("next", null);
    await settle();
    expect(h.authCalls, "uma checagem por envio, nenhuma segunda").toBe(1);
    expect(h.turnCount).toBe(0);
    expect(authMe()?.username).toBe("bob");
    expect(tier(), "tier de bob, sem esperar outra resposta").toBe("user");
    expect(thread.notice()).toBe("session_changed");
  });

  it("F2: sessão expirada seguida de novo envio: um /auth/me por envio e o turno novo sobrevive", async () => {
    h.authMe = null;
    holdAnySecondRequest(); // uma segunda requisição (o refreshTier antigo) ficaria pendurada
    thread.send("first", null);
    await settle();
    expect(h.authCalls, "o pré-envio não faz segundo /auth/me").toBe(1);
    expect(h.turnCount).toBe(0);

    // O usuário entra de novo nesta aba e envia: o turno novo corre até o fim.
    h.authGates.length = 0;
    h.authMe = USER_A;
    applyServerIdentity(USER_A);
    flush();
    thread.send("second", null);
    await settle();
    expect(h.authCalls, "um /auth/me por envio").toBe(2);
    expect(h.turnCount).toBe(1);
    expect(thread.streaming()).toBe(true);
    pushAt(0, 'event: delta\ndata: {"text":"resposta"}');
    await settle();
    expect(thread.messages().map((message) => message.text)).toEqual(["second", "resposta"]);
  });

  it("F3: app sem identidade (depois de um 401) e servidor devolvendo alguém: aplica, avisa, não envia", async () => {
    signedOut();
    h.authMe = USER_A;
    thread.send("primeira", null);
    await settle();
    expect(h.turnCount, "nenhum POST").toBe(0);
    expect(authMe()?.username, "o app passa a mostrar quem o servidor devolveu").toBe("ana");
    expect(tier()).toBe("user");
    expect(thread.notice()).toBe("session_changed");
    expect(thread.messages()).toEqual([]);
    expect(thread.streaming()).toBe(false);

    thread.send("primeira", null); // reenvia já vendo quem é
    await settle();
    expect(h.turnCount).toBe(1);
    expect(thread.notice()).toBeNull();
  });

  it("F3: caminho feliz autenticado: um /auth/me, um POST, sem aviso, identidade e tier intactos", async () => {
    expect(authMe()?.username).toBe("ana");
    expect(tier()).toBe("user");
    thread.send("oi", null);
    await settle();
    expect(h.authCalls).toBe(1);
    expect(h.turnCount).toBe(1);
    expect(thread.notice()).toBeNull();
    expect(authMe()?.username).toBe("ana");
    expect(tier()).toBe("user");
  });

  it("F4: 401 na checagem aplica authMe e tier na hora, com a segunda requisição presa", async () => {
    h.authMe = null;
    holdAnySecondRequest();
    thread.send("next", null);
    await settle();
    expect(h.authCalls).toBe(1);
    expect(authMe(), "authMe nulo já na checagem").toBeNull();
    expect(tier(), "tier já na checagem").toBe("unauthenticated");
    expect(h.turnCount).toBe(0);
  });

  it("F4: must_change_password aplica authMe e tier na hora, com a segunda requisição presa", async () => {
    h.authMe = { ...USER_A, must_change_password: true };
    holdAnySecondRequest();
    thread.send("next", null);
    await settle();
    expect(h.authCalls).toBe(1);
    expect(authMe()?.must_change_password, "authMe já na checagem").toBe(true);
    expect(tier(), "tier já na checagem").toBe("must-change-password");
    expect(h.turnCount).toBe(0);
    expect(thread.notice()).toBe("session_changed");
  });
});

describe("E4a-2 correção 2: depois do pré-envio, ensureTier reutiliza o tier (sem 2º /auth/me)", () => {
  // `tierResolved` é estado de módulo e os testes acima já o deixam `true`;
  // por isso cada caso carrega módulos novos (como a página recém-aberta) e
  // conta as chamadas do fetch falso por URL.
  const ME_USER: AuthMe = { ...USER_A, username: "carol", name: "Carol" };

  async function freshApp(opts: { turnStatus?: number }) {
    vi.resetModules();
    const original = globalThis.fetch;
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const target = String(url);
        calls.push(target);
        if (target.endsWith("/auth/me")) {
          return new Response(JSON.stringify(ME_USER), {
            headers: { "Content-Type": "application/json" },
            status: 200,
          });
        }
        return new Response(JSON.stringify({ error: "session expired" }), {
          status: opts.turnStatus ?? 401,
        });
      }),
    );
    const solid = await import("solid-js");
    const auth = await import("~/lib/auth");
    const threadModule = await import("~/lib/assistant-thread");
    const settleFresh = async () => {
      for (let i = 0; i < 12; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        solid.flush();
      }
    };
    const authCalls = () => calls.filter((target) => target.endsWith("/auth/me")).length;
    const restore = () => {
      vi.stubGlobal("fetch", original);
    };
    return { auth, solid, thread: threadModule.useAssistantThread(), settleFresh, authCalls, restore };
  }

  it("pré-envio com o app sem identidade: aplica a do servidor e ensureTier não busca de novo", async () => {
    const app = await freshApp({});
    try {
      expect(app.auth.tierResolved(), "página recém-aberta: tier ainda não resolvido").toBe(false);
      app.thread.send("oi", null);
      await app.settleFresh();
      expect(app.authCalls(), "o pré-envio fez a única checagem").toBe(1);
      expect(app.auth.authMe()?.username).toBe("carol");
      expect(app.auth.tierResolved(), "a identidade aplicada marca o tier como resolvido").toBe(true);
      await expect(app.auth.ensureTier()).resolves.toBe("user");
      expect(app.authCalls(), "ensureTier reutiliza o tier: nenhum /auth/me a mais").toBe(1);
    } finally {
      app.restore();
    }
  });

  it("401 no turno: aplica 'sem sessão' e ensureTier não busca de novo", async () => {
    const app = await freshApp({ turnStatus: 401 });
    try {
      // O app já mostra Carol (igual ao servidor), então o pré-envio libera o
      // turno; `setAuthMe` não marca `tierResolved`, só o 401 do turno marca.
      app.auth.setAuthMe(ME_USER);
      app.solid.flush();
      expect(app.auth.tierResolved()).toBe(false);
      app.thread.send("oi", null);
      await app.settleFresh();
      expect(app.authCalls(), "uma checagem pré-envio").toBe(1);
      expect(app.auth.authMe(), "o 401 do turno apaga a identidade").toBeNull();
      expect(app.auth.tierResolved(), "o 401 marca o tier como resolvido").toBe(true);
      await expect(app.auth.ensureTier()).resolves.toBe("unauthenticated");
      expect(app.authCalls(), "ensureTier reutiliza o tier: nenhum /auth/me a mais").toBe(1);
    } finally {
      app.restore();
    }
  });
});

describe("editar uma pergunta: versões da conversa", () => {
  const texts = () => thread.messages().map((message) => message.text);
  const idOf = (text: string) => thread.messages().find((message) => message.text === text)!.id!;
  const sent = () => JSON.parse(h.bodies.at(-1)!) as { messages: { role: string; text: string }[]; scope: unknown };
  const write = (id: string) => ({
    action: "write_page",
    body: {},
    id,
    path: `${id}.md`,
    project: "scratch",
    summary: id,
    workspace: "default",
  });
  const answer = async (text: string, proposal?: string) => {
    if (proposal) push(`event: proposal\ndata: ${JSON.stringify(write(proposal))}`);
    push(`event: answer\ndata: ${JSON.stringify({ citations: [], text })}`);
    push("event: done");
    await settle();
  };
  const ask = async (question: string, reply: string, proposal?: string) => {
    expect(thread.send(question, SCOPE)).toBe(true);
    await settle();
    await answer(reply, proposal);
  };
  const edit = async (from: string, to: string, reply: string, proposal?: string) => {
    expect(thread.edit(idOf(from), to)).toBe(true);
    await settle();
    await answer(reply, proposal);
  };
  const version = (question: string, index: number) => {
    expect(thread.selectVersion(idOf(question), index)).toBe(true);
    flush();
  };

  it("uma pergunta do meio: o que vinha abaixo sai na hora e o turno leva só o que está acima mais ela", async () => {
    await ask("q1", "a1");
    expect(thread.send("q2", { project: "other", workspace: "w" })).toBe(true);
    await settle();
    await answer("a2");
    await ask("q3", "a3");
    expect(thread.edit(idOf("q2"), "q2 new")).toBe(true);
    flush();
    expect(texts(), "antes de a sessão responder").toEqual(["q1", "a1", "q2 new"]);
    expect(thread.streaming()).toBe(true);
    await settle();
    expect(sent()).toEqual({
      messages: [
        { role: "user", text: "q1" },
        { role: "assistant", text: "a1" },
        { role: "user", text: "q2 new" },
      ],
      scope: { project: "other", workspace: "w" },
    });
    await answer("a2 new");
    expect(texts()).toEqual(["q1", "a1", "q2 new", "a2 new"]);
    version("q2 new", 0);
    expect(texts()).toEqual(["q1", "a1", "q2", "a2", "q3", "a3"]);
    version("q2", 1);
    expect(texts()).toEqual(["q1", "a1", "q2 new", "a2 new"]);
  });

  it("versões aninhadas, e a pergunta nova continua a versão à vista", async () => {
    await ask("q1", "a1");
    await ask("q2", "a2");
    await edit("q2", "q2b", "a2b");
    await edit("q1", "q1b", "a1b");
    await ask("q4", "a4");
    expect(sent().messages.map(({ text }) => text)).toEqual(["q1b", "a1b", "q4"]);
    version("q1b", 0);
    expect(texts()).toEqual(["q1", "a1", "q2b", "a2b"]);
    version("q2b", 0);
    expect(texts()).toEqual(["q1", "a1", "q2", "a2"]);
    version("q1", 1);
    expect(texts()).toEqual(["q1b", "a1b", "q4", "a4"]);
    version("q1b", 0);
    expect(texts(), "a de dentro ficou onde estava").toEqual(["q1", "a1", "q2", "a2"]);
    expect(thread.messages().map((message) => message.versions?.length ?? 0)).toEqual([2, 0, 2, 0]);
  });

  it("o mesmo texto vale como versão nova; texto vazio não envia", async () => {
    await ask("q1", "a1");
    expect(thread.edit(idOf("q1"), " \n ")).toBe(false);
    expect(h.turnCount).toBe(1);
    await edit("q1", "q1", "again");
    expect(h.turnCount).toBe(2);
    expect(thread.messages()[0]).toMatchObject({ version: 1 });
    expect(thread.messages()[0]!.versions).toHaveLength(2);
  });

  it("falhar ou parar mantém a versão nova, e a anterior continua guardada", async () => {
    await ask("q1", "a1");
    h.mode = "http";
    thread.edit(idOf("q1"), "failed");
    await settle();
    expect(thread.messages().at(-1)).toMatchObject({ error: "assistant unavailable", text: "" });
    h.mode = "stream";
    thread.edit(idOf("failed"), "stopped");
    await settle();
    thread.stop();
    await settle();
    expect(texts()).toEqual(["stopped", ""]);
    expect(thread.messages().at(-1)).toMatchObject({ stopped: true });
    version("stopped", 0);
    expect(texts()).toEqual(["q1", "a1"]);
  });

  it("parar com a sessão ainda em conferência: nada sai, e a versão nova fica como interrompida", async () => {
    await ask("q1", "a1");
    h.authGates.push(new Promise(() => {}));
    thread.edit(idOf("q1"), "q1b");
    thread.stop();
    await settle();
    expect(h.turnCount).toBe(1);
    expect(texts()).toEqual(["q1b", ""]);
    expect(thread.messages().at(-1)).toMatchObject({
      at: expect.any(Number),
      role: "assistant",
      stopped: true,
    });
    expect(thread.streaming()).toBe(false);
    version("q1b", 0);
    expect(texts()).toEqual(["q1", "a1"]);
  });

  it("check_failed: volta exatamente a conversa anterior, com o aviso", async () => {
    await ask("q1", "a1");
    await edit("q1", "q1b", "a1b");
    await ask("q2", "a2");
    const before = structuredClone(thread.messages());
    for (const question of ["q1b", "q2"]) {
      h.authGates.push(Promise.reject(new Error("down")));
      expect(thread.edit(idOf(question), "lost")).toBe(true);
      await settle();
      expect(thread.messages()).toEqual(before);
      expect(thread.notice()).toBe("check_failed");
      expect(thread.streaming()).toBe(false);
    }
    expect(h.turnCount).toBe(3);
  });

  it("limpar durante a conferência de uma edição não deixa nada para a pergunta seguinte", async () => {
    await ask("q1", "a1");
    let confirm!: () => void;
    h.authGates.push(new Promise((resolve) => (confirm = resolve)));
    expect(thread.edit(idOf("q1"), "q1b")).toBe(true);
    clearAssistant();
    confirm();
    await settle();
    expect(thread.messages()).toEqual([]);
    h.authGates.push(Promise.reject(new Error("down")));
    thread.send("new", null);
    await settle();
    expect(thread.streaming()).toBe(false);
    expect(thread.messages()).toEqual([]);
  });

  it("resposta em curso ou cartão em execução em qualquer versão travam editar e trocar", async () => {
    await ask("q1", "a1", "card");
    await edit("q1", "q1b", "a1b");
    const locked = () => {
      const before = thread.messages();
      expect(thread.edit(idOf("q1b"), "no")).toBe(false);
      expect(thread.selectVersion(idOf("q1b"), 0)).toBe(false);
      expect(thread.messages()).toBe(before);
    };
    thread.setProposalStatus("card", "running");
    flush();
    locked();
    thread.setProposalStatus("card", "done");
    flush();
    thread.send("q2", SCOPE);
    await settle();
    locked();
    await answer("a2");
    version("q1b", 0);
  });

  it("o resultado chega ao cartão de uma versão fora da vista, também aninhada", async () => {
    await ask("q1", "a1", "outer");
    await ask("q2", "a2", "inner");
    await edit("q2", "q2b", "a2b");
    await edit("q1", "q1b", "a1b");
    thread.setProposalStatus("outer", "done");
    thread.setProposalStatus("inner", "failed", { status: 500 });
    flush();
    expect(texts(), "a vista não muda").toEqual(["q1b", "a1b"]);
    expect(thread.messages().some((message) => message.proposals)).toBe(false);
    version("q1b", 0);
    expect(thread.messages()[1]!.proposals).toMatchObject([{ id: "outer", status: "done" }]);
    version("q2b", 0);
    expect(thread.messages()[3]!.proposals).toMatchObject([{ id: "inner", status: "failed", uncertain: true }]);
  });

  it("confirmar no mesmo tick de editar: a ação vale, a versão do cartão volta e nada é perguntado", async () => {
    await ask("q1", "a1", "card");
    thread.edit(idOf("q1"), "q1b");
    thread.setProposalStatus("card", "running");
    await settle();
    expect(h.turnCount).toBe(1);
    expect(texts()).toEqual(["q1", "a1"]);
    expect(thread.messages()[1]!.proposals).toMatchObject([{ status: "running" }]);
    expect(thread.messages()[0]!.versions).toBeUndefined();
    expect(thread.streaming()).toBe(false);
  });

  it("conta ao modelo só o que rodou, ou pode ter rodado, numa versão fora da vista", async () => {
    await ask("q1", "a1", "ran");
    await ask("q2", "a2", "maybe");
    await ask("q3", "a3", "offered");
    await ask("q4", "a4", "refused");
    thread.setProposalStatus("ran", "done");
    thread.setProposalStatus("maybe", "failed", { status: 0 });
    thread.setProposalStatus("refused", "failed", { status: 409 });
    await edit("q2", "q2b", "a2b");
    expect(sent().messages.map(({ text }) => text)).toEqual([
      "q1",
      "a1",
      '[State of your earlier proposals in the panel]\n- write_page "default/scratch/ran.md": confirmed by the user and applied\n- write_page "default/scratch/maybe.md": confirmed by the user, but it failed; it may have been applied\n\nq2b',
    ]);
    await edit("q1", "q1b", "a1b");
    await ask("q5", "a5");
    expect(sent().messages.map(({ text }) => text)).toEqual([
      "q1b",
      "a1b",
      '[State of your earlier proposals in the panel]\n- write_page "default/scratch/ran.md": confirmed by the user and applied\n- write_page "default/scratch/maybe.md": confirmed by the user, but it failed; it may have been applied\n\nq5',
    ]);
    // De volta à versão delas, cada uma é contada uma vez só.
    version("q1b", 0);
    await ask("q6", "a6");
    const all = sent().messages.map(({ text }) => text).join("\n");
    expect(all.match(/ran\.md/g)).toHaveLength(1);
    expect(all.match(/maybe\.md/g)).toHaveLength(1);
  });

  it("um cartão em execução fora da vista também é contado", () => {
    const running = { ...write("busy"), status: "running" } as never;
    const payload = buildTurnMessages([
      { role: "user", text: "q1b", version: 1, versions: [[{ role: "user", text: "q1" }, { proposals: [running], role: "assistant", text: "a1" }], []] },
    ]);
    expect(payload[0]!.text).toContain('busy.md": confirmed by the user and still running');
  });

  it.each(["limpar", "trocar de identidade"])("%s apaga também as versões guardadas", async (how) => {
    await ask("secret one", "a1", "card");
    thread.setProposalStatus("card", "done");
    await edit("secret one", "secret two", "a2");
    if (how === "limpar") clearAssistant();
    else {
      h.authMe = { ...USER_A, username: "bia" };
      setAuthMe(h.authMe);
    }
    flush();
    expect(thread.messages()).toEqual([]);
    await ask("fresh", "b1");
    expect(sent().messages).toEqual([{ role: "user", text: "fresh" }]);
    expect(thread.messages()[0]!.versions).toBeUndefined();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it("refazer a resposta de uma versão mantém as outras", async () => {
    await ask("q1", "a1");
    await edit("q1", "q1b", "a1b");
    expect(thread.redo()).toBe(true);
    await settle();
    await answer("redone");
    expect(texts()).toEqual(["q1b", "redone"]);
    version("q1b", 0);
    expect(texts()).toEqual(["q1", "a1"]);
  });
});
