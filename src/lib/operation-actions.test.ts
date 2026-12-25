import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  adminApprovePendingWrite,
  adminCommit,
  adminCompact,
  adminEmbed,
  adminForgetSweep,
  adminLint,
  adminRejectPendingWrite,
  adminReorg,
} from "~/lib/admin-api";
import type { AssistantOperationProposal } from "~/lib/assistant-api";
import { buildRequest, parseCatalog } from "~/lib/assistant-operations";
import { CATALOG } from "~/lib/assistant-operations.testkit";
import { runOperation as send } from "~/lib/operation-actions";

const catalog = parseCatalog(CATALOG);

/** O caminho do cartão: a entrada do catálogo, o pedido e o envio. */
function runOperation(proposal: AssistantOperationProposal, dryRun = false, signal?: AbortSignal) {
  const operation = catalog.find(({ id }) => id === proposal.operation)!;
  return send(operation.id, buildRequest(operation, proposal, dryRun)!, signal);
}

const scope = { workspace: "default", project: "scratch" };
const path = "notes/x.md";

const proposals = {
  commit: {
    id: "op-commit",
    action: "operation",
    operation: "commit",
    summary: "commit",
    target: {},
    body: { message: "update pages" },
    preview: false,
  },
  reorg: {
    id: "op-reorg",
    action: "operation",
    operation: "reorg",
    summary: "reorg",
    target: {},
    body: { dry_run: false },
    preview: true,
  },
  lint: {
    id: "op-lint",
    action: "operation",
    operation: "lint",
    summary: "lint",
    target: scope,
    body: { ...scope, dry_run: false, no_llm: true },
    preview: true,
  },
  embed: {
    id: "op-embed",
    action: "operation",
    operation: "embed",
    summary: "embed",
    target: scope,
    body: { ...scope, reembed: true, dry_run: false, all_projects: true },
    preview: true,
  },
  forget_sweep: {
    id: "op-sweep",
    action: "operation",
    operation: "forget_sweep",
    summary: "sweep",
    target: scope,
    body: { ...scope, dry_run: false },
    preview: true,
  },
  compact: {
    id: "op-compact",
    action: "operation",
    operation: "compact",
    summary: "compact",
    target: {},
    body: { confirm: true, background: true },
    preview: false,
  },
  approve_pending: {
    id: "op-approve",
    action: "operation",
    operation: "approve_pending",
    summary: "approve",
    target: { ...scope, path },
    body: { ...scope, id: "pending/1" },
    preview: false,
  },
  reject_pending: {
    id: "op-reject",
    action: "operation",
    operation: "reject_pending",
    summary: "reject",
    target: { ...scope, path },
    body: { ...scope, id: "pending/1", reason: "not safe" },
    preview: false,
  },
} satisfies Record<string, AssistantOperationProposal>;

type Case = {
  proposal: AssistantOperationProposal;
  url: string;
  body?: unknown;
  response: unknown;
  status?: number;
};

const cases: Case[] = [
  {
    proposal: proposals.commit,
    url: "/admin/commit",
    body: { message: "update pages" },
    response: { committed: true, oid: "abc123" },
  },
  {
    proposal: proposals.reorg,
    url: "/admin/reorg",
    body: { dry_run: false },
    response: { dry_run: false, summary: { sessions_moved: 2 } },
  },
  {
    proposal: proposals.lint,
    url: "/admin/lint",
    body: { ...scope, dry_run: false, no_llm: true },
    response: { findings: [] },
  },
  {
    proposal: proposals.embed,
    url: "/admin/embed",
    body: { ...scope, reembed: true, dry_run: false, all_projects: true },
    response: {
      embedded: 1,
      skipped: 2,
      failed: 0,
      would_embed: 3,
      provider: "p",
      model: "m",
      dim: 4,
    },
  },
  {
    proposal: proposals.forget_sweep,
    url: "/admin/forget-sweep",
    body: { ...scope, dry_run: false },
    response: {
      dry_run: false,
      candidates_evaluated: 4,
      evicted: [],
      expired: [],
      hard_deleted: 1,
    },
  },
  {
    proposal: proposals.compact,
    url: "/admin/compact",
    body: { confirm: true, background: true },
    response: { bytes_before: 100, bytes_after: 80, bytes_reclaimed: 20 },
  },
  {
    proposal: proposals.approve_pending,
    url: "/admin/pending-writes/pending%2F1/approve?workspace=default&project=scratch",
    response: { status: "approved", page_id: "page-1" },
  },
  {
    proposal: proposals.reject_pending,
    url: "/admin/pending-writes/pending%2F1/reject?workspace=default&project=scratch",
    body: { reason: "not safe" },
    response: { status: "rejected" },
  },
];

let current: Case;
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    return new Response(JSON.stringify(current.response), {
      status: current.status ?? 200,
      headers: { "Content-Type": "application/json" },
    });
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** O que o cartão chamava antes do catálogo: os mesmos auxiliares das telas. */
const before: Record<keyof typeof proposals, (dryRun: boolean) => Promise<unknown>> = {
  commit: () => adminCommit("update pages"),
  reorg: (dryRun) => adminReorg(dryRun),
  lint: (dryRun) => adminLint(scope, { dry_run: dryRun, no_llm: true }),
  embed: (dryRun) => adminEmbed(scope, { reembed: true, dry_run: dryRun, all_projects: true }),
  forget_sweep: (dryRun) => adminForgetSweep(scope, dryRun),
  compact: () => adminCompact(),
  approve_pending: () => adminApprovePendingWrite(scope, "pending/1"),
  reject_pending: () => adminRejectPendingWrite(scope, "pending/1", "not safe"),
};

describe("the request of each operation is the one the card sent before the catalog", () => {
  for (const item of cases) {
    const { operation, preview } = item.proposal;
    for (const dryRun of preview ? [false, true] : [false]) {
      it(`${operation}${dryRun ? " preview" : ""}: same address, method, headers and body text`, async () => {
        current = item;
        await before[operation as keyof typeof before](dryRun);
        await runOperation(item.proposal, dryRun);
        const [old, now] = fetchMock.mock.calls;
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(now).toEqual(old);
      });
    }
  }
});

describe("operation-actions contract map", () => {
  for (const item of cases) {
    it(`uses the fixed route and fields for ${item.proposal.operation}`, async () => {
      current = item;
      await runOperation(item.proposal);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0]!;
      expect(url).toBe(item.url);
      expect(init?.method).toBe("POST");
      if (item.body === undefined) expect(init?.body).toBeUndefined();
      else expect(JSON.parse(String(init?.body))).toEqual(item.body);
    });
  }

  for (const operation of ["reorg", "lint", "embed", "forget_sweep"] as const) {
    it(`sends dry_run=true for the ${operation} preview`, async () => {
      const item = cases.find((candidate) => candidate.proposal.operation === operation)!;
      current = { ...item, response: item.response };
      await runOperation(item.proposal, true);
      const [, init] = fetchMock.mock.calls[0]!;
      expect(JSON.parse(String(init?.body))).toEqual({
        ...(item.body as Record<string, unknown>),
        dry_run: true,
      });
    });
  }

  it("follows a 202 compact job until its report", async () => {
    vi.useFakeTimers();
    const running = {
      job_id: "job-1",
      state: "running",
      started_at: null,
      finished_at: null,
      elapsed_ms: null,
      database_bytes_at_start: 100,
      reclaimable_bytes_at_start: 20,
      previous_duration_ms: null,
      report: null,
      error: null,
    };
    const report = { bytes_before: 100, bytes_after: 80, bytes_reclaimed: 20 };
    const succeeded = { ...running, state: "succeeded", report };
    let statusCalls = 0;
    fetchMock.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Response(JSON.stringify(running), { status: 202 });
      }
      statusCalls += 1;
      return new Response(JSON.stringify(statusCalls === 1 ? running : succeeded), { status: 200 });
    });
    const pending = runOperation(proposals.compact);
    try {
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(3_000);
      await vi.advanceTimersByTimeAsync(3_000);
      await expect(pending).resolves.toEqual({ operation: "compact", value: report });
      expect(statusCalls).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops compact polling when the abort signal fires", async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const running = {
      job_id: "job-1",
      state: "running",
      started_at: null,
      finished_at: null,
      elapsed_ms: null,
      database_bytes_at_start: 100,
      reclaimable_bytes_at_start: 20,
      previous_duration_ms: null,
      report: null,
      error: null,
    };
    const report = { bytes_before: 100, bytes_after: 80, bytes_reclaimed: 20 };
    const succeeded = { ...running, state: "succeeded", report };
    let statusCalls = 0;
    fetchMock.mockImplementation(async (_input: unknown, init?: RequestInit) => {
      if (init?.method === "POST") {
        return new Response(JSON.stringify(running), { status: 202 });
      }
      statusCalls += 1;
      return new Response(JSON.stringify(succeeded), { status: 200 });
    });
    const pending = runOperation(proposals.compact, false, controller.signal);
    const observed = pending.catch(() => undefined);
    try {
      await vi.advanceTimersByTimeAsync(0);
      controller.abort();
      await vi.advanceTimersByTimeAsync(7_000);
      expect(statusCalls).toBe(0);
    } finally {
      await observed;
      vi.useRealTimers();
    }
  });
});
