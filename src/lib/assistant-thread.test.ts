import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authMe, refreshTier, setAuthMe, signOut } from "~/lib/auth";
import {
  TURN_MAX_MESSAGES,
  buildTurnMessages,
  clearAssistant,
  stopAssistant,
  useAssistantThread,
} from "~/lib/assistant-thread";

const encoder = new TextEncoder();

interface FakeAuthMe {
  username: string;
  name: string;
  role: string;
  must_change_password: boolean;
  via: string;
  capabilities: Record<string, boolean>;
}

// Estado compartilhado do fetch falso: o turno real (`assistantTurn`) corre por
// cima deste mock — caminho de produção, com o stream sob controle do teste.
// `/auth/me` e `/auth/logout` respondem a identidade falsa dos testes de F1.
const h = vi.hoisted(() => ({
  controller: undefined as ReadableStreamDefaultController<Uint8Array> | undefined,
  controllers: [] as ReadableStreamDefaultController<Uint8Array>[],
  lastInit: undefined as RequestInit | undefined,
  signals: [] as AbortSignal[],
  turnCount: 0,
  authMe: null as FakeAuthMe | null,
  abortKillsStream: true,
  mode: "stream" as "stream" | "network" | "http",
  httpStatus: 503,
  httpMessage: "assistant unavailable",
}));

vi.stubGlobal(
  "fetch",
  vi.fn(async (url: string, init?: RequestInit) => {
    const target = String(url);
    if (target.endsWith("/auth/me")) {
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
    if (h.mode === "network") throw new TypeError("Failed to fetch");
    if (h.mode === "http") {
      return new Response(JSON.stringify({ error: h.httpMessage }), { status: h.httpStatus });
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
  flush();
  h.controller = undefined;
  h.controllers = [];
  h.lastInit = undefined;
  h.signals = [];
  h.turnCount = 0;
  h.authMe = USER_A;
  h.abortKillsStream = true;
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

    h.authMe = BOB;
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

    expect(h.turnCount).toBe(2);
    expect(String(h.lastInit?.body)).not.toContain("private conversation");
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
