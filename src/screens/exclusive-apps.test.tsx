import { render } from "@solidjs/web";
import type { JSX } from "@solidjs/web";
import { afterEach, describe, expect, it, vi } from "vitest";

// Revisão F4 (P3): as aplicações do `exclusive` que nenhum teste distinguia
// (o review listou 27 das 32 sem teste de duplo clique no mesmo tick). Este
// arquivo cobre as telas de NÍVEL DE SERVIDOR:
//
// - `server-ops.tsx`: runBackup, runCommit, runReorg (fluxo `Promise.resolve`
//   — caso "segundo clique não lança"), runExport;
// - `audit.tsx`: runLint, runCurator;
// - `compact-job.tsx`: confirm (o card de compact dentro de ServerOps fica
//   real aqui; o poll de mount só consulta o status stubado).
//
// Os fluxos com `Promise.resolve(run()).then(...)` ganham a asserção de que
// o segundo clique no mesmo tick NÃO lança: sem o wrapper, a chamada
// ignorada devolve `undefined` e `.then` estoura `TypeError` dentro do
// listener (mutante do review: retirar o wrapper). O erro de listener não
// tratado vira evento `error` na window, capturado abaixo.
//
// Padrão de `server-ops.test.tsx` (mock da borda de rede/identidade; a
// cadeia query→botão→trava é a de produção).

const h = vi.hoisted(() => ({
  backup: vi.fn(async () => ({ blob: new Blob(["x"]), filename: "backup.tar.gz" })),
  checkpoints: vi.fn(async () => []),
  commit: vi.fn(async () => ({ committed: true as const, oid: "abc1234" })),
  exportOkf: vi.fn(async () => ({ blob: new Blob(["x"]), filename: "export.tar.gz" })),
  reorg: vi.fn(async () => ({ moved: 0 })),
  compact: vi.fn(async () => ({
    kind: "report" as const,
    report: { bytes_after: 1, bytes_before: 2, bytes_reclaimed: 1 },
  })),
  compactStatus: vi.fn(async () => undefined),
  status: vi.fn(async () => ({ storage: null })),
  lint: vi.fn(async () => ({
    findings: [],
    generated_at: "2026-12-17T10:00:00Z",
    project: "scratch",
    summary: "",
    workspace: "default",
  })),
  curator: vi.fn(async () => ({
    findings: [],
    generated_at: "2026-12-17T10:00:00Z",
    project: "scratch",
    summary: "",
    workspace: "default",
  })),
}));

vi.mock("~/lib/admin-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/lib/admin-api")>();
  return {
    ...actual,
    adminBackup: h.backup,
    adminCheckpoints: h.checkpoints,
    adminCommit: h.commit,
    adminCurator: h.curator,
    adminExportOkf: h.exportOkf,
    adminLint: h.lint,
    adminReorg: h.reorg,
    adminCompact: h.compact,
    adminCompactStatus: h.compactStatus,
    adminStatus: h.status,
  };
});

vi.mock("~/lib/query", () => ({
  useQuery: (factory: () => { queryKey: unknown[] }) => {
    const cfg = factory();
    const key = (cfg.queryKey ?? []) as unknown[];
    const base = {
      error: null,
      isError: false,
      isPending: false,
      refetch: vi.fn(async () => undefined),
    };
    if (key[0] === "admin" && key[1] === "projects") {
      // Catálogo do Select de export e do popover de relatórios do audit.
      return { ...base, data: ["alpha", "beta"].map((name) => ({ project_name: name, workspace_name: "default" })) };
    }
    return { ...base, data: [] };
  },
}));

vi.mock("~/lib/auth", () => ({
  canAdminWrite: () => true,
  isAdminTier: () => true,
  tier: () => "root",
}));

vi.mock("~/components/shell", () => ({
  ScopeBreadcrumb: () => null,
  Shell: (props: { children?: JSX.Element }) => <div>{props.children}</div>,
}));

import { AuditScreen } from "./audit";
import { CompactCard } from "./compact-job";
import { ServerOpsScreen } from "./server-ops";

// jsdom não tem ResizeObserver (ScrollArea da grade) nem
// URL.createObjectURL (saveBlob do backup/export).
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
if (typeof URL.createObjectURL !== "function") {
  URL.createObjectURL = () => "blob:fake";
  URL.revokeObjectURL = () => undefined;
}

const tick = () => new Promise((r) => setTimeout(r, 0));

async function flush(times = 8): Promise<void> {
  for (let i = 0; i < times; i += 1) await tick();
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

// Captura erros de listener não tratados (o `TypeError: undefined.then` do
// mutante sem `Promise.resolve` chega aqui como evento `error` na window).
function captureWindowErrors(): { errors: unknown[]; stop: () => void } {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error ?? event.message);
  };
  window.addEventListener("error", onError);
  return { errors, stop: () => window.removeEventListener("error", onError) };
}

function buttonIn(cardTitle: string, text: string): HTMLButtonElement {
  const heading = Array.from(document.querySelectorAll("h2")).find(
    (el) => el.textContent?.trim() === cardTitle,
  );
  if (!heading) throw new Error(`cartão não encontrado: ${cardTitle}`);
  const section = heading.closest("section");
  if (!section) throw new Error(`seção do cartão ${cardTitle}`);
  const btn = Array.from(section.querySelectorAll("button")).find(
    (b) => (b.textContent ?? "").trim() === text,
  );
  if (!btn) throw new Error(`botão ${text} não encontrado no cartão ${cardTitle}`);
  return btn;
}

function renderInto(make: () => JSX.Element): () => void {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(make, host);
  return dispose;
}

describe("server-ops: duplo clique no mesmo tick (revisão F4)", () => {
  it("backup roda uma vez só", async () => {
    const dispose = renderInto(() => <ServerOpsScreen />);
    await flush();
    const run = buttonIn("Backup", "Run");
    run.click();
    run.click();
    await flush();
    expect(h.backup, "o backup é único").toHaveBeenCalledTimes(1);
    dispose();
  });

  it("commit roda uma vez só", async () => {
    const dispose = renderInto(() => <ServerOpsScreen />);
    await flush();
    const heading = Array.from(document.querySelectorAll("h2")).find(
      (el) => el.textContent?.trim() === "Commit",
    )!;
    const section = heading.closest("section")!;
    const input = section.querySelector<HTMLInputElement>("input")!;
    input.value = "mensagem de commit";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    const run = buttonIn("Commit", "Run");
    run.click();
    run.click();
    await flush();
    expect(h.commit, "o commit é único").toHaveBeenCalledTimes(1);
    expect(h.commit).toHaveBeenCalledWith("mensagem de commit");
    dispose();
  });

  it("reorg (Promise.resolve): duplo clique no confirm — API única e segundo clique não lança", async () => {
    const errors = captureWindowErrors();
    const dispose = renderInto(() => <ServerOpsScreen />);
    await flush();

    // Com o Dry-run ligado (padrão) o Run direto não abre diálogo; desliga
    // para exercitar o fluxo do ConfirmDialog (`Promise.resolve(runReorg())`).
    const checkbox = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')).find(
      (input) => input.closest("section")?.querySelector("h2")?.textContent?.trim() === "Reorg",
    );
    expect(checkbox, "checkbox de dry-run do reorg").toBeDefined();
    checkbox!.click();
    await flush();

    const run = buttonIn("Reorg", "Run");
    run.click();
    await flush();
    const dlg = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dlg, "diálogo de confirmação do reorg").not.toBeNull();
    const confirm = Array.from(dlg!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Run" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do diálogo").toBeDefined();

    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.reorg, "o reorg é único").toHaveBeenCalledTimes(1);
    expect(h.reorg).toHaveBeenCalledWith(false);
    expect(errors.errors, "o segundo clique não lança (wrapper Promise.resolve)").toEqual([]);
    errors.stop();
    dispose();
  });

  it("export OKF roda uma vez só", async () => {
    const dispose = renderInto(() => <ServerOpsScreen />);
    await flush();
    const heading = Array.from(document.querySelectorAll("h2")).find(
      (el) => el.textContent?.trim() === "Export OKF",
    );
    const section = heading?.closest("section");
    expect(section, "cartão Export OKF").toBeTruthy();

    // O alvo é um Select (listbox): abre o trigger e escolhe a opção.
    const trigger = section!.querySelector<HTMLElement>('[aria-haspopup="listbox"]');
    expect(trigger, "trigger do Select de export").toBeDefined();
    trigger!.click();
    await flush();
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="option"]')).find(
      (el) => el.textContent?.includes("default / alpha"),
    );
    expect(option, "opção default / alpha").toBeDefined();
    option!.click();
    await flush();

    const run = Array.from(section!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Run",
    );
    expect(run, "botão Run do export").toBeDefined();
    expect(run!.disabled, "Run habilita com o projeto escolhido").toBe(false);
    run!.click();
    run!.click();
    await flush();
    expect(h.exportOkf, "o export é único").toHaveBeenCalledTimes(1);
    expect(h.exportOkf).toHaveBeenCalledWith({ project: "alpha", workspace: "default" });
    dispose();
  });
});

describe("audit: duplo clique no mesmo tick (revisão F4)", () => {
  async function openReportsPopover(): Promise<() => void> {
    const dispose = renderInto(() => <AuditScreen />);
    await flush();
    // Os botões Run lint/Run curator vivem no popover do gatilho "Report"
    // (a aba fica oculta, mas os painéis são sempre montados).
    const tab = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="tab"]')).find(
      (el) => el.textContent?.trim() === "On-demand reports",
    );
    expect(tab, "aba On-demand reports").toBeDefined();
    tab!.click();
    await flush();
    const trigger = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Report",
    );
    expect(trigger, "gatilho Report do popover").toBeDefined();
    trigger!.click();
    await flush();
    return dispose;
  }

  it("lint roda uma vez só", async () => {
    const dispose = await openReportsPopover();
    const run = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Run lint",
    );
    expect(run, "botão Run lint").toBeDefined();
    run!.click();
    run!.click();
    await flush();
    expect(h.lint, "o lint é único").toHaveBeenCalledTimes(1);
    dispose();
  });

  it("curator roda uma vez só", async () => {
    const dispose = await openReportsPopover();
    const run = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Run curator",
    );
    expect(run, "botão Run curator").toBeDefined();
    run!.click();
    run!.click();
    await flush();
    expect(h.curator, "o curator é único").toHaveBeenCalledTimes(1);
    dispose();
  });
});

describe("compact-job: duplo clique no confirm (revisão F4)", () => {
  it("o POST de compact é único", async () => {
    const dispose = renderInto(() => <CompactCard />);
    await flush();
    const open = Array.from(document.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Run",
    );
    expect(open, "botão que abre o diálogo de compact").toBeDefined();
    open!.click();
    await flush();

    const dlg = document.querySelector<HTMLElement>('[role="dialog"]');
    expect(dlg, "diálogo de compact aberto").not.toBeNull();
    const confirm = Array.from(dlg!.querySelectorAll("button")).find(
      (b) => (b.textContent ?? "").trim() === "Take the exclusive lock" && !b.disabled,
    );
    expect(confirm, "botão de confirmar do compact").toBeDefined();
    confirm!.click();
    confirm!.click();
    await flush();

    expect(h.compact, "o POST de compact é único").toHaveBeenCalledTimes(1);
    dispose();
  });
});

describe("rolagem do relatório do lint", () => {
  it("o de outro projeto começa do topo; escolher o projeto ou refazer o mesmo não mexe", async () => {
    let run = 0;
    h.lint.mockImplementation((async () => {
      run += 1;
      const findings = Array.from({ length: 40 }, (_, i) => ({
        detail: null,
        kind: "k",
        message: `r${run}-${i}`,
        pages: [],
        severity: "low",
      }));
      return { findings };
    }) as never);
    const dispose = renderInto(() => <AuditScreen />);
    await flush();
    const named = (selector: string, text: string) =>
      Array.from(document.querySelectorAll<HTMLElement>(selector)).find(
        (el) => el.textContent?.trim() === text,
      )!;
    const openForm = async () => {
      if (named("button", "Run lint")) return;
      named("button", "Report").click();
      await flush();
    };
    const lint = async () => {
      await openForm();
      named("button", "Run lint").click();
      await flush();
      expect(document.body.textContent).toContain(`r${run}-0`);
    };
    const viewport = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[data-slot="data-grid-frame"]'))
        .find((frame) => frame.textContent!.includes(`r${run}-0`))!
        .querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;

    named('[role="tab"]', "On-demand reports").click();
    await flush();
    await lint();
    viewport().scrollTop = 120;
    await lint();
    expect(viewport().scrollTop, "mesmo projeto").toBe(120);

    await openForm();
    const box = Array.from(document.querySelectorAll<HTMLElement>('[role="combobox"], select')).at(-1)!;
    if (box instanceof HTMLSelectElement) {
      box.value = "beta";
      box.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      box.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
      box.click();
      await flush();
      const option = named('[role="option"]', "beta");
      option.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
      option.click();
    }
    await flush();
    expect(viewport().scrollTop, "só escolhido").toBe(120);
    await lint();
    expect((h.lint.mock.calls as unknown[][]).at(-1)![0]).toEqual({
      project: "beta",
      workspace: "default",
    });
    expect(viewport().scrollTop, "outro projeto").toBe(0);
    dispose();
  });
});
