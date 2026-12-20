import { ApiError } from "~/lib/api";
import {
  adminApprovePendingWrite,
  adminCompact,
  adminCompactStatus,
  adminCommit,
  adminEmbed,
  adminForgetSweep,
  adminLint,
  adminRejectPendingWrite,
  adminReorg,
  createCompactPoll,
  pollFailed,
  pollJobDecided,
  pollRequested,
  pollStarted,
  pollSucceeded,
  type CompactJobStatus,
  type CompactReport,
} from "~/lib/admin-api";
import type {
  CommitResult,
  DecisionOutcome,
  EmbedReport,
  LintReport,
  SweepReport,
} from "~/lib/admin-types";
import type { AssistantOperationProposal } from "~/lib/assistant-api";

export type OperationResult =
  | { operation: "commit"; value: CommitResult }
  | { operation: "reorg"; value: unknown }
  | { operation: "lint"; value: LintReport }
  | { operation: "embed"; value: EmbedReport }
  | { operation: "forget_sweep"; value: SweepReport }
  | { operation: "compact"; value: CompactReport }
  | { operation: "approve_pending"; value: DecisionOutcome }
  | { operation: "reject_pending"; value: DecisionOutcome };

const COMPACT_POLL_MS = 3_000;

function scope(workspace: string, project: string) {
  return { workspace, project };
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
}

function waitForPoll(milliseconds: number, signal: AbortSignal | undefined): Promise<void> {
  if (!signal) return new Promise((resolve) => setTimeout(resolve, milliseconds));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", aborted);
      resolve();
    }, milliseconds);
    const aborted = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", aborted, { once: true });
  });
}

/**
 * Starts the existing background compact job and follows it with the same
 * polling state machine used by the admin compact screen. The network helpers
 * stay in admin-api; this module only connects their results to the proposal.
 */
async function runCompact(signal: AbortSignal | undefined): Promise<CompactReport> {
  const start = await adminCompact();
  throwIfAborted(signal);
  if (start.kind === "report") return start.report;
  if (start.kind === "timeout") {
    throw new ApiError(start.status, `compact ${start.status}`);
  }

  let machine = pollJobDecided(createCompactPoll(), start.job);
  for (;;) {
    await waitForPoll(COMPACT_POLL_MS, signal);
    throwIfAborted(signal);
    const requested = pollRequested(machine);
    machine = requested.state;
    if (!requested.run) continue;
    const started = pollStarted(machine);
    machine = started.state;

    let received: CompactJobStatus | null;
    try {
      received = await adminCompactStatus();
    } catch (error) {
      throwIfAborted(signal);
      const settled = pollFailed(machine, started.token);
      machine = settled.state;
      if (!settled.apply) continue;
      if (!settled.next) throw error;
      continue;
    }
    throwIfAborted(signal);
    const settled = pollSucceeded(machine, started.token, received);
    machine = settled.state;
    if (!settled.apply) continue;
    if (received?.state === "succeeded") {
      if (!received.report) throw new Error("compact job finished without a report");
      return received.report;
    }
    if (received?.state === "failed") {
      throw new Error(received.error ?? "compact job failed");
    }
    if (!settled.next) throw new Error("compact job status is unavailable");
  }
}

/** Executes one validated proposal through the existing admin-api helper. */
export async function runOperation(
  proposal: AssistantOperationProposal,
  dryRun = false,
  signal?: AbortSignal,
): Promise<OperationResult> {
  switch (proposal.operation) {
    case "commit":
      return { operation: "commit", value: await adminCommit(proposal.body.message) };
    case "reorg":
      return { operation: "reorg", value: await adminReorg(dryRun) };
    case "lint":
      return {
        operation: "lint",
        value: await adminLint(scope(proposal.body.workspace, proposal.body.project), {
          dry_run: dryRun,
          no_llm: proposal.body.no_llm,
        }),
      };
    case "embed":
      return {
        operation: "embed",
        value: await adminEmbed(scope(proposal.body.workspace, proposal.body.project), {
          reembed: proposal.body.reembed,
          dry_run: dryRun,
          all_projects: proposal.body.all_projects,
        }),
      };
    case "forget_sweep":
      return {
        operation: "forget_sweep",
        value: await adminForgetSweep(
          scope(proposal.body.workspace, proposal.body.project),
          dryRun,
        ),
      };
    case "compact":
      return { operation: "compact", value: await runCompact(signal) };
    case "approve_pending":
      return {
        operation: "approve_pending",
        value: await adminApprovePendingWrite(
          scope(proposal.body.workspace, proposal.body.project),
          proposal.body.id,
        ),
      };
    case "reject_pending":
      return {
        operation: "reject_pending",
        value: await adminRejectPendingWrite(
          scope(proposal.body.workspace, proposal.body.project),
          proposal.body.id,
          proposal.body.reason,
        ),
      };
  }
}
