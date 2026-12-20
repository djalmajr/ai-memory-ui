import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { Show, createSignal, flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/solid-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/solid-router")>();
  return {
    ...actual,
    // O `<Link>` real precisa do router montado; aqui basta provar que a
    // citação sai do componente com `to`/`params` certos (não string montada).
    Link: (props: {
      children?: JSX.Element;
      params?: Record<string, string>;
      to: string;
    }) => (
      <a data-params={JSON.stringify(props.params ?? {})} data-to={props.to}>
        {props.children}
      </a>
    ),
    useLocation: () => () => ({ pathname: "/" }),
    useNavigate: () => vi.fn(),
  };
});

// jsdom não tem ResizeObserver (ScrollArea do Shell e do Markdown o usam).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

// A busca do shell (⌘K) não é alvo deste teste: a paleta fica fora (mesmo
// mock de shell-about-dialog.test).
vi.mock("~/components/shell-search", () => ({
  useShellSearch: () => ({ open: () => undefined, palette: () => null }),
}));

import { ApiError } from "~/lib/api";
import { AssistantPanel, assistantRouteMissing } from "~/components/assistant-panel";
import { Shell } from "~/components/shell";
import { clearAssistant, sendAssistant } from "~/lib/assistant-thread";

const encoder = new TextEncoder();
const SCOPE = { workspace: "default", project: "scratch" };

// Fetch falso: status + turno (stream sob controle) + 404 para o resto
// (o `/admin/status` do AboutButton do Shell, por exemplo).
const h = vi.hoisted(() => ({
  statusBody: JSON.stringify({ available: true, reason: "ok" }),
  statusStatus: 200,
  statusPending: false,
  resolveStatus: undefined as undefined | ((response: Response) => void),
  authMe: {
    username: "ana",
    name: "Ana",
    role: "user",
    must_change_password: false,
    via: "session",
    capabilities: { normal_read: true, normal_write: false, admin: false, user_management: false },
  } as unknown,
  turnController: undefined as ReadableStreamDefaultController<Uint8Array> | undefined,
  turnInit: undefined as RequestInit | undefined,
  turnCount: 0,
}));

vi.stubGlobal(
  "fetch",
  vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/assistant/status")) {
      if (h.statusPending) {
        // Pendente de verdade: a promise só responde quando o teste resolve.
        return new Promise<Response>((resolve) => {
          h.resolveStatus = resolve;
        });
      }
      return new Response(h.statusBody, {
        headers: { "Content-Type": "application/json" },
        status: h.statusStatus,
      });
    }
    if (url.endsWith("/auth/me")) {
      // A checagem de identidade pré-envio (correção 2, F1) corre no caminho
      // de produção: fetchAuthMe → GET /auth/me.
      return new Response(JSON.stringify(h.authMe), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      });
    }
    if (url.endsWith("/assistant/turn")) {
      h.turnInit = init;
      h.turnCount += 1;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          h.turnController = controller;
          init?.signal?.addEventListener("abort", () =>
            controller.error(init.signal?.reason ?? new DOMException("aborted", "AbortError")),
          );
        },
      });
      return new Response(stream, {
        headers: { "Content-Type": "text/event-stream" },
        status: 200,
      });
    }
    return new Response(JSON.stringify({ error: "not found" }), { status: 404 });
  }),
);

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function settle(times = 16): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    await tick();
    flush();
  }
}

function push(payload: string): void {
  h.turnController?.enqueue(encoder.encode(`${payload}\n\n`));
}

function typeInto(textarea: HTMLTextAreaElement, value: string): void {
  textarea.value = value;
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function press(textarea: HTMLTextAreaElement, init: KeyboardEventInit): boolean {
  // `dispatchEvent` devolve `false` quando o handler chamou `preventDefault`.
  return textarea.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
}

function buttonByText(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(root.querySelectorAll("button")).find((element) =>
    element.textContent?.trim() === label,
  );
}

function mountPanel(scope: typeof SCOPE | null = SCOPE) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const trigger = document.createElement("button");
  trigger.textContent = "gatilho-do-cabeçalho";
  document.body.appendChild(trigger);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const [open, setOpen] = createSignal(true);
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <Show when={open()}>
          <AssistantPanel onClose={() => setOpen(false)} returnFocusTo={trigger} scope={scope} />
        </Show>
      </QueryClientProvider>
    ),
    host,
  );
  return { dispose, host, setOpen, trigger };
}

async function mountShell() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <Shell heading={<span>tela</span>} level="server">
          conteúdo da tela
        </Shell>
      </QueryClientProvider>
    ),
    host,
  );
  await settle();
  return { dispose, host };
}

function assistantHosts(host: HTMLElement): HTMLElement[] {
  return Array.from(host.querySelectorAll('[data-role="assistant"]'));
}

beforeEach(() => {
  clearAssistant();
  flush();
  h.statusBody = JSON.stringify({ available: true, reason: "ok" });
  h.statusStatus = 200;
  h.statusPending = false;
  h.resolveStatus = undefined;
  h.authMe = {
    username: "ana",
    name: "Ana",
    role: "user",
    must_change_password: false,
    via: "session",
    capabilities: { normal_read: true, normal_write: false, admin: false, user_management: false },
  };
  h.turnController = undefined;
  h.turnInit = undefined;
  h.turnCount = 0;
});

afterEach(() => {
  clearAssistant();
  flush();
  document.body.innerHTML = "";
});

describe("assistant-panel: composer", () => {
  it("Enter envia a conversa com o escopo da tela; Shift+Enter não envia", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;

    // Shift+Enter quebra a linha: nada de requisição, texto preservado.
    typeInto(textarea, "oi");
    flush();
    expect(press(textarea, { key: "Enter", shiftKey: true })).toBe(true);
    await settle();
    expect(h.turnInit, "Shift+Enter não dispara o turno").toBeUndefined();
    expect(textarea.value).toBe("oi");

    // Enter envia: corpo com a conversa + escopo, bolha do usuário na tela.
    expect(press(textarea, { key: "Enter" })).toBe(false); // preventDefault
    await settle();
    expect(h.turnInit?.method).toBe("POST");
    expect(h.turnInit?.credentials).toBe("include");
    expect(JSON.parse(h.turnInit?.body as string)).toEqual({
      messages: [{ role: "user", text: "oi" }],
      scope: SCOPE,
    });
    expect(m.host.querySelector('[data-role="user"]')?.textContent).toContain("oi");
    expect(textarea.value).toBe(""); // composer limpo após enviar
  });

  it("fora de uma tela de escopo o turno vai com scope null", async () => {
    const m = mountPanel(null);
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(JSON.parse(h.turnInit?.body as string)).toMatchObject({ scope: null });
    expect(m.host.textContent).toContain("Across everything you can read");
  });
});

describe("assistant-panel: streaming da resposta", () => {
  it("deltas aparecem incrementalmente na última mensagem", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();

    push('event: delta\ndata: {"text":"Olá"}');
    await settle();
    expect(assistantHosts(m.host)[0]?.textContent).toContain("Olá");
    expect(m.host.textContent).toContain("Thinking");

    push('event: delta\ndata: {"text":" mundo"}');
    await settle();
    expect(assistantHosts(m.host)[0]?.textContent).toContain("Olá mundo");
  });

  it("answer substitui o texto e mostra as citações como links para a página", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();

    push(
      'event: answer\ndata: {"text":"Resposta final","citations":[{"workspace":"default","project":"scratch","path":"notes/x.md","title":"X"}]}',
    );
    push("event: done");
    await settle();

    const assistant = assistantHosts(m.host)[0]!;
    expect(assistant.textContent).toContain("Resposta final");
    expect(assistant.textContent).toContain("Sources");
    const link = assistant.querySelector('a[data-to="/s/$workspace/$project/pages/$"]');
    expect(link, "citação é <Link> para a rota de página").not.toBeNull();
    expect(JSON.parse(link!.getAttribute("data-params")!)).toEqual({
      _splat: "notes/x.md",
      project: "scratch",
      workspace: "default",
    });
    expect(link!.textContent).toBe("X");
  });

  it("error aparece na mensagem e o composer volta a ficar livre", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();

    push('event: error\ndata: {"code":"tool_error","message":"a ferramenta falhou"}');
    push("event: done");
    await settle();

    const alert = m.host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("a ferramenta falhou");
    expect(textarea.disabled).toBe(false);
    expect(buttonByText(m.host, "Stop"), "Parar some quando o turno acaba").toBeUndefined();
  });

  it("Parar aborta a requisição e mantém a resposta parcial", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push('event: delta\ndata: {"text":"parcial"}');
    await settle();

    buttonByText(m.host, "Stop")!.click();
    await settle();

    expect(h.turnInit?.signal?.aborted).toBe(true);
    expect(textarea.disabled).toBe(false);
    expect(buttonByText(m.host, "Stop")).toBeUndefined();
    expect(assistantHosts(m.host)[0]?.textContent).toContain("parcial");
  });

  it("Limpar aborta o turno e zera a conversa", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push('event: delta\ndata: {"text":"parcial"}');
    await settle();

    buttonByText(m.host, "Clear conversation")!.click();
    await settle();

    expect(h.turnInit?.signal?.aborted).toBe(true);
    expect(m.host.querySelectorAll("[data-role]")).toHaveLength(0);
    expect(m.host.textContent).toContain("Ask anything");
  });
});

describe("assistant-panel: status do servidor", () => {
  it("available:false avisa que não há assistente e não deixa enviar", async () => {
    h.statusBody = JSON.stringify({ available: false, reason: "not_configured" });
    const m = mountPanel();
    await settle();

    expect(m.host.querySelector('[role="alert"]')?.textContent).toContain("not configured");
    const textarea = m.host.querySelector("textarea")!;
    expect(textarea.disabled).toBe(true);
    expect(buttonByText(m.host, "Send")!.disabled).toBe(true);

    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(h.turnInit, "envio bloqueado sem assistente").toBeUndefined();
  });

  it("404 na rota do assistente: o painel não monta nada", () => {
    expect(assistantRouteMissing(new ApiError(404, "not found"))).toBe(true);
    expect(assistantRouteMissing(new ApiError(503, "unavailable"))).toBe(false);
    expect(assistantRouteMissing(null)).toBe(false);
  });
});

describe("assistant-panel: ciclo de vida (UI lifecycle)", () => {
  it("abrir foca o composer; Esc fecha e devolve o foco ao gatilho", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);

    press(textarea, { key: "Escape" });
    await settle();
    expect(m.host.querySelector("aside"), "Esc fecha o painel").toBeNull();
    expect(document.activeElement).toBe(m.trigger);
  });

  it("desmontar o painel durante o stream: a conversa segue no estado do módulo", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();

    // "Navegação": o painel desmonta com o stream ainda aberto.
    m.dispose();
    document.body.innerHTML = "";
    push('event: delta\ndata: {"text":"depois do desmontar"}');
    await settle();

    const again = mountPanel();
    await settle();
    expect(again.host.textContent).toContain("depois do desmontar");
    expect(again.host.querySelector('[data-role="user"]')?.textContent).toContain("oi");
  });
});

describe("Shell: botão do assistente no cabeçalho", () => {
  it("404 em /assistant/status faz o botão sumir; a tela segue no ar", async () => {
    h.statusStatus = 404;
    h.statusBody = JSON.stringify({ error: "not found" });
    const m = await mountShell();
    expect(m.host.querySelector('button[aria-label="Open the assistant"]')).toBeNull();
    expect(m.host.textContent).toContain("conteúdo da tela");
  });

  it("com status ok o botão abre e fecha o painel, sem desmontar a tela", async () => {
    const m = await mountShell();
    const button = m.host.querySelector<HTMLButtonElement>(
      'button[aria-label="Open the assistant"]',
    );
    expect(button, "botão presente com o rótulo i18n").not.toBeNull();
    expect(button!.getAttribute("aria-expanded")).toBe("false");

    button!.click();
    await settle();
    expect(button!.getAttribute("aria-expanded")).toBe("true");
    expect(m.host.querySelector('aside[role="dialog"]')).not.toBeNull();
    expect(m.host.textContent).toContain("conteúdo da tela");

    button!.click();
    await settle();
    expect(button!.getAttribute("aria-expanded")).toBe("false");
    expect(m.host.querySelector('aside[role="dialog"]')).toBeNull();
  });
});

describe("assistant-thread no painel: envio direto do módulo", () => {
  it("sendAssistant fora do painel alimenta a conversa montada depois", async () => {
    sendAssistant("oi", SCOPE);
    await settle();
    const m = mountPanel();
    await settle();
    expect(m.host.querySelector('[data-role="user"]')?.textContent).toContain("oi");
  });
});
// Probes da revisão (assistant-ui-rev-20261220T021649) convertidos em testes
// permanentes: F3 (contexto de markdown), F4 (foco com composer desabilitado),
// F5 (IME) e F6 (turnos sobrepostos no painel).
describe("correção 1: foco, IME, turnos sobrepostos e contexto", () => {
  it("F6: dois Enters no mesmo tick produzem um turno e uma bolha de usuário", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    press(textarea, { key: "Enter" });
    await settle();
    expect(h.turnCount).toBe(1);
    expect(m.host.querySelectorAll('[data-role="user"]')).toHaveLength(1);
  });

  it("F6: Enter numa task e Enter na task seguinte (stream aberto) não duplica", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    flush();
    typeInto(textarea, "oi de novo");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(h.turnCount).toBe(1);
    expect(m.host.querySelectorAll('[data-role="user"]')).toHaveLength(1);
  });

  it("F6: Enter e clique em Enviar no mesmo tick produzem um turno só", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    buttonByText(m.host, "Send")?.click();
    await settle();
    expect(h.turnCount).toBe(1);
    expect(m.host.querySelectorAll('[data-role="user"]')).toHaveLength(1);
  });

  it("F5: Enter durante composição IME não envia e preserva o rascunho", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "composing");
    flush();
    expect(press(textarea, { key: "Enter", isComposing: true })).toBe(true); // sem preventDefault
    await settle();
    expect(h.turnInit, "IME não dispara o turno").toBeUndefined();
    expect(textarea.value).toBe("composing");
  });

  it("F4: com o assistente indisponível o foco fica dentro do modal", async () => {
    h.statusBody = JSON.stringify({ available: false, reason: "not_configured" });
    const m = mountPanel();
    m.trigger.focus();
    await settle();
    expect(m.host.contains(document.activeElement), "foco dentro do aside").toBe(true);
    expect(m.host.querySelector("textarea")!.disabled).toBe(true);
  });

  it("F3: com o projeto aberto, wikilink da resposta vira link in-app", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push('event: answer\ndata: {"text":"[[notes/foo]] and [x](./x.md)","citations":[]}');
    push("event: done");
    await settle();
    const assistant = assistantHosts(m.host)[0]!;
    const wiki = assistant.querySelector("a.wikilink");
    expect(wiki, "wikilink resolvido com o escopo do painel").not.toBeNull();
    expect(wiki!.getAttribute("href")).toBe("/s/default/scratch/pages/notes/foo.md");
    // Sem página atual, o link relativo resolve contra a RAIZ do projeto
    // (pagePath "" do painel): também vira rota in-app.
    expect(assistant.innerHTML).toContain('href="/s/default/scratch/pages/x.md"');
  });

  it("F3: sem escopo, wikilink fica como texto (comportamento sem contexto do componente)", async () => {
    const m = mountPanel(null);
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push('event: answer\ndata: {"text":"[[notes/foo]]","citations":[]}');
    push("event: done");
    await settle();
    const assistant = assistantHosts(m.host)[0]!;
    expect(assistant.querySelector("a.wikilink")).toBeNull();
    expect(assistant.textContent).toContain("[[notes/foo]]");
  });

  it("troca de escopo com o painel aberto: o turno seguinte leva o novo escopo", async () => {
    const [scope, setScope] = createSignal(SCOPE);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const dispose = render(
      () => (
        <QueryClientProvider client={client}>
          <AssistantPanel onClose={() => {}} scope={scope()} />
        </QueryClientProvider>
      ),
      host,
    );
    await settle();
    const textarea = host.querySelector("textarea")!;
    typeInto(textarea, "first");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push("event: done");
    await settle();
    setScope({ workspace: "other", project: "new" });
    flush();
    typeInto(textarea, "second");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(JSON.parse(h.turnInit?.body as string).scope).toEqual({
      workspace: "other",
      project: "new",
    });
    dispose();
  });
});

// Probes da revisão 2 (assistant-ui-rev2-20261220T025506.probe.panel.test.tsx)
// convertidos: foco no pending (F2), keyCode 229 permanente (F3) e aviso de
// identidade trocada no painel (F1).
describe("correção 2: foco pendente, keyCode 229 e aviso de identidade", () => {
  it("F2: com status pendente o foco fica dentro do modal e vai ao composer quando available chega", async () => {
    h.statusPending = true;
    const m = mountPanel();
    m.trigger.focus();
    await settle();
    expect(m.host.contains(document.activeElement), "pending: foco dentro do aside").toBe(true);
    expect(document.activeElement).toBe(m.host.querySelector("aside"));

    h.resolveStatus?.(
      new Response(JSON.stringify({ available: true, reason: "ok" }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }),
    );
    h.resolveStatus = undefined;
    await settle();
    expect(document.activeElement, "available: foco no composer (ainda estava no aside)").toBe(
      m.host.querySelector("textarea"),
    );
  });

  it("F2: composer só rouba o foco se ele ainda estiver no aside", async () => {
    h.statusPending = true;
    const m = mountPanel();
    await settle();
    // O usuário leva o foco para fora antes do status resolver.
    m.trigger.focus();
    h.resolveStatus?.(
      new Response(JSON.stringify({ available: true, reason: "ok" }), {
        headers: { "Content-Type": "application/json" },
        status: 200,
      }),
    );
    h.resolveStatus = undefined;
    await settle();
    expect(document.activeElement, "foco externo não é roubado").toBe(m.trigger);
  });

  it("F3: Enter legado com keyCode 229 não envia (mutante da guarda morre aqui)", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "legacy ime");
    flush();
    const event = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    Object.defineProperty(event, "keyCode", { value: 229 });
    const notPrevented = textarea.dispatchEvent(event);
    await settle();
    expect(notPrevented, "keyCode 229 não é preventDefault").toBe(true);
    expect(h.turnInit, "keyCode 229 não dispara o turno").toBeUndefined();
    expect(textarea.value).toBe("legacy ime");
  });

  it("F1: identidade trocada no envio limpa a conversa e mostra o aviso i18n", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "segredo");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(h.turnCount).toBe(1);
    push("event: done");
    await settle();

    h.authMe = {
      username: "bob",
      name: "Bob",
      role: "user",
      must_change_password: false,
      via: "session",
      capabilities: { normal_read: true, normal_write: false, admin: false, user_management: false },
    };
    typeInto(textarea, "outra pessoa");
    flush();
    press(textarea, { key: "Enter" });
    await settle();

    expect(h.turnCount, "envio bloqueado: nenhum POST novo").toBe(1);
    expect(m.host.querySelector('[role="alert"]')?.textContent).toContain("session changed");
    expect(m.host.querySelectorAll("[data-role]"), "conversa limpa").toHaveLength(0);
    expect(m.host.querySelector("textarea")!.disabled, "composer livre após o aviso").toBe(false);
  });
});
