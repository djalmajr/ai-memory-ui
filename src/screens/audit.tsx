import { useQuery } from "~/lib/query";
import { exclusive } from "~/lib/exclusive";
import type { JSX } from "@solidjs/web";
import { Show, createEffect, createSignal } from "solid-js";

import { Badge } from "~/components/ui/badge";
import { Button, buttonVariants } from "~/components/ui/button";
import { DataGrid } from "~/components/data-grid";
import { Filter } from "~/components/icons";
import { Input } from "~/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "~/components/ui/popover";
import { Select } from "~/components/select";
import { Shell } from "~/components/shell";
import { Skeleton } from "~/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import {
  adminAuditContamination,
  adminAuditLog,
  adminCurator,
  adminLint,
  adminProjects,
  type AuditEvent,
  type ScopeArgs,
} from "~/lib/admin-api";
import type { ContaminationReport, CuratorReport, LintReport } from "~/lib/admin-types";
import { formatDateTime, fromMicros, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import { engineErrorText } from "~/lib/engine-errors";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Auditoria (nível servidor) — três visões independentes, uma por aba.
//
// 1. Contaminação: `workspace`+`project` juntos ou ambos omitidos; um só → 400.
// 2. Lint/curator sob demanda. Defaults do engine (`default`/`scratch`) NÃO
//    são confiáveis: a tela sempre envia o par dos inputs.
// 3. Trilha: `GET /admin/audit-log` devolve `{ events }`. 404 (engine antigo,
//    sem o leitor) esconde o bloco. `detail` continua string — o writer grava
//    o literal `"{}"` — então não há drawer de payload.

const DEFAULT_WORKSPACE = "default";
const DEFAULT_PROJECT = "scratch";
const DASH = "—";

function failMessage(error: unknown): string {
  // B-F6: a recusa do engine sai localizada (engineErrorText).
  return engineErrorText(error);
}

export function ScopeFilter(props: {
  applied: ScopeArgs | undefined;
  partial: boolean;
  project: string;
  workspace: string;
  onApply: () => boolean;
  onClear: () => void;
  onProject: (value: string) => void;
  onWorkspace: (value: string) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (props.onApply()) setOpen(false);
  };
  const clear = () => {
    props.onClear();
    setOpen(false);
  };
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger class={cn(buttonVariants({ variant: "outline" }), "font-normal")}>
        <Filter class="text-muted-foreground" size={16} />
        {t(() => m.audit_scope_filter())}
        <Show when={props.applied}>
          {(scope) => (
            <Badge class="max-w-36 truncate rounded-sm px-1 font-normal" variant="secondary">
              {scope().workspace}/{scope().project}
            </Badge>
          )}
        </Show>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={4} class="w-96">
          <form class="flex flex-col gap-3" onSubmit={submit}>
            <div class="flex flex-col gap-1">
              <p class="text-sm font-medium">{t(() => m.audit_scope_filter())}</p>
              <p class="text-xs text-muted-foreground">{t(() => m.audit_scope_hint())}</p>
            </div>
            <div class="flex gap-2">
              <label class="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
                {t(() => m.audit_scope_workspace())}
                <Input
                  value={props.workspace}
                  onValueChange={(value) => props.onWorkspace(value)}
                />
              </label>
              <label class="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
                {t(() => m.audit_scope_project())}
                <Input
                  value={props.project}
                  onValueChange={(value) => props.onProject(value)}
                />
              </label>
            </div>
            <Show when={props.partial}>
              <p class="text-xs text-destructive">{t(() => m.audit_scope_together())}</p>
            </Show>
            <div class="flex gap-2">
              <Button type="submit">{t(() => m.audit_scope_apply())}</Button>
              <Button type="button" variant="outline" onClick={clear}>
                {t(() => m.audit_scope_clear())}
              </Button>
            </div>
          </form>
        </PopoverContent>
    </Popover>
  );
}

export function AuditScreen() {
  return (
    <Shell
      level="server"
      heading={<span>{t(() => m.nav_audit())}</span>}
      screen={t(() => m.nav_audit())}
      description={<span>{t(() => m.audit_subtitle())}</span>}
    >
      <Tabs class="flex-auto" defaultValue="contamination">
        <TabsList>
          <TabsTrigger value="contamination">{t(() => m.audit_contamination_title())}</TabsTrigger>
          <TabsTrigger value="reports">{t(() => m.audit_reports_title())}</TabsTrigger>
          <TabsTrigger value="log">{t(() => m.audit_log_title())}</TabsTrigger>
        </TabsList>
        <TabsContent keepMounted class="flex flex-col" value="contamination">
          <ContaminationBlock />
        </TabsContent>
        <TabsContent keepMounted class="flex flex-col" value="reports">
          <ReportsBlock />
        </TabsContent>
        <TabsContent keepMounted class="flex flex-col" value="log">
          <AuditLogBlock />
        </TabsContent>
      </Tabs>
    </Shell>
  );
}

function ContaminationBlock() {
  const [workspace, setWorkspace] = createSignal("");
  const [project, setProject] = createSignal("");
  const [applied, setApplied] = createSignal<ScopeArgs | undefined>(undefined);
  const [partial, setPartial] = createSignal(false);

  const q = useQuery(() => {
    const scope = applied();
    return {
      queryKey: ["admin", "audit-contamination", scope?.workspace ?? "", scope?.project ?? ""],
      queryFn: () => adminAuditContamination(scope),
      reconcile: (finding: { check: string; entity_id: string; landed_project: string; landed_workspace: string }) =>
        JSON.stringify([finding.check, finding.entity_id, finding.landed_workspace, finding.landed_project]),
    };
  });

  // Aplicar/limpar o escopo muda a chave da consulta. Em solid-query v6-rc
  // o `placeholderData` na forma de função (`keepPreviousData`) computa do
  // nada — o equivalente é segurar aqui o último dado confirmado: a grade
  // permanece montada com os dados anteriores enquanto a chave nova carrega
  // (a visão não zera na troca de escopo — decisão 1 do brief A1).
  // F7 (rodada 2): a retenção vale só para o MESMO escopo aplicado — o dado
  // fica guardado com a chave do escopo e só é usado quando a chave guardada
  // é igual à atual (o mecanismo do A-F2 nas telas de escopo). Aplicar outro
  // escopo não mostra mais os achados do escopo anterior sob o filtro novo
  // enquanto a nova carga não chega.
  const heldKey = (): string => {
    const scope = applied();
    return scope ? `${scope.workspace}/${scope.project}` : "";
  };
  const [heldReport, setHeldReport] = createSignal<
    { key: string; report: ContaminationReport } | undefined
  >(undefined);
  createEffect(
    () => ({ key: heldKey(), report: q.data }),
    (held) => {
      if (held.report !== undefined) setHeldReport(held);
    },
  );
  const heldForScope = (): ContaminationReport | undefined => {
    const held = heldReport();
    return held !== undefined && held.key === heldKey() ? held.report : undefined;
  };

  const applyScope = () => {
    const ws = workspace().trim();
    const proj = project().trim();
    if ((ws && !proj) || (!ws && proj)) {
      // Um só parâmetro faz o engine responder 400 JSON.
      setPartial(true);
      return false;
    }
    setPartial(false);
    setApplied(ws && proj ? { workspace: ws, project: proj } : undefined);
    return true;
  };

  const clearScope = () => {
    setWorkspace("");
    setProject("");
    setPartial(false);
    setApplied(undefined);
  };

  const findings = () => (q.data ?? heldForScope())?.findings ?? [];

  return (
    <section class="flex flex-auto flex-col gap-4">
      <Show
        when={!(q.isPending && q.data === undefined && heldForScope() === undefined)}
        fallback={<LoadingBlock />}
      >
        <Show
          when={!(q.isError && q.data === undefined)}
          fallback={
            <ErrorBlock
              message={failMessage(q.error)}
              onRetry={() => void q.refetch()}
            />
          }
        >
          <DataGrid
            busy={q.isPending}
            beforeSort={
              <ScopeFilter
                applied={applied()}
                partial={partial()}
                project={project()}
                workspace={workspace()}
                onApply={applyScope}
                onClear={clearScope}
                onProject={setProject}
                onWorkspace={setWorkspace}
              />
            }
            empty={t(() => m.audit_empty_contamination())}
            emptyFiltered={t(() => m.table_no_results())}
            items={findings()}
            persistKey="audit-contamination"
            scrollKey={heldKey()}
            columns={[
              { id: "check", label: t(() => m.audit_col_check()), class: "w-[140px]", search: (row) => `${row.check} ${row.entity_id}`, sortValue: (row) => row.check, cell: (row) => row.check },
              { id: "confidence", label: t(() => m.audit_col_confidence()), class: "w-[110px]", filter: { label: t(() => m.audit_col_confidence()), value: (row) => row.confidence }, sortValue: (row) => row.confidence, cell: (row) => row.confidence },
              { id: "kind", label: t(() => m.audit_col_entity_kind()), class: "w-[120px]", sortValue: (row) => row.entity_kind, cell: (row) => row.entity_kind },
              { id: "id", label: t(() => m.audit_col_entity_id()), class: "w-[180px] truncate", sortValue: (row) => row.entity_id, cell: (row) => row.entity_id },
              { id: "ws", label: t(() => m.audit_col_landed_ws()), class: "w-[140px]", sortValue: (row) => row.landed_workspace, cell: (row) => row.landed_workspace },
              { id: "proj", label: t(() => m.audit_col_landed_proj()), class: "w-[140px]", sortValue: (row) => row.landed_project, cell: (row) => row.landed_project },
              { id: "expected", label: t(() => m.audit_col_expected()), class: "w-[140px]", cell: (row) => row.expected_project ?? DASH },
              { id: "cwd", label: t(() => m.audit_col_cwd()), class: "min-w-[160px] truncate font-mono", cell: (row) => row.cwd ?? DASH },
            ]}
          />
        </Show>
      </Show>
    </section>
  );
}

function ReportsBlock() {
  const [workspace, setWorkspace] = createSignal(DEFAULT_WORKSPACE);
  const [project, setProject] = createSignal(DEFAULT_PROJECT);

  const [lintPending, setLintPending] = createSignal(false);
  const [lintError, setLintError] = createSignal<string | null>(null);
  const [lintReport, setLintReport] = createSignal<LintReport | null>(null);
  // O relatório do lint não diz de que projeto é; o campo pode já ter mudado.
  const [lintScope, setLintScope] = createSignal("");

  const [curatorPending, setCuratorPending] = createSignal(false);
  const [curatorError, setCuratorError] = createSignal<string | null>(null);
  const [curatorReport, setCuratorReport] = createSignal<CuratorReport | null>(null);

  const scope = (): ScopeArgs => ({
    workspace: workspace().trim() || DEFAULT_WORKSPACE,
    project: project().trim() || DEFAULT_PROJECT,
  });

  // Travas compartilhadas (`exclusive`): o sinal de pendente só desabilita
  // o botão depois do flush; um segundo clique no mesmo tick duplicava a
  // requisição.
  const runLint = exclusive(async () => {
    setLintPending(true);
    setLintError(null);
    try {
      const asked = scope();
      const report = await adminLint(asked, { dry_run: true });
      setLintScope(`${asked.workspace}/${asked.project}`);
      setLintReport(report);
    } catch (error) {
      setLintError(failMessage(error));
    } finally {
      setLintPending(false);
    }
  });

  const runCurator = exclusive(async () => {
    setCuratorPending(true);
    setCuratorError(null);
    try {
      // dry_run:true sozinho — mandar stage ao mesmo tempo dá 422.
      setCuratorReport(await adminCurator(scope(), { dry_run: true }));
    } catch (error) {
      setCuratorError(failMessage(error));
    } finally {
      setCuratorPending(false);
    }
  });

  const lintRows = () =>
    (lintReport()?.findings ?? []).map((finding) => ({
      kind: finding.kind,
      severity: finding.severity,
      message: finding.message,
      pages: finding.pages,
      detail: finding.detail,
    }));

  return (
    <section class="flex flex-auto flex-col gap-4">
      <Show when={lintError()}>
        {(message) => <ErrorBlock message={message()} onRetry={() => void runLint()} />}
      </Show>
      <FindingsTable
        beforeSort={
          <ReportRun
            curatorPending={curatorPending()}
            project={project()}
            workspace={workspace()}
            lintPending={lintPending()}
            onCurator={() => void runCurator()}
            onLint={() => void runLint()}
            onProject={setProject}
            onWorkspace={setWorkspace}
          />
        }
        empty={lintReport() ? t(() => m.audit_empty_lint()) : t(() => m.audit_empty_reports())}
        persistKey="audit-reports"
        rows={lintRows()}
        scrollKey={lintScope()}
      />

      <Show when={curatorError()}>
        {(message) => <ErrorBlock message={message()} onRetry={() => void runCurator()} />}
      </Show>
      <Show when={curatorReport()}>
        {(report) => (
          <div class="flex flex-auto flex-col gap-2">
            <p class="text-sm">{report().summary}</p>
            <p class="text-xs text-muted-foreground">
              {formatDateTime(fromRfc3339(report().generated_at))} · {report().workspace}/
              {report().project}
            </p>
            <FindingsTable
              empty={t(() => m.audit_empty_curator())}
              persistKey="audit-curator"
              scrollKey={`${report().workspace}/${report().project}`}
              rows={report().findings.map((finding) => ({
                kind: finding.kind,
                severity: finding.severity,
                message: finding.message,
                pages: finding.pages,
                detail: stringDetail(finding.detail),
              }))}
            />
          </div>
        )}
      </Show>
    </section>
  );
}

function ScopeSelect(props: {
  disabled?: boolean;
  label: string;
  options: string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label class="flex flex-col gap-1.5 text-sm font-medium">
      {props.label}
      <Select
        disabled={props.disabled || props.options.length === 0}
        options={props.options.map((option) => ({ label: option, value: option }))}
        value={props.value}
        onChange={props.onChange}
      />
    </label>
  );
}

export function ReportRun(props: {
  curatorPending: boolean;
  lintPending: boolean;
  project: string;
  workspace: string;
  onCurator: () => void;
  onLint: () => void;
  onProject: (value: string) => void;
  onWorkspace: (value: string) => void;
}) {
  const [open, setOpen] = createSignal(false);
  const catalogQ = useQuery(() => ({
    queryKey: ["admin", "projects"],
    queryFn: () => adminProjects(),
  }));
  const catalog = () => catalogQ.data ?? [];
  const withCurrent = (names: string[], current: string) =>
    current && !names.includes(current) ? [current, ...names] : names;
  const workspaceOptions = () =>
    withCurrent(
      [...new Set(catalog().map((row) => row.workspace_name))].sort((a, b) => a.localeCompare(b)),
      props.workspace,
    );
  const projectOptions = () =>
    withCurrent(
      catalog()
        .filter((row) => row.workspace_name === props.workspace)
        .map((row) => row.project_name)
        .sort((a, b) => a.localeCompare(b)),
      props.project,
    );
  const chooseWorkspace = (workspace: string) => {
    props.onWorkspace(workspace);
    const projects = catalog()
      .filter((row) => row.workspace_name === workspace)
      .map((row) => row.project_name)
      .sort((a, b) => a.localeCompare(b));
    if (projects.length > 0 && !projects.includes(props.project)) props.onProject(projects[0]);
  };
  return (
    <Popover open={open()} onOpenChange={setOpen}>
      <PopoverTrigger class={cn(buttonVariants({ variant: "outline" }), "font-normal")}>
        {t(() => m.audit_reports_action())}
      </PopoverTrigger>
      <PopoverContent side="bottom" align="end" sideOffset={4} class="w-80">
          <div class="flex flex-col gap-3">
            <p class="text-sm font-medium">{t(() => m.audit_reports_action())}</p>
            <ScopeSelect
              disabled={catalogQ.isPending}
              label={t(() => m.audit_scope_workspace())}
              options={workspaceOptions()}
              value={props.workspace}
              onChange={chooseWorkspace}
            />
            <ScopeSelect
              disabled={catalogQ.isPending}
              label={t(() => m.audit_scope_project())}
              options={projectOptions()}
              value={props.project}
              onChange={props.onProject}
            />
            <div class="flex gap-2">
              <Button
                disabled={props.lintPending}
                type="button"
                onClick={() => {
                  setOpen(false);
                  props.onLint();
                }}
              >
                {t(() => m.audit_lint_run())}
              </Button>
              <Button
                disabled={props.curatorPending}
                type="button"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  props.onCurator();
                }}
              >
                {t(() => m.audit_curator_run())}
              </Button>
            </div>
          </div>
        </PopoverContent>
    </Popover>
  );
}

function AuditLogBlock() {
  const q = useQuery(() => ({
    queryKey: ["admin", "audit-log"],
    queryFn: () => adminAuditLog({ limit: 50 }),
  }));

  return (
    <section class="flex flex-auto flex-col gap-4">
      <Show when={!q.isPending} fallback={<LoadingBlock />}>
        <Show
          when={!(q.isError && q.data === undefined)}
          fallback={
            <ErrorBlock
              message={failMessage(q.error)}
              onRetry={() => void q.refetch()}
            />
          }
        >
          <Show
            when={q.data !== null}
            fallback={<p class="text-sm text-muted-foreground">{t(() => m.audit_log_missing())}</p>}
          >
            <LogTable empty={t(() => m.audit_empty_log())} events={q.data ?? []} />
          </Show>
        </Show>
      </Show>
    </section>
  );
}

function LogTable(props: { empty: string; events: AuditEvent[] }) {
  return (
    <DataGrid
      empty={props.empty}
      emptyFiltered={t(() => m.table_no_results())}
      items={props.events}
      persistKey="audit-trail"
      columns={[
        { id: "at", label: t(() => m.audit_col_at()), class: "w-[160px] tabular-nums", sortValue: (event) => event.at, cell: (event) => formatDateTime(fromMicros(event.at)) },
        { id: "op", label: t(() => m.audit_col_op()), class: "w-[140px]", search: (event) => `${event.op} ${event.page_path ?? ""}`, filter: { label: t(() => m.audit_col_op()), value: (event) => event.op }, sortValue: (event) => event.op, cell: (event) => event.op },
        { id: "workspace", label: t(() => m.audit_col_workspace()), class: "w-[140px]", cell: (event) => event.workspace ?? DASH },
        { id: "project", label: t(() => m.audit_col_project()), class: "w-[140px]", cell: (event) => event.project ?? DASH },
        { id: "page", label: t(() => m.audit_col_page()), class: "min-w-[180px] truncate font-mono", cell: (event) => event.page_path ?? DASH },
        { id: "author", label: t(() => m.audit_col_author()), class: "w-[140px]", sortValue: (event) => event.author_username ?? "", cell: (event) => event.author_username ?? DASH },
      ]}
    />
  );
}

export function FindingsTable(props: {
  beforeSort?: JSX.Element;
  empty: string;
  persistKey?: string;
  /** Escopo do relatório recebido: o de outro projeto começa do topo. */
  scrollKey?: string;
  rows: { kind: string; severity: string; message: string; pages: string[]; detail: string | null }[];
}) {
  return (
    <DataGrid
      beforeSort={props.beforeSort}
      empty={props.empty}
      emptyFiltered={t(() => m.table_no_results())}
      items={props.rows}
      persistKey={props.persistKey}
      scrollKey={props.scrollKey}
      columns={[
        { id: "kind", label: t(() => m.audit_col_kind()), class: "w-[120px]", search: (row) => row.message, sortValue: (row) => row.kind, cell: (row) => row.kind },
        { id: "severity", label: t(() => m.audit_col_severity()), class: "w-[110px]", filter: { label: t(() => m.audit_col_severity()), value: (row) => row.severity }, sortValue: (row) => row.severity, cell: (row) => <Badge variant={severityVariant(row.severity)}>{row.severity}</Badge> },
        { id: "message", label: t(() => m.audit_col_message()), class: "min-w-[200px]", cell: (row) => (<><span>{row.message}</span><Show when={row.detail}>{(detail) => <span class="mt-1 block text-xs text-muted-foreground">{detail()}</span>}</Show></>) },
        { id: "pages", label: t(() => m.audit_col_pages()), class: "w-[220px] font-mono", cell: (row) => (row.pages.length > 0 ? row.pages.join(", ") : DASH) },
      ]}
    />
  );
}

function severityVariant(value: string): "error" | "warning" | "success" | "secondary" | "outline" {
  const severity = value.toLowerCase();
  if (severity === "error" || severity === "critical" || severity === "high") return "error";
  if (severity === "warning" || severity === "warn" || severity === "medium") return "warning";
  if (severity === "info" || severity === "low" || severity === "note") return "secondary";
  if (severity === "ok" || severity === "success") return "success";
  return "outline";
}

/** Curator `detail` é `unknown`. Só texto entra na célula; objeto não vira drawer. */
function stringDetail(detail: unknown): string | null {
  return typeof detail === "string" && detail.length > 0 ? detail : null;
}

function LoadingBlock() {
  return (
    <div class="flex flex-col gap-3">
      <Skeleton class="h-4 w-3/4 rounded-md" />
      <Skeleton class="h-4 w-1/2 rounded-md" />
      <Skeleton class="h-20 w-full rounded-md" />
    </div>
  );
}

function ErrorBlock(props: { message: string; onRetry: () => void }) {
  return (
    <div
      class="flex flex-col items-center justify-center gap-2 rounded-lg border border-hairline p-4 text-center"
      role="alert"
    >
      <strong class="text-sm">{t(() => m.state_error_title())}</strong>
      <span class="max-w-md text-sm text-muted-foreground">{props.message}</span>
      <Button type="button" onClick={props.onRetry}>
        {t(() => m.state_retry())}
      </Button>
    </div>
  );
}

