import type { JSX } from "@solidjs/web";
import { For, Show, createSignal, onSettled } from "solid-js";

import { CodeBlock } from "~/components/code-block";
import { Button } from "~/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import {
  AlertTriangle,
  CircleHelp,
  FileText,
  Folder,
  Repeat2,
  Search,
} from "~/components/icons";
import { Shell } from "~/components/shell";
import { BASE_PATH } from "~/lib/base-path";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Ajuda (/help): tutorial de primeiro uso no molde da documentação do
// console do apigate (sumário lateral, passos numerados, blocos com abas),
// reimplementado sobre os componentes e tokens daqui. Os endereços nunca
// são fixos: a origem é a do servidor que serviu a SPA, e o exemplo da
// chave é texto literal (`aim_…`) — os comandos ficam fora do i18n.

export type HelpAgent = "claude-code" | "codex" | "open-code" | "pi";

export interface HelpCommands {
  serverUrl: string;
  mcpUrl: string;
  claudeCode: string;
  codex: string;
  openCode: string;
  installUnix: string;
  installWindows: string;
  installHooks: Record<HelpAgent, string>;
}

/** Monta os comandos dos passos 3 e 4 a partir da origem do servidor. */
export function buildHelpCommands(origin: string): HelpCommands {
  const serverUrl = origin.replace(/\/+$/, "");
  const authToken = "aim_…";
  const hooks = (agent: HelpAgent) =>
    `ai-memory install-hooks --agent ${agent} --server-url ${serverUrl} --auth-token ${authToken} --apply`;
  return {
    serverUrl,
    mcpUrl: `${serverUrl}/mcp`,
    claudeCode: `claude mcp add --transport http --scope user ai-memory ${serverUrl}/mcp --header "Authorization: Bearer aim_…"`,
    codex: `ai-memory install-mcp --client codex --server-url ${serverUrl} --auth-token ${authToken} --apply`,
    openCode: `ai-memory install-mcp --client open-code --server-url ${serverUrl} --auth-token ${authToken} --apply`,
    installUnix:
      "curl -fsSL https://github.com/akitaonrails/ai-memory/releases/latest/download/install.sh | sh",
    installWindows:
      "irm https://github.com/akitaonrails/ai-memory/releases/latest/download/install.ps1 | iex",
    installHooks: {
      "claude-code": hooks("claude-code"),
      codex: hooks("codex"),
      "open-code": hooks("open-code"),
      pi: hooks("pi"),
    },
  };
}

function helpCommands(): HelpCommands {
  return buildHelpCommands(`${window.location.origin}${BASE_PATH}`);
}

const TOC_IDS = ["start", "quickstart", "daily", "web", "updates", "trouble"] as const;

function tocTitle(id: (typeof TOC_IDS)[number]): string {
  switch (id) {
    case "start":
      return t(() => m.help_start_title());
    case "quickstart":
      return t(() => m.help_quickstart_title());
    case "daily":
      return t(() => m.help_daily_title());
    case "web":
      return t(() => m.help_web_title());
    case "updates":
      return t(() => m.help_updates_title());
    case "trouble":
      return t(() => m.help_trouble_title());
  }
}

/**
 * Seção ativa do sumário: no fundo do rolável a última seção vence
 * sempre (ela pode nunca entrar na faixa do topo quando a página acaba);
 * fora do fundo, a última seção visível na faixa é a corrente — várias
 * podem cruzá-la, e a mais profunda é a mais recente.
 */
export function scrollspyTarget(
  visible: Iterable<string>,
  atBottom: boolean,
): string | undefined {
  if (atBottom) return TOC_IDS[TOC_IDS.length - 1];
  const seen = new Set(visible);
  let current: string | undefined;
  for (const id of TOC_IDS) {
    if (seen.has(id)) current = id;
  }
  return current;
}

/** Ancestral que realmente rola a página (o ScrollArea do shell), se houver. */
function findScrollParent(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null;
  while (node) {
    const overflowY = window.getComputedStyle(node).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") return node;
    node = node.parentElement;
  }
  return null;
}

function Section(props: { id: string; title: string; children: JSX.Element }) {
  return (
    <section class="flex scroll-mt-4 flex-col gap-3" id={props.id}>
      <h2 class="text-base leading-snug font-semibold">{props.title}</h2>
      {props.children}
    </section>
  );
}

function HelpStep(props: {
  number: number;
  title: string;
  last?: boolean;
  children: JSX.Element;
}) {
  return (
    <li class={cn("flex gap-3", !props.last && "pb-6")}>
      <span class="flex flex-col items-center self-stretch">
        <span
          aria-hidden="true"
          class="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground"
        >
          {props.number}
        </span>
        <Show when={!props.last}>
          <span aria-hidden="true" class="w-px flex-1 bg-border" />
        </Show>
      </span>
      <div class="flex min-w-0 flex-1 flex-col gap-3">
        <h3 class="pt-0.5 text-sm font-medium">{props.title}</h3>
        {props.children}
      </div>
    </li>
  );
}

function Callout(props: {
  tone: "info" | "warning";
  title: string;
  children: JSX.Element;
}) {
  const warning = props.tone === "warning";
  return (
    <div
      class={cn(
        "flex gap-2 rounded-md border border-hairline p-3",
        warning ? "bg-warning" : "bg-muted",
      )}
    >
      <span
        class={cn(
          "mt-0.5 shrink-0",
          warning ? "text-warning-foreground" : "text-muted-foreground",
        )}
      >
        <Show
          fallback={<CircleHelp size={16} />}
          when={warning}
        >
          <AlertTriangle size={16} />
        </Show>
      </span>
      <div class="flex min-w-0 flex-col gap-1">
        <strong
          class={cn(
            "text-sm font-medium",
            warning && "text-warning-foreground",
          )}
        >
          {props.title}
        </strong>
        <div class={cn("text-sm leading-relaxed", warning && "text-warning-foreground")}>
          {props.children}
        </div>
      </div>
    </div>
  );
}

function DailyCard(props: {
  icon: JSX.Element;
  title: string;
  body: string;
  children: JSX.Element;
}) {
  return (
    <div class="flex min-w-0 flex-col gap-2 rounded-md border border-hairline bg-card p-4">
      <div class="flex items-center gap-2">
        <span class="flex shrink-0 items-center">{props.icon}</span>
        <h3 class="text-sm font-medium">{props.title}</h3>
      </div>
      <p class="text-sm leading-relaxed">{props.body}</p>
      {props.children}
    </div>
  );
}

/** Nome de arquivo/caminho no texto corrido, no estilo de código inline do projeto. */
export function InlineCode(props: { children: JSX.Element }) {
  return (
    <code class="rounded bg-muted px-1.5 py-0.5 font-medium text-foreground">{props.children}</code>
  );
}

function TroubleRow(props: { symptom: JSX.Element; cause: JSX.Element; fix: JSX.Element }) {
  return (
    <TableRow class="border-b border-hairline last:border-b-0">
      <TableCell class="px-3 py-2 align-top text-sm whitespace-normal font-medium">{props.symptom}</TableCell>
      <TableCell class="px-3 py-2 align-top text-sm whitespace-normal leading-relaxed">{props.cause}</TableCell>
      <TableCell class="px-3 py-2 align-top text-sm whitespace-normal leading-relaxed">{props.fix}</TableCell>
    </TableRow>
  );
}

export function HelpScreen() {
  const commands = helpCommands();
  const [activeId, setActiveId] = createSignal<string>("start");
  let rootEl: HTMLDivElement | undefined;

  // Scrollspy leve: marca a seção visível no sumário. Sem IntersectionObserver
  // (jsdom) o sumário continua clicável, só sem destaque automático.
  onSettled(() => {
    if (!rootEl || typeof IntersectionObserver === "undefined") return;
    const sections = TOC_IDS.map((id) => document.getElementById(id)).filter(
      (el): el is HTMLElement => el !== null,
    );
    const visible = new Set<string>();
    const scroller = findScrollParent(rootEl);
    const atBottom = () => {
      if (scroller) {
        return scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2;
      }
      return (
        window.scrollY + window.innerHeight >=
        document.documentElement.scrollHeight - 2
      );
    };
    const apply = () => {
      const current = scrollspyTarget(visible, atBottom());
      if (current) setActiveId(current);
    };
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target.id) {
            if (entry.isIntersecting) visible.add(entry.target.id);
            else visible.delete(entry.target.id);
          }
        }
        apply();
      },
      { root: scroller, rootMargin: "0px 0px -65% 0px", threshold: 0 },
    );
    for (const section of sections) observer.observe(section);
    // Fundo do rolável: a última seção pode não entrar na faixa (a página
    // acaba antes), então o scroll também marca o fim.
    const scrollTarget: Element | Window = scroller ?? window;
    const onScroll = () => {
      if (atBottom()) setActiveId(TOC_IDS[TOC_IDS.length - 1]);
      else apply();
    };
    scrollTarget.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      observer.disconnect();
      scrollTarget.removeEventListener("scroll", onScroll);
    };
  });

  // Rola só o contêiner da página até a seção (scrollIntoView rolava também
  // os ancestrais com overflow hidden — a moldura do shell).
  const scrollToSection = (id: string) => {
    const section = document.getElementById(id);
    if (!section) return;
    setActiveId(id);
    const scroller = findScrollParent(section);
    const offset = 16;
    if (scroller) {
      const top =
        scroller.scrollTop +
        section.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        offset;
      scroller.scrollTo({ top: Math.max(0, top), behavior: "smooth" });
      return;
    }
    window.scrollTo({
      top: Math.max(0, window.scrollY + section.getBoundingClientRect().top - offset),
      behavior: "smooth",
    });
  };

  return (
    <Shell
      description={<span>{t(() => m.help_subtitle())}</span>}
      heading={t(() => m.help_title())}
      level="server"
      screen={t(() => m.help_title())}
    >
      <div class="flex items-start gap-6" ref={rootEl}>
        <article class="flex min-w-0 flex-1 flex-col gap-8">
          <Section id="start" title={t(() => m.help_start_title())}>
            <p class="text-sm leading-relaxed">{t(() => m.help_start_body())}</p>
          </Section>

          <Section id="quickstart" title={t(() => m.help_quickstart_title())}>
            <ol class="flex flex-col">
              <HelpStep number={1} title={t(() => m.help_step1_title())}>
                <p class="text-sm leading-relaxed">{t(() => m.help_step1_body())}</p>
              </HelpStep>

              <HelpStep number={2} title={t(() => m.help_step2_title())}>
                <p class="text-sm leading-relaxed">{t(() => m.help_step2_body())}</p>
                <Callout title={t(() => m.help_step2_note_title())} tone="info">
                  {t(() => m.help_step2_note_body())}
                </Callout>
              </HelpStep>

              <HelpStep number={3} title={t(() => m.help_step3_title())}>
                <p class="text-sm leading-relaxed">{t(() => m.help_step3_body())}</p>
                <CodeBlock
                  copiedLabel={t(() => m.help_copied())}
                  copyLabel={t(() => m.help_copy())}
                  errorLabel={t(() => m.copy_failed())}
                  snippets={[
                    { id: "claude-code", label: "Claude Code", code: commands.claudeCode },
                    { id: "codex", label: "Codex", code: commands.codex },
                    { id: "open-code", label: "OpenCode", code: commands.openCode },
                  ]}
                />
              </HelpStep>

              <HelpStep number={4} title={t(() => m.help_step4_title())}>
                <p class="text-sm leading-relaxed">{t(() => m.help_step4_body())}</p>
                <CodeBlock
                  copiedLabel={t(() => m.help_copied())}
                  copyLabel={t(() => m.help_copy())}
                  errorLabel={t(() => m.copy_failed())}
                  snippets={[
                    { id: "unix", label: "macOS / Linux", code: commands.installUnix },
                    { id: "windows", label: "Windows", code: commands.installWindows },
                  ]}
                />
                <p class="text-sm leading-relaxed">{t(() => m.help_step4_hooks_body())}</p>
                <CodeBlock
                  copiedLabel={t(() => m.help_copied())}
                  copyLabel={t(() => m.help_copy())}
                  errorLabel={t(() => m.copy_failed())}
                  snippets={[
                    { id: "claude-code", label: "Claude Code", code: commands.installHooks["claude-code"] },
                    { id: "codex", label: "Codex", code: commands.installHooks.codex },
                    { id: "open-code", label: "OpenCode", code: commands.installHooks["open-code"] },
                    { id: "pi", label: "Pi", code: commands.installHooks.pi },
                  ]}
                />
                <Callout title={t(() => m.help_warning_title())} tone="warning">
                  {t(() => m.help_warning_body())}
                </Callout>
              </HelpStep>

              <HelpStep last number={5} title={t(() => m.help_step5_title())}>
                <p class="text-sm leading-relaxed">{t(() => m.help_step5_body())}</p>
              </HelpStep>
            </ol>
          </Section>

          <Section id="daily" title={t(() => m.help_daily_title())}>
            <p class="text-sm leading-relaxed">{t(() => m.help_daily_intro())}</p>
            <div class="grid gap-4 @min-[40rem]/app:grid-cols-2">
              <DailyCard
                body={t(() => m.help_daily_ask_body())}
                icon={<Search size={16} />}
                title={t(() => m.help_daily_ask_title())}
              >
                <p class="rounded-md bg-muted p-2 text-sm">
                  {t(() => m.help_daily_ask_quote())}
                </p>
              </DailyCard>
              <DailyCard
                body={t(() => m.help_daily_resume_body())}
                icon={<Repeat2 size={16} />}
                title={t(() => m.help_daily_resume_title())}
              >
                <p class="rounded-md bg-muted p-2 text-sm">
                  {t(() => m.help_daily_resume_quote())}
                </p>
              </DailyCard>
              <DailyCard
                body={t(() => m.help_daily_durable_body())}
                icon={<FileText size={16} />}
                title={t(() => m.help_daily_durable_title())}
              >
                <p class="rounded-md bg-muted p-2 text-sm">
                  {t(() => m.help_daily_durable_quote())}
                </p>
              </DailyCard>
              <DailyCard
                body={t(() => m.help_daily_project_body())}
                icon={<Folder size={16} />}
                title={t(() => m.help_daily_project_title())}
              >
                <pre class="rounded-md bg-muted p-2 text-sm whitespace-pre-wrap break-all">
                  <code>
                    {t(() => m.help_daily_project_code_label())}
                    {"\nworkspace = \"centralit\""}
                    {"\nproject = \"agility-v2\""}
                  </code>
                </pre>
              </DailyCard>
            </div>
          </Section>

          <Section id="web" title={t(() => m.help_web_title())}>
            <ul class="flex flex-col gap-2">
              <li class="flex flex-col gap-1 @min-[40rem]/app:flex-row @min-[40rem]/app:gap-3">
                <strong class="shrink-0 text-sm font-medium @min-[40rem]/app:w-44">
                  {t(() => m.help_web_workspaces_title())}
                </strong>
                <span class="min-w-0 text-sm leading-relaxed">
                  {t(() => m.help_web_workspaces_body())}
                </span>
              </li>
              <li class="flex flex-col gap-1 @min-[40rem]/app:flex-row @min-[40rem]/app:gap-3">
                <strong class="shrink-0 text-sm font-medium @min-[40rem]/app:w-44">
                  {t(() => m.help_web_sessions_title())}
                </strong>
                <span class="min-w-0 text-sm leading-relaxed">
                  {t(() => m.help_web_sessions_body())}
                </span>
              </li>
              <li class="flex flex-col gap-1 @min-[40rem]/app:flex-row @min-[40rem]/app:gap-3">
                <strong class="shrink-0 text-sm font-medium @min-[40rem]/app:w-44">
                  {t(() => m.help_web_handoffs_title())}
                </strong>
                <span class="min-w-0 text-sm leading-relaxed">
                  {t(() => m.help_web_handoffs_body())}
                </span>
              </li>
              <li class="flex flex-col gap-1 @min-[40rem]/app:flex-row @min-[40rem]/app:gap-3">
                <strong class="shrink-0 text-sm font-medium @min-[40rem]/app:w-44">
                  {t(() => m.help_web_access_title())}
                </strong>
                <span class="min-w-0 text-sm leading-relaxed">
                  {t(() => m.help_web_access_body())}
                </span>
              </li>
              <li class="flex flex-col gap-1 @min-[40rem]/app:flex-row @min-[40rem]/app:gap-3">
                <strong class="shrink-0 text-sm font-medium @min-[40rem]/app:w-44">
                  {t(() => m.help_web_change_password_title())}
                </strong>
                <span class="min-w-0 text-sm leading-relaxed">
                  {t(() => m.help_web_change_password_body())}
                </span>
              </li>
            </ul>
          </Section>

          <Section id="updates" title={t(() => m.help_updates_title())}>
            <p class="text-sm leading-relaxed">
              {t(() => m.help_updates_routing_before())}
              <InlineCode>CLAUDE.md/AGENTS.md</InlineCode>
              {t(() => m.help_updates_routing_after())}
            </p>
            <p class="text-sm leading-relaxed">{t(() => m.help_updates_cli_body())}</p>
          </Section>

          <Section id="trouble" title={t(() => m.help_trouble_title())}>
            <div class="rounded-md border border-hairline">
              <Table class="min-w-[640px]">
                <TableHeader>
                  <TableRow class="border-b border-hairline bg-muted">
                    <TableHead class="h-auto px-3 py-2 whitespace-normal text-left text-xs font-medium text-muted-foreground">
                      {t(() => m.help_trouble_col_symptom())}
                    </TableHead>
                    <TableHead class="h-auto px-3 py-2 whitespace-normal text-left text-xs font-medium text-muted-foreground">
                      {t(() => m.help_trouble_col_cause())}
                    </TableHead>
                    <TableHead class="h-auto px-3 py-2 whitespace-normal text-left text-xs font-medium text-muted-foreground">
                      {t(() => m.help_trouble_col_fix())}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody class="[&_tr]:hover:bg-transparent">
                  <TroubleRow
                    cause={t(() => m.help_trouble1_cause())}
                    fix={t(() => m.help_trouble1_fix())}
                    symptom={t(() => m.help_trouble1_symptom())}
                  />
                  <TroubleRow
                    cause={t(() => m.help_trouble2_cause())}
                    fix={t(() => m.help_trouble2_fix())}
                    symptom={t(() => m.help_trouble2_symptom())}
                  />
                  <TroubleRow
                    cause={t(() => m.help_trouble3_cause())}
                    fix={t(() => m.help_trouble3_fix({ origin: commands.serverUrl }))}
                    symptom={t(() => m.help_trouble3_symptom())}
                  />
                  <TroubleRow
                    cause={t(() => m.help_trouble4_cause())}
                    fix={t(() => m.help_trouble4_fix())}
                    symptom={t(() => m.help_trouble4_symptom())}
                  />
                  <TroubleRow
                    cause={
                      <>
                        {t(() => m.help_trouble5_cause_before())}
                        <InlineCode>CLAUDE.md/AGENTS.md</InlineCode>
                        {t(() => m.help_trouble5_cause_after())}
                      </>
                    }
                    fix={t(() => m.help_trouble5_fix())}
                    symptom={t(() => m.help_trouble5_symptom())}
                  />
                </TableBody>
              </Table>
            </div>
          </Section>
        </article>

        <aside class="sticky top-4 hidden w-48 shrink-0 @min-[64rem]/app:block">
          <nav aria-label={t(() => m.help_on_this_page())}>
            <p class="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {t(() => m.help_on_this_page())}
            </p>
            <ul class="mt-2 flex flex-col">
              <For each={TOC_IDS}>
                {(id) => (
                  <li>
                    <Button
                      aria-current={activeId() === id ? "true" : undefined}
                      class={cn(
                        "-ml-px block h-auto w-full rounded-none border-0 border-l py-1 pr-2 pl-3 text-left text-xs whitespace-normal outline-none transition-colors hover:bg-transparent focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-transparent",
                        activeId() === id
                          ? "border-primary font-medium text-foreground"
                          : "border-hairline font-normal text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => scrollToSection(id)}
                      size="xs"
                      type="button"
                      variant="ghost"
                    >
                      {tocTitle(id)}
                    </Button>
                  </li>
                )}
              </For>
            </ul>
          </nav>
        </aside>
      </div>
    </Shell>
  );
}
