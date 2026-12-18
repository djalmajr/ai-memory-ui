import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

// A-F2 (revisão A, sonda "troca de escopo"): o dado retido (heldRows etc.)
// vale só para a MESMA chave — escopo, e também a aba em messages e o
// projeto em my-sessions. Um teste por tela: monta com o projeto A, espera as
// linhas, troca a chave com a consulta do projeto B em voo (pending) e afirma
// que as linhas de A saíram (antes da correção a grade continuava montada
// com as linhas do projeto anterior — handoffs de outro projeto com
// Expirar, propostas com Aprovar/Rejeitar, sessões com Purgar/Mover).
//
// O mock de `useQuery` reproduz o contrato v5 do wrapper `~/lib/query`
// (`data` é `undefined` até o sucesso) e faz a chave ser um memo sobre a
// fábrica: props reativas recalculam a chave e o mock responde a chave nova —
// a mesma reatividade que o solid-query real dá à troca de queryKey.

type QueryAnswer = { data?: unknown; pending?: boolean };

const h = vi.hoisted(() => ({
  responder: null as null | ((queryKey: readonly unknown[]) => QueryAnswer),
}));

vi.mock("~/lib/query", async () => {
  const { createMemo } = await import("solid-js");
  return {
    useQuery: (factory: () => Record<string, unknown>) => {
      const cfg = createMemo(factory);
      const refetch = vi.fn(async () => undefined);
      const read = () => {
        const c = cfg();
        if (c.enabled === false) return { data: undefined, isError: false, isPending: false };
        const answer = h.responder?.(c.queryKey as readonly unknown[]);
        if (!answer || answer.pending) {
          return { data: undefined, isError: false, isPending: true };
        }
        return { data: answer.data, isError: false, isPending: false };
      };
      return {
        get data() {
          return read().data;
        },
        get isError() {
          return read().isError;
        },
        get isPending() {
          return read().isPending;
        },
        get isFetching() {
          return false;
        },
        refetch,
      };
    },
    useInvalidate: () => vi.fn(),
  };
});

vi.mock("~/lib/auth", () => ({
  authMe: () => ({ username: "ana" }),
  canAdminWrite: () => true,
  canMutate: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => <div />,
  Shell: (props: { children?: unknown }) => <div>{props.children as never}</div>,
}));

import { ActivityScreen } from "./activity";
import { AuditScreen } from "./audit";
import { ScopeHandoffsScreen } from "./scope-handoffs";
import { ScopeMessagesScreen } from "./scope-messages";
import { ScopePendingScreen } from "./scope-pending";
import { ScopeSessionsScreen } from "./scope-sessions";
import { MySessionsScreen } from "./my-sessions";

// jsdom não tem ResizeObserver, que a ScrollArea/grade usa.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
globalThis.IntersectionObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
} as unknown as typeof IntersectionObserver;
(Document.prototype as unknown as { elementFromPoint?: unknown }).elementFromPoint ??= function () {
  return null;
};
Element.prototype.setPointerCapture ??= function () {};
Element.prototype.releasePointerCapture ??= function () {};
Element.prototype.hasPointerCapture ??= function () {
  return false;
};
Element.prototype.getAnimations ??= function () {
  return [];
};

const tick = () => new Promise((r) => setTimeout(r, 0));

const HANDOFF_A = {
  accepted_at: null,
  accepted_by: null,
  agent: "claude-code",
  at: "2026-12-01T07:00:00Z",
  files_touched: [],
  id: "h-handoff-projA",
  owner: "user:root",
  redacted: false,
  state: "open",
  summary: "resumo handoff projeto A",
};

const SESSION_A = {
  session_id: "sessaaaaaaa00000000000000000000000000000000000000000000000000",
  agent_kind: "claude-code",
  started_at: "2026-12-01T07:00:00Z",
  ended_at: null,
  observation_count: 1,
  actor_user: "user:root",
};

const PROPOSAL_A = {
  confidence: 0.9,
  decided_at: null,
  id: "prop-projA",
  kind: "semantic",
  operation: "update",
  project_id: "pA",
  run_id: "runA",
  staged_at: 1,
  status: "pending",
  target_path: "notes/projA.md",
  title: "Proposta do projeto A",
  workspace_id: "wsA",
};

const MESSAGE_A = {
  body: "corpo A",
  created_at: "2026-12-01T07:00:00Z",
  from_agent: "claude-code",
  from_owner_user: null,
  from_project_id: "projA",
  from_workspace_id: "wsA",
  id: "msg-projA",
  state: "pending",
  subject: "Assunto do projeto A",
};

const MY_SESSION_A = {
  session_id: "sessaaaaaaa00000000000000000000000000000000000000000000000000",
  agent_kind: "claude-code",
  cwd: "/tmp/projA-cwd-marker",
  ended_at: null,
  observation_count: 1,
  actor_user: "user:root",
  started_at: "2026-12-01T07:00:00Z",
};

const PROJECT_A = {
  open_session_count: 0,
  observation_count: 1,
  page_count: 1,
  project_id: "pidA",
  project_name: "projA",
  session_count: 1,
  workspace_id: "widA",
  workspace_name: "wsA",
};

const PROJECT_B = {
  open_session_count: 0,
  observation_count: 0,
  page_count: 0,
  project_id: "pidB",
  project_name: "projB",
  session_count: 0,
  workspace_id: "widA",
  workspace_name: "wsA",
};

const text = () => document.body.textContent ?? "";

async function mount(make: () => JSX.Element): Promise<void> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  render(make, host);
  await tick();
  await tick();
}

afterEach(() => {
  document.body.innerHTML = "";
  h.responder = null;
  vi.clearAllMocks();
});

describe("A-F2: o dado retido só vale para a mesma chave", () => {
  it("scope-handoffs: trocar de projeto não mostra as linhas do projeto anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin") return { data: [] };
      if (k[0] === "api" && k[1] === "handoffs") {
        return k[3] === "projB" ? { pending: true } : { data: { handoffs: [HANDOFF_A] } };
      }
      return {};
    };
    const [project, setProject] = createSignal("projA");
    await mount(() => (
      <ScopeHandoffsScreen onQueryChange={() => {}} project={project()} workspace="wsA" />
    ));
    // Controle: a linha do projeto A está na grade (a coluna Resumo mostra o
    // resumo do handoff; a grade não renderiza o id).
    expect(text()).toContain("resumo handoff projeto A");
    setProject("projB");
    flush();
    await tick();
    await tick();
    // A consulta de B está em voo: as linhas de A não podem continuar à mostra.
    expect(text()).not.toContain("resumo handoff projeto A");
  });

  it("scope-pending: trocar de projeto não mostra as propostas do projeto anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "pending-writes") {
        return k[3] === "projB" ? { pending: true } : { data: [PROPOSAL_A] };
      }
      return {};
    };
    const [project, setProject] = createSignal("projA");
    await mount(() => (
      <ScopePendingScreen onQueryChange={() => {}} project={project()} workspace="wsA" />
    ));
    expect(text()).toContain("Proposta do projeto A");
    setProject("projB");
    flush();
    await tick();
    await tick();
    expect(text()).not.toContain("Proposta do projeto A");
  });

  it("scope-sessions: trocar de projeto não mostra as sessões do projeto anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin") return { data: [] };
      if (k[0] === "api" && k[1] === "sessions") {
        return k[3] === "projB" ? { pending: true } : { data: { sessions: [SESSION_A], total: 1 } };
      }
      return {};
    };
    const [project, setProject] = createSignal("projA");
    await mount(() => (
      <ScopeSessionsScreen onQueryChange={() => {}} project={project()} workspace="wsA" />
    ));
    expect(text()).toContain("sessaaaa");
    setProject("projB");
    flush();
    await tick();
    await tick();
    expect(text()).not.toContain("sessaaaa");
  });

  it("scope-messages: trocar de projeto não mostra as mensagens do projeto anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "messages") {
        return k[3] === "projB" ? { pending: true } : { data: [MESSAGE_A] };
      }
      return { data: [] };
    };
    const [project, setProject] = createSignal("projA");
    await mount(() => (
      <ScopeMessagesScreen onQueryChange={() => {}} onTabChange={() => {}} project={project()} workspace="wsA" />
    ));
    expect(text()).toContain("Assunto do projeto A");
    setProject("projB");
    flush();
    await tick();
    await tick();
    expect(text()).not.toContain("Assunto do projeto A");
  });

  it("scope-messages: a URL externa troca a aba e as linhas da aba anterior saem", async () => {
    // A-F2 (aba) + A-F4 (efeito do `?tab=` externo — o Voltar do navegador):
    // a prop `tab` é a fonte quando chega de fora; a troca para a outbox em
    // voo não mostra mais as linhas da inbox com os botões de enviadas.
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "messages") {
        return k[4] === "outbox" ? { pending: true } : { data: [MESSAGE_A] };
      }
      return { data: [] };
    };
    const [tab, setTab] = createSignal<"inbox" | "outbox">("inbox");
    await mount(() => (
      <ScopeMessagesScreen
        onQueryChange={() => {}}
        onTabChange={() => {}}
        project="projA"
        tab={tab()}
        workspace="wsA"
      />
    ));
    expect(text()).toContain("Assunto do projeto A");
    setTab("outbox");
    flush();
    await tick();
    await tick();
    // A aba nova está em voo: as linhas da inbox saíram (o dado retido era da
    // chave inbox e não vale para a chave outbox).
    expect(text()).not.toContain("Assunto do projeto A");
  });

  it("my-sessions: trocar o projeto do seletor não mostra as sessões do projeto anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "management" && k[1] === "projects") return { data: [PROJECT_A, PROJECT_B] };
      if (k[0] === "management" && k[1] === "sessions") {
        return k[2]?.includes("pidB") ? { pending: true } : { data: { sessions: [MY_SESSION_A], total: 1 } };
      }
      return {};
    };
    await mount(() => <MySessionsScreen onQueryChange={() => {}} />);
    expect(text()).toContain("/tmp/projA-cwd-marker");
    // O seletor de projeto (combobox `my-sessions-project`) escolhe o projeto
    // B: a consulta nova fica em voo e a linha de A não pode continuar à mostra.
    document.getElementById("my-sessions-project")?.click();
    await tick();
    const option = document.getElementById("my-sessions-project-option-1");
    expect(option, "a opção do projeto B existe no seletor").not.toBeNull();
    option?.click();
    flush();
    await tick();
    await tick();
    expect(text()).not.toContain("/tmp/projA-cwd-marker");
  });

  // F7 (rodada 2): o mesmo { key, rows } vale para as telas que a rodada 1
  // não varreu — audit (escopo aplicado) e activity (período). Antes da
  // correção, aplicar outro escopo/trocar o período mostrava os dados do
  // estado anterior sob o filtro novo até a resposta chegar.

  const FINDING_A = {
    check: "stale-cwd",
    confidence: "high",
    cwd: "/tmp/projA",
    entity_id: "ent-a",
    entity_kind: "page",
    landed_project: "projA",
    landed_workspace: "wsA",
  };

  const CLIENT_A = { client: "cli-a", reads: 3, writes: 1 };

  /** Valor nativo + evento de input (o caminho do jsdom para campos Solid). */
  function fillInput(input: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("audit: aplicar outro escopo não mostra os achados do escopo anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "audit-contamination") {
        if (k[2] === "wsB" && k[3] === "projB") return { pending: true };
        if (k[2] === "" && k[3] === "") {
          return { data: { findings: [FINDING_A], summary: { sessions_misbucketed: 1 } } };
        }
        return { data: { findings: [], summary: { sessions_misbucketed: 0 } } };
      }
      return { data: [] };
    };
    await mount(() => <AuditScreen />);
    expect(text()).toContain("ent-a");

    // O filtro de escopo (popover): wsB/projB + Aplicar — a consulta do novo
    // escopo fica em voo.
    const trigger = Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Scope"),
    );
    expect(trigger, "gatilho do filtro de escopo").toBeTruthy();
    trigger!.click();
    await flush();
    const popover = document.querySelector('[data-slot="popover-content"]');
    expect(popover, "popover do filtro").toBeTruthy();
    const inputs = popover!.querySelectorAll<HTMLInputElement>("input");
    expect(inputs.length).toBeGreaterThanOrEqual(2);
    fillInput(inputs[0]!, "wsB");
    fillInput(inputs[1]!, "projB");
    // O `applyScope` lê os sinais `workspace()`/`project()` — a escrita do
    // input é escalonada (Solid 2): sem o flush, o Apply leria o valor vazio
    // e cairia no estado parcial.
    await flush();
    const apply = Array.from(popover!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Apply",
    );
    expect(apply, "botão Aplicar").toBeTruthy();
    apply!.click();
    await flush();

    // A consulta do escopo novo está em voo: os achados do escopo anterior
    // saíram (a retenção keyed não os mostra sob o filtro novo).
    expect(text()).not.toContain("ent-a");
  });

  it("activity: trocar o Período não mostra as linhas do período anterior", async () => {
    h.responder = (key) => {
      const k = key.map(String);
      if (k[0] === "admin" && k[1] === "activity-by-client") {
        return k[2] === "7" ? { data: [CLIENT_A] } : { pending: true };
      }
      return { data: [] };
    };
    await mount(() => <ActivityScreen onQueryChange={() => {}} />);
    expect(text()).toContain("cli-a");

    // O controle da barra que muda a queryKey (período).
    const trigger = Array.from(
      document.querySelectorAll('[role="toolbar"] button'),
    ).find((b) => b.textContent?.includes("Period")) as HTMLButtonElement | undefined;
    expect(trigger, "gatilho do Período").toBeTruthy();
    trigger!.click();
    await flush();
    const popover = document.querySelector('[data-slot="popover-content"]');
    expect(popover, "popover do Período").toBeTruthy();
    const option = Array.from(popover!.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "30 days",
    );
    expect(option, "opção 30 dias").toBeTruthy();
    option!.click();
    await flush();

    // A consulta do período novo está em voo: as linhas do período anterior
    // saíram (a retenção keyed não as mostra sob o período novo).
    expect(text()).not.toContain("cli-a");
  });
});