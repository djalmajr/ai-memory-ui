import { useInvalidate, useQuery } from "~/lib/query";
import type { JSX } from "@solidjs/web";
import { For, Show, createSignal } from "solid-js";

import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { ConfirmDialog } from "~/components/confirm-dialog";
import { Select } from "~/components/select";
import { ScopeBreadcrumb, Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { StatCell, StatStrip } from "~/components/stat-strip";
import { EmptyState } from "~/components/ui-bits";
import { EngineError } from "~/components/engine-error";
import {
  adminAutoImprove,
  adminEmbed,
  adminForgetSweep,
  adminLint,
  adminPendingWrites,
} from "~/lib/admin-api";
import type { EmbedReport, LintReport, SweepReport } from "~/lib/admin-types";
import { engineErrorText } from "~/lib/engine-errors";
import { canAdminWrite, isAdminTier, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import { listSessions } from "~/lib/scope-api";
import * as m from "~/paraglide/messages";

// Operações de projeto (C6).
// Lint/embed/forget-sweep/auto-improve defaultam workspace="default" e
// project="scratch" no serde do engine. Esta tela **sempre** manda o escopo
// da rota — nunca confiar nesses defaults (um clique lintaria o scratch).
//
// Auto-improve: `session_id` é o único extra obrigatório. `dry_run`/`stage`/
// `mode` foram removidos: qualquer `Some` (inclusive `false`) devolve 422.

interface AutoImproveStageResponse {
  run_id: string;
  approval_required: boolean;
  approval_policy: string;
  session_id: string;
  summary: string;
  warnings: string[];
  rejected_candidates_count: number;
  proposals: { id: string; sidecar_path: string; status: string; page_id: string | null }[];
  skipped: { target_path: string; reason: string }[];
}

export function ScopeOpsScreen(props: { workspace: string; project: string }) {
  const scope = () => ({ workspace: props.workspace, project: props.project });
  // Escritas que mudam o wiki/fila do escopo invalidam as chaves afetadas —
  // a lista vizinha recarrega na próxima montagem em vez de esperar o
  // `staleTime` de 15 s. Só as chaves do que a escrita mudou.
  const invalidate = useInvalidate();
  const pagesKey = ["pages", props.workspace, props.project] as const;
  const [sessionId, setSessionId] = createSignal("");
  const [lintDry, setLintDry] = createSignal(true);
  const [noLlm, setNoLlm] = createSignal(false);
  const [embedDry, setEmbedDry] = createSignal(true);
  const [reembed, setReembed] = createSignal(false);
  const [allProjects, setAllProjects] = createSignal(false);
  const [sweepDry, setSweepDry] = createSignal(true);
  const [sweepOpen, setSweepOpen] = createSignal(false);

  const lint = createOp<LintReport>();
  const embed = createOp<EmbedReport>();
  const sweep = createOp<SweepReport>();
  const improve = createOp<AutoImproveStageResponse>();

  const pending$ = useQuery(() => ({
    enabled: isAdminTier(tier()),
    queryFn: () => adminPendingWrites(scope(), { status: "pending", limit: 200 }),
    queryKey: ["admin", "pending-writes", props.workspace, props.project, "pending", 200],
  }));

  const sessions$ = useQuery(() => ({
    enabled: isAdminTier(tier()),
    queryFn: () =>
      listSessions(props.workspace, props.project, { include_open: true, limit: 100 }),
    queryKey: ["api", "sessions", props.workspace, props.project, true, 100, 0],
  }));

  const runLint = () =>
    lint.run(() => adminLint(scope(), { dry_run: lintDry(), no_llm: noLlm() }));
  const runEmbed = () =>
    embed.run(() =>
      adminEmbed(scope(), {
        all_projects: allProjects(),
        dry_run: embedDry(),
        reembed: reembed(),
      }),
    );
  const runSweep = () =>
    sweep.run(async () => {
      const report = await adminForgetSweep(scope(), sweepDry());
      // Sweep real apaga páginas: a lista da Wiki do escopo recarrega na
      // próxima montagem (dry-run não muda estado e não invalida).
      if (!sweepDry()) invalidate(pagesKey);
      return report;
    });
  const runImprove = () => {
    const id = sessionId();
    if (!id) return;
    return improve.run(async () => {
      const report = (await adminAutoImprove(scope(), id)) as AutoImproveStageResponse;
      // Auto-improve pode estagiar propostas: a fila pendente (badge e tela)
      // recarrega na próxima montagem.
      invalidate(["admin", "pending-writes", props.workspace, props.project]);
      return report;
    });
  };

  return (
    <Shell
      description={<span>{t(() => m.scope_ops_subtitle())}</span>}
      level="scope"
      scope={scope()}
      pendingCount={pending$.data?.length}
      heading={<ScopeBreadcrumb scope={scope()} screen={t(() => m.nav_ops())} />}
      screen={t(() => m.nav_ops())}
    >
      <Show
        when={isAdminTier(tier())}
        fallback={
          <EmptyState title={t(() => m.state_empty_title())} body={t(() => m.ops_admin_only())} />
        }
      >
        <section class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
          <div class="min-w-0 flex-1">
            <h2 class="text-sm font-medium">{t(() => m.ops_scope_card())}</h2>
            <p class="text-xs text-muted-foreground">{t(() => m.ops_scope_note())}</p>
          </div>
          <p class="text-sm">
            {props.workspace}/{props.project}
          </p>
        </section>

        <OpCard
          description={t(() => m.ops_lint_desc())}
          pending={lint.busy()}
          title={t(() => m.ops_lint())}
          onRun={() => void runLint()}
        >
          <div class="flex flex-wrap gap-4 text-sm">
            <Flag checked={lintDry()} onChange={setLintDry} label={t(() => m.ops_dry_run())} />
            <Flag checked={noLlm()} onChange={setNoLlm} label={t(() => m.ops_no_llm())} />
          </div>
          <OpError error={lint.error()} />
          <Show when={lint.result()}>
            {(report) => (
              <Show
                when={report().findings.length > 0}
                fallback={<p class="text-xs text-muted-foreground">{t(() => m.ops_no_findings())}</p>}
              >
                <ul class="flex flex-col gap-2 text-sm">
                  <For each={report().findings}>
                    {(finding) => (
                      <li class="rounded-md border border-hairline p-2">
                        <div class="text-xs text-muted-foreground">
                          {finding.severity} · {finding.kind}
                        </div>
                        <p>{finding.message}</p>
                      </li>
                    )}
                  </For>
                </ul>
              </Show>
            )}
          </Show>
        </OpCard>

        <OpCard
          description={t(() => m.ops_embed_desc())}
          pending={embed.busy()}
          title={t(() => m.ops_embed())}
          onRun={() => void runEmbed()}
        >
          <div class="flex flex-wrap gap-4 text-sm">
            <Flag checked={embedDry()} onChange={setEmbedDry} label={t(() => m.ops_dry_run())} />
            <Flag checked={reembed()} onChange={setReembed} label={t(() => m.ops_reembed())} />
            <Flag
              checked={allProjects()}
              onChange={setAllProjects}
              label={t(() => m.ops_all_projects())}
            />
          </div>
          <OpError error={embed.error()} />
          <Show when={embed.result()}>
            {(report) => (
              <div class="flex flex-col gap-2">
                <StatStrip>
                  <StatCell label={t(() => m.ops_embedded())} value={report().embedded} />
                  <StatCell label={t(() => m.ops_skipped())} value={report().skipped} />
                  <StatCell label={t(() => m.ops_failed())} value={report().failed} />
                  <StatCell label={t(() => m.ops_would_embed())} value={report().would_embed} />
                </StatStrip>
                <p class="text-xs text-muted-foreground">
                  {report().provider} · {report().model} · dim {report().dim}
                </p>
              </div>
            )}
          </Show>
        </OpCard>

        <OpCard
          description={t(() => m.ops_sweep_desc())}
          pending={sweep.busy()}
          title={t(() => m.ops_sweep())}
          onRun={() => {
            if (sweepDry()) void runSweep();
            else setSweepOpen(true);
          }}
        >
            <Show when={sweepOpen()}>
              <ConfirmDialog
                body={t(() => m.ops_sweep_confirm_body())}
                confirmLabel={t(() => m.ops_run())}
                destructive
                error={sweep.error() == null ? null : engineErrorText(sweep.error())}
                pending={sweep.busy()}
                title={t(() => m.ops_sweep())}
                onClose={() => setSweepOpen(false)}
                onConfirm={() => {
                  void Promise.resolve(runSweep()).then(() => {
                    if (!sweep.error()) setSweepOpen(false);
                  });
                }}
              />
            </Show>
          <Flag checked={sweepDry()} onChange={setSweepDry} label={t(() => m.ops_dry_run())} />
          <OpError error={sweep.error()} />
          <Show when={sweep.result()}>
            {(report) => (
              <div class="flex flex-col gap-2">
                <StatStrip>
                  <StatCell label={t(() => m.ops_candidates())} value={report().candidates_evaluated} />
                  <StatCell label={t(() => m.ops_evicted())} value={report().evicted.length} />
                  <StatCell label={t(() => m.ops_expired())} value={report().expired.length} />
                  <StatCell label={t(() => m.ops_hard_deleted())} value={report().hard_deleted} />
                </StatStrip>
                <p class="text-xs text-muted-foreground">dry_run={String(report().dry_run)}</p>
              </div>
            )}
          </Show>
        </OpCard>

        <OpCard
          description={t(() => m.ops_improve_desc())}
          disabled={!sessionId()}
          pending={improve.busy()}
          title={t(() => m.ops_improve())}
          onRun={() => void runImprove()}
        >
          <label class="flex max-w-md flex-col gap-1.5 text-sm font-medium">
            {t(() => m.ops_session())}
            <Show when={sessions$.isPending}>
              <Skeleton class="h-8 w-full rounded-md" />
            </Show>
            <Show when={!sessions$.isPending}>
              <Select
                options={[
                  { label: t(() => m.ops_session_hint()), value: "" },
                  ...(sessions$.data?.sessions ?? []).map((row) => ({
                    label: `${row.session_id.slice(0, 8)} · ${row.agent_kind} · ${formatDateTime(fromRfc3339(row.started_at))}`,
                    value: row.session_id,
                  })),
                ]}
                value={sessionId()}
                onChange={setSessionId}
              />
            </Show>
          </label>
          <Show when={sessions$.data && sessions$.data.sessions.length === 0}>
            <p class="text-xs text-muted-foreground">{t(() => m.ops_session_none())}</p>
          </Show>
          <p class="text-xs text-muted-foreground">{t(() => m.ops_improve_no_dry())}</p>
          <OpError error={improve.error()} />
          <Show when={improve.result()}>
            {(report) => (
              <div class="flex flex-col gap-2 text-sm">
                <h3 class="text-xs font-medium text-muted-foreground">
                  {t(() => m.ops_improve_summary())}
                </h3>
                <p>{report().summary}</p>
                <p class="text-xs text-muted-foreground">
                  {report().approval_policy} · proposals {report().proposals.length} · skipped{" "}
                  {report().skipped.length}
                </p>
              </div>
            )}
          </Show>
        </OpCard>
      </Show>
    </Shell>
  );
}

function createOp<T>() {
  const [busy, setBusy] = createSignal(false);
  const [result, setResult] = createSignal<T | null>(null);
  // O erro cru fica no sinal (`unknown`): o slot JSX (`OpError`) renderiza o
  // `EngineError` — mensagem mapeada + texto original no quadro recolhido (o 503
  // "embedder not configured" é diagnóstico operacional, não se perde);
  // o slot de string do diálogo recebe `engineErrorText`.
  const [error, setError] = createSignal<unknown>(null);
  const run = async (fn: () => Promise<T>) => {
    setBusy(true);
    setError(null);
    try {
      const value = await fn();
      setResult(() => value);
    } catch (caught) {
      setResult(null);
      setError(caught);
    } finally {
      setBusy(false);
    }
  };
  return { busy, result, error, run };
}

function OpCard(props: {
  children?: JSX.Element;
  description: string;
  disabled?: boolean;
  onRun: () => void;
  pending: boolean;
  title: string;
}) {
  return (
    <section class="flex flex-col gap-4 rounded-lg border border-hairline p-4">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0 flex-1">
          <h2 class="text-sm font-medium">{props.title}</h2>
          <p class="text-xs text-muted-foreground">{props.description}</p>
        </div>
        <Button
          class="shrink-0"
          disabled={props.disabled || props.pending || !canAdminWrite(tier())}
          type="button"
          variant="outline"
          onClick={props.onRun}
        >
          {props.pending ? t(() => m.ops_running()) : t(() => m.ops_execute())}
        </Button>
      </div>
      {props.children}
    </section>
  );
}

function Flag(props: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <label class="flex items-center gap-2 text-sm">
      <Checkbox checked={props.checked} onCheckedChange={(checked) => props.onChange(checked === true)} />
      <span>{props.label}</span>
    </label>
  );
}

function OpError(props: { error: unknown }) {
  return (
    <Show when={props.error != null}>
      <div role="alert">
        <EngineError error={props.error} />
      </div>
    </Show>
  );
}
