import { useQueryClient } from "@tanstack/solid-query";
import { Link } from "@tanstack/solid-router";
import type { JSX } from "@solidjs/web";
import { For, Match, Show, Switch, createEffect, createMemo, createSignal } from "solid-js";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { CopyButton } from "~/components/copy-button";
import { Details } from "~/components/details";
import { ScrollArea } from "~/components/scroll-area";
import { Shell } from "~/components/shell";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Skeleton } from "~/components/ui/skeleton";
import { listPages } from "~/lib/api";
import { caseMarkdown, describeCase, type Passage, type StepView } from "~/lib/assistant-case-text";
import {
  CASES_KEY,
  caseKey,
  casesProblem,
  markCaseAnalyzed,
  useCase,
  useCasesAvailability,
  type CasesProblem,
} from "~/lib/assistant-cases";
import { isAdminTier, tier } from "~/lib/auth";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { exclusive } from "~/lib/exclusive";
import { t } from "~/lib/i18n";
import { useInvalidate, useQuery } from "~/lib/query";
import { currentIdentityEpoch } from "~/lib/query-state";
import * as m from "~/paraglide/messages";
import { CasesProblemState } from "~/screens/assistant-cases";

/** Um texto do caso, como texto: nada dele vira marcação, imagem ou link. */
function CaseTextBlock(props: { text: string }) {
  return (
    <ScrollArea class="max-h-96 rounded-md border border-hairline">
      <p class="p-3 text-sm whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]" dir="auto">
        {props.text}
      </p>
    </ScrollArea>
  );
}

function PassageBlock(props: { passage: Passage }) {
  return (
    <div class="flex flex-col gap-1">
      <CaseTextBlock text={props.passage.text} />
      <For each={props.passage.extra}>
        {(line) => <p class="text-xs text-muted-foreground [overflow-wrap:anywhere]">{line}</p>}
      </For>
    </div>
  );
}

function Section(props: { children: JSX.Element; name: string; title: string }) {
  return (
    <section class="flex flex-col gap-2" data-case-section={props.name}>
      <h2 class="text-sm font-medium">{props.title}</h2>
      {props.children}
    </section>
  );
}

/** Uma parte que quase sempre não é preciso ler: fechada até a pessoa abrir. */
function FoldedSection(props: { children: JSX.Element; name: string; title: string }) {
  return (
    <section data-case-section={props.name}>
      <Details class="text-sm" label={props.title}>
        <div class="flex flex-col gap-3 pt-2">{props.children}</div>
      </Details>
    </section>
  );
}

function Step(props: { index: number; step: StepView }) {
  return (
    <li class="flex flex-col gap-1.5 border-b border-hairline p-3 last:border-b-0">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span class="text-muted-foreground tabular-nums">{props.index + 1}.</span>
        <span class="min-w-0 font-medium [overflow-wrap:anywhere]">{props.step.title}</span>
        <Badge class="max-w-full" variant={props.step.tone}>
          <span class="truncate">{props.step.outcome}</span>
        </Badge>
        <Show when={props.step.duration}>
          {(duration) => <span class="text-xs text-muted-foreground tabular-nums">{duration()}</span>}
        </Show>
      </div>
      <Show when={props.step.target}>
        {(target) => <p class="text-sm [overflow-wrap:anywhere]">{target()}</p>}
      </Show>
      <Show when={props.step.notes.length > 0}>
        <p class="text-xs text-muted-foreground [overflow-wrap:anywhere]">{props.step.notes.join(" · ")}</p>
      </Show>
      <Show when={props.step.arguments !== null}>
        <Details label={t(() => m.cases_step_arguments())}>
          <div class="pt-1.5">
            <CaseTextBlock text={props.step.arguments ?? ""} />
          </div>
        </Details>
      </Show>
      <Show when={props.step.written !== null}>
        <Details label={t(() => m.cases_step_written())}>
          <div class="pt-1.5">
            <CaseTextBlock text={props.step.written ?? ""} />
          </div>
        </Details>
      </Show>
    </li>
  );
}

/** O nome de uma página lida é um link só quando o servidor a lista para esta pessoa. */
function PageRead(props: { page: string }) {
  const place = () => {
    const [workspace = "", project = "", ...path] = props.page.split("/");
    return { path: path.join("/"), project, workspace };
  };
  const named = () => place().workspace !== "" && place().project !== "" && place().path !== "";
  const pagesQ = useQuery(() => ({
    enabled: named(),
    queryFn: () => listPages(place()),
    queryKey: ["pages", place().workspace, place().project],
    retry: false,
  }));
  const opens = () => named() && (pagesQ.data ?? []).some(({ path }) => path === place().path);
  return (
    <Show fallback={props.page} when={opens()}>
      <Link
        class="rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"
        params={{ _splat: place().path, project: place().project, workspace: place().workspace }}
        to="/s/$workspace/$project/pages/$"
      >
        {props.page}
      </Link>
    </Show>
  );
}

/** Por que o texto não foi apagado. O diálogo continua aberto. */
const MARK_ERRORS: Record<Exclude<CasesProblem, "missing">, () => string> = {
  failed: m.cases_failed_body,
  forbidden: m.cases_mark_refused,
  off: m.cases_mark_off,
  offline: m.cases_offline_body,
  page: m.cases_failed_body,
  unavailable: m.cases_unavailable_body,
};

export function AssistantCaseScreen(props: {
  /** A página da lista de onde a pessoa veio. */
  after?: string;
  id: string;
}) {
  const client = useQueryClient();
  const invalidate = useInvalidate();
  const caseQ = useCase(() => props.id);
  const availability = useCasesAvailability(() => true);
  const [confirming, setConfirming] = createSignal(false);
  const [marking, setMarking] = createSignal(false);
  const [markError, setMarkError] = createSignal<string | null>(null);

  const found = () => (caseQ.isError ? undefined : caseQ.data);
  const view = createMemo(() => {
    const detail = found();
    return detail && describeCase(detail, isAdminTier(tier()));
  });
  const text = () => view()?.text ?? null;
  const problem = () => {
    const known = casesProblem(caseQ.error, true);
    // Um engine sem a rota também responde 404; quem sabe disso é a consulta do menu.
    return known === "missing" && availability() === "off" ? "off" : known;
  };
  const when = () => {
    const detail = found();
    return detail ? formatDateTime(fromRfc3339(detail.at)) : t(() => m.cases_tech_id());
  };

  // O texto sumiu com a confirmação aberta (analisado ou vencido noutra aba): não há mais o
  // que apagar. É um efeito porque ler o dado na condição do diálogo prende a abertura dele
  // até uma releitura em curso responder.
  createEffect(
    () => text() === null,
    (gone) => {
      if (gone) setConfirming(false);
    },
  );

  const mark = exclusive(async () => {
    const id = props.id;
    const epoch = currentIdentityEpoch();
    setMarking(true);
    setMarkError(null);
    try {
      const left = await markCaseAnalyzed(id);
      // Outra pessoa entrou enquanto o servidor respondia: o caso não é dela.
      if (epoch !== currentIdentityEpoch()) return;
      // Uma leitura pedida antes traria o texto de volta.
      await client.cancelQueries({ queryKey: caseKey(id) });
      client.setQueryData(caseKey(id), left);
      setConfirming(false);
      invalidate(CASES_KEY);
    } catch (error) {
      if (epoch !== currentIdentityEpoch()) return;
      const why = casesProblem(error, true);
      if (why === "missing") {
        setConfirming(false);
        invalidate(CASES_KEY);
        void caseQ.refetch();
        return;
      }
      // Uma recusa pode ser de outra identidade: a sessão já está sendo conferida, e, se mudou,
      // o caso sai da tela e o diálogo com ele.
      setMarkError(t(() => MARK_ERRORS[why]()));
    } finally {
      setMarking(false);
    }
  });

  return (
    <Shell
      crumb={[
        { label: t(() => m.nav_assistant_cases()), search: { after: props.after }, to: "/assistant-cases" },
        { label: when() },
      ]}
      description={<span>{t(() => m.cases_subtitle())}</span>}
      heading={<span>{t(() => m.cases_title())}</span>}
      level="server"
    >
      <Switch>
        <Match when={caseQ.isError}>
          <CasesProblemState problem={problem()} onRetry={() => void caseQ.refetch()} />
        </Match>
        <Match when={view()}>
          {(shown) => (
            <article class="flex w-full max-w-4xl flex-col gap-6" data-testid="assistant-case">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <p class="min-w-0 py-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                  {shown().facts.join(" · ")}
                </p>
                <div class="flex flex-wrap items-start gap-2">
                  <CopyButton
                    class="font-normal"
                    copiedLabel={t(() => m.cases_copied())}
                    errorLabel={t(() => m.copy_failed())}
                    label={t(() => m.cases_copy())}
                    text={() => caseMarkdown(shown())}
                  />
                  <Show when={text()}>
                    <Button
                      type="button"
                      onClick={() => {
                        setMarkError(null);
                        setConfirming(true);
                      }}
                    >
                      {t(() => m.cases_mark())}
                    </Button>
                  </Show>
                </div>
              </div>

              <For each={shown().notes}>
                {(note) => (
                  <p class="text-sm" role="status">
                    {note}
                  </p>
                )}
              </For>

              <Section name="reasons" title={t(() => m.cases_section_why())}>
                <ul class="flex list-disc flex-col gap-1 pl-5 text-sm">
                  <For each={shown().reasons}>{(reason) => <li class="[overflow-wrap:anywhere]">{reason}</li>}</For>
                </ul>
              </Section>

              <Show when={text()}>
                {(said) => (
                  <>
                    <Section name="question" title={t(() => m.cases_section_question())}>
                      <PassageBlock passage={said().question} />
                    </Section>

                    <Show when={said().error !== null}>
                      <Section name="error" title={t(() => m.cases_section_error())}>
                        <p class="text-sm text-destructive [overflow-wrap:anywhere]">{said().error}</p>
                      </Section>
                    </Show>
                    <Show when={said().answer !== null || said().error === null}>
                      <Section name="answer" title={t(() => m.cases_section_answer())}>
                        <Show
                          fallback={<p class="text-sm text-muted-foreground">{t(() => m.cases_no_answer())}</p>}
                          when={said().answer !== null}
                        >
                          <CaseTextBlock text={said().answer ?? ""} />
                        </Show>
                      </Section>
                    </Show>

                    <Show when={said().comment !== null}>
                      <Section name="comment" title={t(() => m.cases_section_comment())}>
                        <CaseTextBlock text={said().comment ?? ""} />
                      </Section>
                    </Show>

                    <Show when={said().conversation.length > 0}>
                      <FoldedSection name="conversation" title={t(() => m.cases_section_conversation())}>
                        <For each={said().conversation}>
                          {(message) => (
                            <div class="flex flex-col gap-1">
                              <p class="text-xs font-medium">{message.who}</p>
                              <PassageBlock passage={message} />
                            </div>
                          )}
                        </For>
                      </FoldedSection>
                    </Show>

                    <Section name="steps" title={t(() => m.cases_section_steps())}>
                      <Show
                        fallback={<p class="text-sm text-muted-foreground">{t(() => m.cases_no_steps())}</p>}
                        when={said().steps.length > 0}
                      >
                        <ol class="flex flex-col rounded-md border border-hairline">
                          <For each={said().steps}>{(step, index) => <Step index={index()} step={step} />}</For>
                        </ol>
                      </Show>
                    </Section>

                    <Section name="pages" title={t(() => m.cases_section_pages())}>
                      <Show
                        fallback={<p class="text-sm text-muted-foreground">{t(() => m.cases_no_pages())}</p>}
                        when={said().pages.length > 0}
                      >
                        <ul class="flex flex-col gap-1 text-sm">
                          <For each={said().pages}>
                            {(page) => (
                              <li class="[overflow-wrap:anywhere]">
                                <PageRead page={page} />
                              </li>
                            )}
                          </For>
                        </ul>
                      </Show>
                    </Section>
                  </>
                )}
              </Show>

              <FoldedSection name="technical" title={t(() => m.cases_section_technical())}>
                <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
                  <For each={shown().technical}>
                    {(row) => (
                      <>
                        <dt>{row.label}</dt>
                        <dd class="text-foreground [overflow-wrap:anywhere]">{row.value}</dd>
                      </>
                    )}
                  </For>
                </dl>
              </FoldedSection>
            </article>
          )}
        </Match>
        <Match when={caseQ.isPending}>
          <div class="flex flex-col gap-3" data-testid="case-loading">
            <Skeleton class="h-4 w-1/2 rounded-md" />
            <Skeleton class="h-24 w-full max-w-4xl rounded-md" />
            <Skeleton class="h-24 w-full max-w-4xl rounded-md" />
          </div>
        </Match>
      </Switch>

      <Show when={confirming()}>
        <ConfirmDialog
          body={t(() => m.cases_mark_body())}
          confirmLabel={t(() => m.cases_mark_confirm())}
          destructive
          error={markError()}
          pending={marking()}
          title={t(() => m.cases_mark_title())}
          onClose={() => setConfirming(false)}
          onConfirm={() => void mark()}
        />
      </Show>
    </Shell>
  );
}
