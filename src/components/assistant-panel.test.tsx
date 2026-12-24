import { render as renderRoot } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query";
import { createSignal, flush } from "solid-js";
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
    useMatches: () => () => [],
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
import { AssistantDock } from "~/components/assistant-dock";
import { Shell } from "~/components/shell";
import { resetAssistantPanel } from "~/lib/assistant-panel-state";
import { installViewport } from "~/lib/assistant-viewport.testkit";
import { clearAssistant, sendAssistant, useAssistantThread } from "~/lib/assistant-thread";
import { applyServerIdentity, type AuthMe } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";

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
  turnCalls: [] as Array<{ url: string; init?: RequestInit }>,
  managementCalls: [] as Array<{ url: string; init?: RequestInit }>,
  managementStatus: 200,
  // E4a-2: segura o `/auth/me` da checagem pré-envio no meio do voo.
  authGate: undefined as undefined | Promise<void>,
  authStatus: 200,
  managementGate: undefined as undefined | Promise<void>,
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
      if (h.authGate) await h.authGate;
      // A checagem de identidade pré-envio (correção 2, F1) corre no caminho
      // de produção: fetchAuthMe → GET /auth/me.
      return new Response(JSON.stringify(h.authMe), {
        headers: { "Content-Type": "application/json" },
        status: h.authStatus,
      });
    }
    if (url.endsWith("/assistant/turn")) {
      h.turnInit = init;
      h.turnCalls.push({ url, init });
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
    if (url.includes("/management/v1/pages/")) {
      if (h.managementGate) await h.managementGate;
      h.managementCalls.push({ url, init });
      return new Response(
        JSON.stringify(
          h.managementStatus === 200 ? { page_id: "page-1" } : { error: "boom", message: "boom" },
        ),
        {
          headers: { "Content-Type": "application/json" },
          status: h.managementStatus,
        },
      );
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

/** Enviar e Parar são só ícone: o nome está no `aria-label`. */
function composerButton(root: ParentNode, label: string): HTMLButtonElement | undefined {
  return root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`) ?? undefined;
}

// Cada raiz é desmontada no fim do teste: esvaziar o `body` com ela viva fazia a
// limpeza de um portal rodar depois, sem achar o próprio nó.
const roots: Array<() => void> = [];
function render(...args: Parameters<typeof renderRoot>): () => void {
  const dispose = renderRoot(...args);
  roots.push(dispose);
  return dispose;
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
        <AssistantPanel
          onClose={() => setOpen(false)}
          open={open()}
          returnFocus={() => trigger.focus()}
          scope={scope}
        />
      </QueryClientProvider>
    ),
    host,
  );
  return { client, dispose, host, setOpen, trigger };
}

async function mountShell() {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const dispose = render(
    () => (
      <QueryClientProvider client={client}>
        <AssistantDock>
          <Shell heading={<span>tela</span>} level="server">
            conteúdo da tela
          </Shell>
        </AssistantDock>
      </QueryClientProvider>
    ),
    host,
  );
  await settle();
  return { dispose, host };
}

/** A linha com brilho: "Pensando…" ou a etapa atual. */
function runningLine(host: HTMLElement): HTMLElement | null {
  return host.querySelector<HTMLElement>('[data-slot="trace-line"][data-status="running"]');
}

const stepsTrigger = (host: HTMLElement) =>
  host.querySelector<HTMLButtonElement>(
    '[data-testid="assistant-steps"] [data-slot="trace-collapsible-trigger"]',
  )!;
const innerSteps = (host: HTMLElement) =>
  Array.from(
    host.querySelectorAll<HTMLButtonElement>(
      '[data-testid="assistant-steps"] [data-slot="trace-collapsible-content"] [data-slot="trace-collapsible-trigger"]',
    ),
  );

async function askInPanel(host: HTMLElement, text = "oi"): Promise<void> {
  const textarea = host.querySelector("textarea")!;
  typeInto(textarea, text);
  flush();
  press(textarea, { key: "Enter" });
  await settle();
}

function assistantHosts(host: HTMLElement): HTMLElement[] {
  return Array.from(host.querySelectorAll('[data-role="assistant"]'));
}

async function mountProposal(
  m: ReturnType<typeof mountPanel>,
  payload: Record<string, unknown> & { id: string },
): Promise<HTMLElement> {
  const textarea = m.host.querySelector("textarea")!;
  typeInto(textarea, "oi");
  flush();
  press(textarea, { key: "Enter" });
  await settle();
  push(
    "event: proposal" +
      String.fromCharCode(10) +
      `data: ${JSON.stringify(payload)}` +
      String.fromCharCode(10) +
      String.fromCharCode(10),
  );
  await settle();
  return m.host.querySelector(`[data-proposal-id="${payload.id}"]`)!;
}

beforeEach(() => {
  installViewport();
  clearAssistant();
  resetAssistantPanel();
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
  h.turnCalls = [];
  h.managementCalls = [];
  h.managementStatus = 200;
  h.authGate = undefined;
  h.authStatus = 200;
  h.managementGate = undefined;
  // Modo de produção: o app já mostra o usuário que o `/auth/me` do mock
  // devolve (a checagem pré-envio compara com `authMe`).
  applyServerIdentity(h.authMe as AuthMe);
  flush();
});

afterEach(() => {
  for (const dispose of roots.splice(0)) dispose();
  clearAssistant();
  flush();
  switchLocale("en");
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

    expect(m.host.textContent).toContain("Thinking");
    expect(runningLine(m.host)?.textContent).toContain("Thinking");

    push('event: delta\ndata: {"text":"Olá"}');
    await settle();
    expect(assistantHosts(m.host)[0]?.textContent).toContain("Olá");
    expect(m.host.textContent).not.toContain("Thinking");

    push('event: delta\ndata: {"text":" mundo"}');
    await settle();
    expect(assistantHosts(m.host)[0]?.textContent).toContain("Olá mundo");
  });

  it("proposal event monta o cartão dentro da mensagem do assistente", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    const payload = {
      id: "panel-proposal",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: '<img src=x onerror="globalThis.pwned=true">',
      body: { content: "# Hello", create_only: true },
    };
    push(
      "event: proposal" +
        String.fromCharCode(10) +
        `data: ${JSON.stringify(payload)}` +
        String.fromCharCode(10) +
        String.fromCharCode(10),
    );
    await settle();
    const card = m.host.querySelector('[data-proposal-id="panel-proposal"]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain("Create page");
    expect(card?.textContent).toContain(payload.summary);
    expect(card?.querySelector("img")).toBeNull();
  });

  it("confirmação do cartão no painel faz um POST e marca done", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    const payload = {
      id: "panel-confirm-proposal",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# Hello", create_only: true },
    };
    push(
      "event: proposal" +
        String.fromCharCode(10) +
        `data: ${JSON.stringify(payload)}` +
        String.fromCharCode(10) +
        String.fromCharCode(10),
    );
    await settle();
    const card = m.host.querySelector('[data-proposal-id="panel-confirm-proposal"]')!;
    buttonByText(card, "Confirm")!.click();
    await settle();
    expect(h.managementCalls).toHaveLength(1);
    expect(h.managementCalls[0]?.url).toBe("/management/v1/pages/write");
    expect(JSON.parse(h.managementCalls[0]?.init?.body as string)).toEqual(payload.body);
    expect(
      m.host.querySelector('[data-proposal-id="panel-confirm-proposal"]')?.getAttribute("data-status"),
    ).toBe("done");
  });

  it("E1/E2: retry mantém o cartão, executa direto e devolve o foco", async () => {
    const m = mountPanel();
    await settle();
    const payload = {
      id: "fix-write-retry",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# Hello", create_only: true },
    };
    const card0 = await mountProposal(m, payload);
    h.managementStatus = 500;
    buttonByText(card0, "Confirm")!.click();
    await settle();
    const card = () => m.host.querySelector<HTMLElement>(`[data-proposal-id="${payload.id}"]`)!;
    expect(card()).toBe(card0);
    expect(card().getAttribute("data-status")).toBe("failed");
    expect(card().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    h.managementStatus = 200;
    buttonByText(card(), "Try again")!.click();
    await settle();
    expect(card()).toBe(card0);
    expect(h.managementCalls).toHaveLength(2);
    expect(card().getAttribute("data-status")).toBe("done");
    expect(card().contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  it("E3: pedir de novo para o assistente para o turno e envia prompt com escopo", async () => {
    const m = mountPanel();
    await settle();
    const payload = {
      id: "fix-ask-again",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# Hello", create_only: true },
    };
    const card = await mountProposal(m, payload);
    h.managementStatus = 409;
    buttonByText(card, "Confirm")!.click();
    await settle();
    buttonByText(card, "Ask the assistant again")!.click();
    await settle();

    expect(h.turnCalls).toHaveLength(2);
    expect(h.turnCalls[0]?.init?.signal?.aborted).toBe(true);
    const body = JSON.parse(h.turnCalls[1]?.init?.body as string);
    expect(body.scope).toEqual(SCOPE);
    expect(body.messages.at(-1).text).toMatch(
      /: confirmed by the user, but it failed\n\nThe page changed before I confirmed your proposal for notes\/x\.md: “criar” Read the page again/,
    );
  });

  it("E1 delete: o nome digitado sobrevive às transições de status", async () => {
    const m = mountPanel();
    await settle();
    const payload = {
      id: "fix-delete-stable",
      action: "delete_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "apagar",
      body: { expected_page_id: "version-1" },
    };
    const card0 = await mountProposal(m, payload);
    const input = card0.querySelector<HTMLInputElement>("input")!;
    input.value = payload.path;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    const thread = useAssistantThread();
    thread.setProposalStatus(payload.id, "running");
    await settle();
    expect(m.host.querySelector(`[data-proposal-id="${payload.id}"]`)).toBe(card0);
    expect(input.value).toBe(payload.path);
    thread.setProposalStatus(payload.id, "failed", { status: 500 });
    await settle();
    thread.setProposalStatus(payload.id, "pending");
    await settle();
    expect(m.host.querySelector(`[data-proposal-id="${payload.id}"]`)).toBe(card0);
    expect(input.value).toBe(payload.path);
  });

  it("F7: Descartar em pending e em failed deixa o foco no cartão, dentro do painel", async () => {
    const m = mountPanel();
    await settle();
    const base = {
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# Hello", create_only: true },
    };
    const pending = await mountProposal(m, { ...base, id: "f7-dismiss-pending" });
    buttonByText(pending, "Discard")!.focus();
    buttonByText(pending, "Discard")!.click();
    await settle();
    expect(pending.getAttribute("data-status")).toBe("dismissed");
    expect(document.activeElement).toBe(pending);

    const failed = await mountProposal(m, { ...base, id: "f7-dismiss-failed" });
    h.managementStatus = 500;
    buttonByText(failed, "Confirm")!.click();
    await settle();
    expect(failed.getAttribute("data-status")).toBe("failed");
    buttonByText(failed, "Discard")!.focus();
    buttonByText(failed, "Discard")!.click();
    await settle();
    expect(failed.getAttribute("data-status")).toBe("dismissed");
    expect(document.activeElement).toBe(failed);
  });

  it("E4: delete concluído não mostra link para a página apagada", async () => {
    const m = mountPanel();
    await settle();
    const payload = {
      id: "fix-delete-link",
      action: "delete_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "apagar",
      body: { expected_page_id: "version-1" },
    };
    const card = await mountProposal(m, payload);
    const input = card.querySelector<HTMLInputElement>("input")!;
    input.value = payload.path;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await settle();
    buttonByText(card, "Delete")!.click();
    await settle();
    expect(card.getAttribute("data-status")).toBe("done");
    expect(card.querySelector('a[data-to="/s/$workspace/$project/pages/$"]')).toBeNull();
    expect(document.activeElement).toBe(card);
  });

  it("E5: criação pendente não mostra link para a página", async () => {
    const m = mountPanel();
    await settle();
    const payload = {
      id: "fix-no-link-create",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/new.md",
      summary: "criar",
      body: { content: "# New", create_only: true },
    };
    const card = await mountProposal(m, payload);
    expect(card.querySelector('a[data-to="/s/$workspace/$project/pages/$"]')).toBeNull();
  });

  it("E5: running não abre diálogo nem permite descartar", async () => {
    const m = mountPanel();
    await settle();
    const payload = {
      id: "fix-running-guards",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# Hello", create_only: true },
    };
    const card = await mountProposal(m, payload);
    useAssistantThread().setProposalStatus(payload.id, "running");
    await settle();
    const confirm = buttonByText(card, "Confirm")!;
    const discard = buttonByText(card, "Discard")!;
    expect(confirm.disabled).toBe(true);
    expect(discard.disabled).toBe(true);
    confirm.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    discard.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    confirm.click();
    discard.click();
    await settle();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(0);
    expect(card.getAttribute("data-status")).toBe("running");
    expect(h.managementCalls).toHaveLength(0);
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
    const sourcesTrigger = Array.from(assistant.querySelectorAll("button")).find((element) =>
      element.textContent?.includes("1 source"),
    )!;
    expect(sourcesTrigger.textContent?.trim()).toBe("1 source");
    expect(assistant.querySelector('a[data-to="/s/$workspace/$project/pages/$"]')).toBeNull();
    sourcesTrigger.click();
    await settle();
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
    expect(composerButton(m.host, "Stop"), "Parar some quando o turno acaba").toBeUndefined();
  });

  it.each([
    ["provider_error", "the language model could not complete the turn", "The model could not finish"],
    ["turn_timeout", "the turn exceeded its time budget", "The answer took too long"],
  ])("diz no idioma da tela por que o turno falhou: %s", async (code, technical, shown) => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push(`event: error\ndata: ${JSON.stringify({ code, message: technical })}`);
    push("event: done");
    await settle();
    const alert = m.host.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain(shown);
    expect(alert?.textContent).not.toContain(technical);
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

    composerButton(m.host, "Stop")!.click();
    await settle();

    expect(h.turnInit?.signal?.aborted).toBe(true);
    expect(textarea.disabled).toBe(false);
    expect(composerButton(m.host, "Stop")).toBeUndefined();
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
    expect(composerButton(m.host, "Send")!.getAttribute("aria-disabled")).toBe("true");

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
  it("na folha, abrir foca o composer; Esc fecha e devolve o foco ao gatilho", async () => {
    installViewport(390);
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);

    press(textarea, { key: "Escape" });
    await settle();
    expect(m.host.querySelector("aside")!.hidden, "Esc fecha o painel").toBe(true);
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

  it("async: sair com a proposta em curso grava o resultado no thread e o cartão volta done", async () => {
    const m = mountPanel();
    await settle();
    sendAssistant("oi", SCOPE);
    await settle();
    const payload = {
      id: "async-page-result",
      action: "write_page",
      workspace: "default",
      project: "scratch",
      path: "notes/x.md",
      summary: "criar",
      body: { content: "# Hello", create_only: true },
    };
    push(`event: proposal\ndata: ${JSON.stringify(payload)}\n\n`);
    await settle();
    const card = m.host.querySelector<HTMLElement>(`[data-proposal-id="${payload.id}"]`)!;
    let release!: () => void;
    h.managementGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    buttonByText(card, "Confirm")!.click();
    await settle();
    m.dispose();
    document.body.innerHTML = "";
    release();
    h.managementGate = undefined;
    await settle();

    const again = mountPanel();
    await settle();
    const returned = again.host.querySelector<HTMLElement>(`[data-proposal-id="${payload.id}"]`);
    expect(returned?.getAttribute("data-status")).toBe("done");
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
    expect(m.host.querySelector('aside[role="complementary"]:not([hidden])')).not.toBeNull();
    expect(m.host.textContent).toContain("conteúdo da tela");

    button!.click();
    await settle();
    expect(button!.getAttribute("aria-expanded")).toBe("false");
    expect(m.host.querySelector("aside:not([hidden])")).toBeNull();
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
    composerButton(m.host, "Send")?.click();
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
          <AssistantPanel open onClose={() => {}} scope={scope()} />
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

describe("E4a-2 F3: o rascunho não se perde enquanto a checagem confere a sessão", () => {
  it("o composer fica desabilitado desde o início do envio e o segundo texto fica no composer", async () => {
    let release!: () => void;
    h.authGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "primeira");
    flush();
    press(textarea, { key: "Enter" });
    await settle(); // a checagem de /auth/me segue pendente
    expect(h.turnCount).toBe(0);
    expect(textarea.disabled, "desabilitado durante a checagem").toBe(true);
    expect(textarea.value, "o envio aceito limpou o rascunho").toBe("");

    // O usuário digita a segunda mensagem em outra task e tenta enviar.
    typeInto(textarea, "segunda");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(textarea.value, "o segundo texto continua no composer").toBe("segunda");

    release();
    await settle();
    expect(h.turnCount, "só a primeira mensagem saiu").toBe(1);
    expect(String(h.turnInit?.body)).not.toContain("segunda");
  });

  it("envio recusado pela trava (mesmo tick, composer ainda habilitado) mantém o rascunho", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "meu rascunho");
    flush();
    // Outro caminho (fora do painel) toma a trava no mesmo tick: o sinal
    // `streaming` ainda não foi liberado pelo flush, o composer parece livre.
    sendAssistant("direto", null);
    press(textarea, { key: "Enter" });
    expect(textarea.disabled, "estado visível ainda é o velho").toBe(false);
    await settle();
    expect(textarea.value, "recusado: o rascunho fica").toBe("meu rascunho");
    expect(h.turnCount, "só o envio direto saiu").toBe(1);
    expect(String(h.turnInit?.body)).not.toContain("meu rascunho");
  });
});

describe("E4a-2 F4: foco nas transições do composer", () => {
  it("available → unavailable com o foco no composer: o foco vai para o aside", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);

    h.statusBody = JSON.stringify({ available: false, reason: "no provider" });
    await m.client.invalidateQueries({ queryKey: ["assistant", "status"] });
    await settle();
    expect(textarea.disabled).toBe(true);
    expect(document.activeElement, "foco dentro do modal, não em BODY").toBe(
      m.host.querySelector("aside"),
    );
  });

  it("início de turno com o composer focado leva o foco ao aside; fim do turno devolve ao composer", async () => {
    let release!: () => void;
    h.authGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    expect(document.activeElement).toBe(textarea);
    typeInto(textarea, "pergunta");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(textarea.disabled).toBe(true);
    expect(document.activeElement, "início do envio: foco no aside").toBe(
      m.host.querySelector("aside"),
    );

    release();
    await settle();
    expect(h.turnCount).toBe(1);
    expect(document.activeElement, "durante o stream segue no aside").toBe(
      m.host.querySelector("aside"),
    );
    push("event: done");
    await settle();
    expect(textarea.disabled).toBe(false);
    expect(document.activeElement, "fim do turno: foco volta ao composer").toBe(textarea);
  });

  it("foco perdido no BODY quando o composer desabilita vai para o aside", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    textarea.blur();
    expect(document.activeElement).toBe(document.body);
    sendAssistant("direto", null);
    await settle();
    expect(textarea.disabled).toBe(true);
    expect(document.activeElement).toBe(m.host.querySelector("aside"));
  });

  it("foco fora do painel (outro overlay) nunca é roubado, na ida nem na volta", async () => {
    const m = mountPanel();
    await settle();
    m.trigger.focus();
    sendAssistant("direto", null);
    await settle();
    expect(m.host.querySelector("textarea")!.disabled).toBe(true);
    expect(document.activeElement, "início do turno").toBe(m.trigger);

    push("event: done");
    await settle();
    expect(m.host.querySelector("textarea")!.disabled).toBe(false);
    expect(document.activeElement, "fim do turno").toBe(m.trigger);
  });
});

describe("E4a-2 complemento Q3: foco ao reabilitar o composer", () => {
  it("depois de Parar (botão que some, foco no BODY) o foco volta ao composer", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "pergunta");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(h.turnCount).toBe(1);
    const stop = composerButton(m.host, "Stop")!;
    expect(stop, "botão Parar visível durante o stream").toBeDefined();
    stop.focus();
    expect(document.activeElement).toBe(stop);
    stop.click();
    await settle();
    expect(composerButton(m.host, "Stop"), "o botão some").toBeUndefined();
    expect(textarea.disabled).toBe(false);
    expect(document.activeElement, "foco recuperado no composer, não no BODY").toBe(textarea);
  });

  it("foco em outro overlay ao reabilitar continua sem ser roubado", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "pergunta");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    m.trigger.focus(); // outro overlay
    push("event: done");
    await settle();
    expect(textarea.disabled).toBe(false);
    expect(document.activeElement).toBe(m.trigger);
  });
});

describe("E4a-2 correção 1: app sem identidade e servidor devolvendo alguém", () => {
  it("o painel aplica a identidade, mostra o aviso uma vez e não envia; o reenvio sai", async () => {
    applyServerIdentity(null);
    flush();
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "primeira");
    flush();
    press(textarea, { key: "Enter" });
    await settle();

    expect(h.turnCount, "nenhum POST").toBe(0);
    const alerts = Array.from(m.host.querySelectorAll('[role="alert"]')).filter((element) =>
      element.textContent?.includes("session changed"),
    );
    expect(alerts, "aviso uma vez").toHaveLength(1);
    expect(textarea.disabled, "composer livre").toBe(false);

    typeInto(textarea, "primeira");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    expect(h.turnCount).toBe(1);
    expect(m.host.querySelectorAll('[role="alert"]').length, "aviso some no envio aceito").toBe(0);
  });
});

describe("AI Elements: conversa, consultas e perguntas prontas", () => {
  it("usa MessageScroller, Message e Bubble com os variantes pedidos", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push('event: answer\ndata: {"text":"Resposta","citations":[]}');
    push("event: done");
    await settle();

    const user = m.host.querySelector('[data-role="user"]')!;
    expect(user.getAttribute("data-align")).toBe("end");
    expect(user.querySelector('[data-slot="bubble"]')?.getAttribute("data-variant")).toBe("default");
    const assistant = assistantHosts(m.host)[0]!;
    expect(assistant.querySelector('[data-slot="bubble"]')?.getAttribute("data-variant")).toBe(
      "outline",
    );
    const log = m.host.querySelector('[role="log"]')!;
    expect(log.getAttribute("aria-label")).toBe("Conversation");
    expect(log.getAttribute("aria-live")).toBe("off");
    expect(m.host.querySelector('[data-slot="scroll-area-scroll-to-end"]')?.getAttribute("aria-label")).toBe(
      "Scroll to end",
    );
  });

  it("cada step vira um Trace recolhido e o resumo aparece ao abrir", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    const tools = [
      "search",
      "read_page",
      "briefing",
      "recent",
      "sessions",
      "propose_write_page",
      "propose_patch_page",
      "propose_delete_page",
      "propose_operation",
      "unknown_tool",
    ];
    for (const tool of tools) {
      push(`event: step\ndata: ${JSON.stringify({ tool, summary: `summary-${tool}` })}`);
    }
    await settle();
    stepsTrigger(m.host).click();
    await settle();

    const triggers = innerSteps(m.host);
    expect(triggers).toHaveLength(tools.length);
    const labels = [
      "Memory search",
      "Page read",
      "Project summary",
      "Recent activity",
      "Sessions",
      "Page proposal",
      "Page proposal",
      "Page proposal",
      "Operation proposal",
      "Query",
    ];
    labels.forEach((label, index) => expect(triggers[index]?.textContent).toContain(label));
    expect(m.host.textContent).not.toContain("summary-search");
    triggers[0]!.click();
    await settle();
    expect(m.host.textContent).toContain("summary-search");
  });

  it("mostra a contagem plural de fontes e abre os links", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push(
      'event: answer\ndata: {"text":"Resposta","citations":[' +
        '{"workspace":"default","project":"scratch","path":"a.md","title":"A"},' +
        '{"workspace":"default","project":"scratch","path":"b.md","title":"B"},' +
        '{"workspace":"default","project":"scratch","path":"c.md","title":"C"}]}',
    );
    push("event: done");
    await settle();
    const assistant = assistantHosts(m.host)[0]!;
    const trigger = Array.from(assistant.querySelectorAll("button")).find((element) =>
      element.textContent?.includes("3 sources"),
    )!;
    expect(trigger.textContent).toContain("3 sources");
    trigger.click();
    await settle();
    const links = [...assistant.querySelectorAll('a[data-to="/s/$workspace/$project/pages/$"]')];
    expect(links.map((link) => link.textContent)).toEqual(["A", "B", "C"]);
    for (const link of links) {
      expect(link.closest('[data-slot="trace-collapsible-content"]')).not.toBeNull();
      expect(link.querySelector('[data-slot="trace-icon"] svg[aria-hidden="true"]')).not.toBeNull();
      expect(link.getAttribute("target"), "abre no próprio sistema").toBeNull();
    }
    expect(trigger.querySelector('[data-slot="trace-line"] > [data-slot="trace-icon"]')).not.toBeNull();
  });

  it("anuncia a resposta uma vez, no fim, sem repetir cada pedaço", async () => {
    const m = mountPanel();
    await settle();
    const spoken: string[] = [];
    const region = m.host.querySelector('[data-testid="assistant-announcement"]')!;
    const observer = new MutationObserver(() => spoken.push(region.textContent ?? ""));
    observer.observe(region, { characterData: true, childList: true, subtree: true });
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    for (const text of ["## Título\n\n**Alfa**", " `beta`", " gama"]) {
      push(`event: delta\ndata: ${JSON.stringify({ text })}`);
      await settle();
    }
    expect(spoken.filter((text) => text !== "")).toEqual([]);
    push("event: done");
    await settle();
    observer.disconnect();
    expect(spoken.filter((text) => text !== "")).toEqual(["Título\n\nAlfa beta gama"]);
  });

  it("na segunda pergunta, avisa que está pensando já durante a conferência da sessão", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    const ask = async (text: string) => {
      typeInto(textarea, text);
      flush();
      press(textarea, { key: "Enter" });
      await settle();
    };
    const region = m.host.querySelector('[data-testid="assistant-announcement"]')!;
    await ask("primeira");
    push('event: delta\ndata: {"text":"Resposta um"}');
    push("event: done");
    await settle();
    expect(region.textContent).toBe("Resposta um");
    expect(runningLine(m.host)).toBeNull();

    let release!: () => void;
    h.authGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.authStatus = 500;
    await ask("segunda");
    expect(h.turnCount).toBe(1);
    expect(runningLine(m.host)).not.toBeNull();
    release();
    await settle();
    expect(runningLine(m.host)).toBeNull();
    expect(region.textContent, "conferência que falha não repete a resposta anterior").toBe("");

    h.authGate = undefined;
    h.authStatus = 200;
    await ask("terceira");
    expect(runningLine(m.host)).not.toBeNull();
    push('event: delta\ndata: {"text":"Resposta dois"}');
    await settle();
    expect(runningLine(m.host)).toBeNull();
    push("event: done");
    await settle();
    expect(region.textContent).toBe("Resposta dois");
  });

  it("consulta aberta continua aberta enquanto a resposta chega", async () => {
    const m = mountPanel();
    await settle();
    const textarea = m.host.querySelector("textarea")!;
    typeInto(textarea, "oi");
    flush();
    press(textarea, { key: "Enter" });
    await settle();
    push('event: step\ndata: {"tool":"search","summary":"resumo-1"}');
    await settle();
    stepsTrigger(m.host).click();
    await settle();
    const trigger = innerSteps(m.host)[0]!;
    trigger.click();
    await settle();
    push('event: step\ndata: {"tool":"read_page","summary":"resumo-2"}');
    push('event: delta\ndata: {"text":"parte"}');
    await settle();
    expect(innerSteps(m.host)[0]).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(m.host.textContent).toContain("resumo-1");
  });

  it("na folha, Tab circula no painel com o assistente indisponível", async () => {
    installViewport(390);
    h.statusBody = JSON.stringify({ available: false, reason: "not_configured" });
    const m = mountPanel();
    await settle();
    const clear = m.host.querySelector<HTMLButtonElement>('button[aria-label="Clear conversation"]')!;
    const close = m.host.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    const tab = (from: HTMLElement, shiftKey: boolean) => {
      from.focus();
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      from.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const stops = () =>
      Array.from(m.host.querySelectorAll<HTMLElement>('aside button:not(:disabled), aside [tabindex="0"]')).filter(
        (element) => element.closest("[inert]") === null,
      );
    const last = stops().at(-1)!;
    expect(last.matches(":disabled")).toBe(false);
    expect(tab(last, false)).toBe(true);
    expect(document.activeElement).toBe(clear);
    expect(tab(clear, true)).toBe(true);
    expect(document.activeElement).toBe(last);
    expect(close.disabled).toBe(false);
  });

  it("pergunta pronta envia na hora, remove o botão e devolve o foco", async () => {
    const m = mountPanel();
    await settle();
    const question = buttonByText(m.host, "What has changed recently?")!;
    expect(question).toBeDefined();
    question.click();
    await settle();
    expect(JSON.parse(h.turnInit?.body as string).messages.at(-1).text).toBe(
      "What has changed recently?",
    );
    expect(buttonByText(m.host, "What has changed recently?")).toBeUndefined();
    expect(document.activeElement).toBe(m.host.querySelector("aside"));
    push("event: done");
    await settle();
    expect(document.activeElement).toBe(m.host.querySelector("textarea"));
  });

  it("fora de projeto mostra só as duas perguntas globais", async () => {
    const m = mountPanel(null);
    await settle();
    expect(buttonByText(m.host, "What does this project have in memory?")).toBeUndefined();
    expect(buttonByText(m.host, "What has changed recently?")).toBeDefined();
    expect(buttonByText(m.host, "What decisions have already been made?")).toBeDefined();
    expect(buttonByText(m.host, "Where did we stop in the last session?")).toBeUndefined();
  });

  it("perguntas prontas ficam desabilitadas sem assistente", async () => {
    h.statusBody = JSON.stringify({ available: false, reason: "not_configured" });
    const m = mountPanel();
    await settle();
    const question = buttonByText(m.host, "What has changed recently?")!;
    expect(question.disabled).toBe(true);
    question.click();
    await settle();
    expect(h.turnInit).toBeUndefined();
  });

  it("traduz perguntas e nomes de consultas para pt-BR e español", async () => {
    switchLocale("pt-BR");
    const m = mountPanel();
    await settle();
    expect(buttonByText(m.host, "O que mudou recentemente?")).toBeDefined();

    switchLocale("es");
    await settle();
    expect(buttonByText(m.host, "¿Qué ha cambiado recientemente?")).toBeDefined();
    buttonByText(m.host, "¿Qué ha cambiado recientemente?")!.click();
    await settle();
    push('event: step\ndata: {"tool":"search","summary":"resumo"}');
    await settle();
    expect(m.host.textContent).toContain("Búsqueda en la memoria");

    switchLocale("pt-BR");
    await settle();
    expect(m.host.textContent).toContain("Busca na memória");
  });
});

describe("Solid UI AI Elements no painel", () => {
  const step = (tool: string, summary = `resumo-${tool}`) =>
    push(`event: step\ndata: ${JSON.stringify({ summary, tool })}`);
  const title = (line: Element) => line.querySelector('[data-slot="trace-title"]')!.textContent;
  const drawing = (line: Element) => line.querySelector('[data-slot="trace-icon"] svg')!.innerHTML;

  it("[1] as etapas ficam numa linha só, que diz a atual e vira resumo com a contagem", async () => {
    const m = mountPanel();
    await settle();
    await askInPanel(m.host);
    step("search");
    await settle();
    const trigger = stepsTrigger(m.host);
    const line = () => trigger.querySelector<HTMLElement>('[data-slot="trace-line"]')!;
    expect(line().dataset.status).toBe("running");
    expect(title(line())).toBe("Memory search");
    expect(trigger.getAttribute("aria-expanded"), "começa fechada").toBe("false");
    const searching = drawing(line());

    trigger.click();
    await settle();
    step("read_page");
    await settle();
    expect(stepsTrigger(m.host), "a linha não é refeita").toBe(trigger);
    expect(trigger.getAttribute("aria-expanded"), "a escolha da pessoa vale").toBe("true");
    expect(title(line())).toBe("Page read");
    expect(drawing(line())).not.toBe(searching);
    expect(m.host.querySelectorAll('[data-testid="assistant-steps"]')).toHaveLength(1);
    expect(innerSteps(m.host).map(title)).toEqual(["Memory search", "Page read"]);

    push('event: delta\ndata: {"text":"parte"}');
    await settle();
    expect(line().dataset.status, "com o texto chegando, as etapas acabaram").toBeUndefined();
    expect(title(line())).toBe("Completed 2 steps");
    push("event: done");
    await settle();
    expect(line().dataset.status).toBeUndefined();
    expect(title(line())).toBe("Completed 2 steps");
    expect(line().querySelector("svg path")!.getAttribute("d")).toBe("M20 6 9 17l-5-5");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(m.host.textContent).not.toContain("resumo-search");
    innerSteps(m.host)[0]!.click();
    await settle();
    expect(m.host.textContent).toContain("resumo-search");
    expect(m.host.textContent).not.toContain("resumo-read_page");
  });

  it.each([
    ["en", "Completed 1 step"],
    ["pt-BR", "Concluiu 1 etapa"],
    ["es", "Completó 1 paso"],
  ] as const)("[1] uma etapa só, parada pela pessoa, fica no singular (%s)", async (locale, text) => {
    const m = mountPanel();
    await settle();
    await askInPanel(m.host);
    step("search");
    await settle();
    composerButton(m.host, "Stop")!.click();
    switchLocale(locale);
    await settle();
    expect(runningLine(m.host)).toBeNull();
    expect(title(stepsTrigger(m.host))).toBe(text);
  });

  it("[1] cada tipo de etapa tem o seu ícone, e a sem resumo não é botão", async () => {
    const m = mountPanel();
    await settle();
    await askInPanel(m.host);
    const tools = [
      "search",
      "read_page",
      "briefing",
      "recent",
      "sessions",
      "propose_write_page",
      "propose_operation",
      "other",
    ];
    for (const tool of tools) step(tool);
    step("search", "");
    await settle();
    stepsTrigger(m.host).click();
    await settle();
    expect(innerSteps(m.host)).toHaveLength(tools.length);
    expect(new Set(innerSteps(m.host).map(drawing)).size).toBe(tools.length);
    const lines = m.host.querySelectorAll(
      '[data-testid="assistant-steps"] [data-slot="trace-collapsible-content"] [data-slot="trace-line"]',
    );
    expect(lines).toHaveLength(tools.length + 1);
    expect(lines[lines.length - 1]!.closest("button")).toBeNull();
  });

  it("[2] pensando é uma linha em curso, que sai na primeira etapa", async () => {
    const m = mountPanel();
    await settle();
    await askInPanel(m.host);
    const thinking = () => m.host.querySelector<HTMLElement>('[data-testid="assistant-thinking"]');
    expect(title(thinking()!.querySelector('[data-slot="trace-line"][data-status="running"]')!)).toBe(
      "Thinking…",
    );
    step("search");
    await settle();
    expect(thinking()).toBeNull();
    expect(m.host.querySelectorAll('[data-slot="trace-line"][data-status="running"]')).toHaveLength(1);
  });

  it("[4] as perguntas prontas são uma fileira que rola, na ordem do teclado", async () => {
    const m = mountPanel();
    await settle();
    const row = m.host.querySelector<HTMLElement>('[data-testid="assistant-suggestions"]')!;
    for (const name of ["overflow-x-auto", "scroll-fade-x"]) expect(row.classList).toContain(name);
    expect(row.classList).not.toContain("flex-wrap");
    const pills = Array.from(row.querySelectorAll("button"));
    expect(pills).toHaveLength(4);
    for (const pill of pills) {
      expect(pill.classList).toContain("shrink-0");
      expect(pill.tabIndex).toBe(0);
      expect(pill.closest('[inert],[aria-hidden="true"]')).toBeNull();
    }
  });

  it("[4] a pergunta focada pelo teclado rola até aparecer; pelo ponteiro, não", async () => {
    const m = mountPanel();
    await settle();
    const pill = buttonByText(m.host, "What decisions have already been made?")!;
    const scrolled = vi.fn();
    pill.scrollIntoView = scrolled;
    const matches = pill.matches.bind(pill);
    let keyboard = false;
    pill.matches = ((selector: string) =>
      selector === ":focus-visible" ? keyboard : matches(selector)) as typeof pill.matches;
    pill.focus();
    expect(scrolled).not.toHaveBeenCalled();
    pill.blur();
    keyboard = true;
    pill.focus();
    expect(scrolled).toHaveBeenCalledTimes(1);
  });

  it("[4] a roda do mouse leva às últimas perguntas e, no fim, volta a ser da conversa", async () => {
    const m = mountPanel();
    await settle();
    const row = m.host.querySelector<HTMLElement>('[data-testid="assistant-suggestions"]')!;
    Object.defineProperty(row, "scrollWidth", { value: 900 });
    Object.defineProperty(row, "clientWidth", { value: 300 });
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
      row.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel({ deltaY: -100 }), "no começo, para cima é da conversa").toBe(false);
    expect(wheel({ deltaY: 400 })).toBe(true);
    expect(row.scrollLeft).toBe(400);
    expect(wheel({ deltaMode: 1, deltaY: 3 })).toBe(true);
    expect(row.scrollLeft).toBe(448);
    expect(wheel({ deltaX: 50, deltaY: 10 }), "gesto horizontal é do navegador").toBe(false);
    expect(wheel({ ctrlKey: true, deltaY: 10 }), "zoom é do navegador").toBe(false);
    expect(wheel({ deltaY: 400 })).toBe(true);
    expect(row.scrollLeft).toBe(600);
    expect(wheel({ deltaY: 100 }), "no fim, para baixo é da conversa").toBe(false);
  });

  it("[5] a conversa vazia usa as partes de Empty e some na primeira pergunta", async () => {
    const m = mountPanel();
    await settle();
    const empty = m.host.querySelector('[role="log"] [data-slot="empty"]')!;
    expect(empty.querySelector('[data-slot="empty-media"] svg')).not.toBeNull();
    expect(empty.querySelector('[data-slot="empty-title"]')!.textContent).toContain("Ask anything");
    expect(empty.querySelector('[data-slot="empty-content"] button')).not.toBeNull();
    await askInPanel(m.host);
    expect(m.host.querySelector('[data-slot="empty"]')).toBeNull();
  });

  it("[6] as ações ficam no rodapé da mensagem, no tamanho da biblioteca", async () => {
    const m = mountPanel();
    await settle();
    await askInPanel(m.host);
    push('event: answer\ndata: {"text":"Resposta","citations":[]}');
    push("event: done");
    await settle();
    const names = (role: string) => {
      const footer = m.host.querySelector(`[data-role="${role}"] [data-slot="message-footer"]`)!;
      const actions = Array.from(footer.querySelectorAll("button"));
      for (const action of actions) expect(action.dataset.size).toBe("icon-sm");
      return actions.map((action) => action.getAttribute("aria-label"));
    };
    expect(names("user")).toEqual(["Copy message", "Edit question"]);
    expect(names("assistant")).toEqual(["Copy message", "Redo answer"]);
  });

  it("[7] o erro da resposta é uma linha de erro anunciada e inteira", async () => {
    const m = mountPanel();
    await settle();
    await askInPanel(m.host);
    const message = `falhou em ${"caminho/".repeat(60)}fim`;
    push(`event: error\ndata: ${JSON.stringify({ code: "tool_error", message })}`);
    push("event: done");
    await settle();
    const alert = assistantHosts(m.host)[0]!.querySelector('[role="alert"]')!;
    const line = alert.querySelector<HTMLElement>('[data-slot="trace-line"]')!;
    expect(line.dataset.status).toBe("error");
    expect(line.querySelector('[data-slot="trace-icon"] svg')).not.toBeNull();
    const text = line.querySelector('[data-slot="trace-title"]')!;
    expect(text.textContent).toBe(message);
    expect(text.classList).not.toContain("truncate");
    expect(text.classList).toContain("wrap-anywhere");
  });
});
