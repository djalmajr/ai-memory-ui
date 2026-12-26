import { formatApproxDuration } from "~/lib/admin-api";
import { isRecord } from "~/lib/assistant-api";
import type { CaseDetail, CaseMessage, CaseStep, CaseSummary } from "~/lib/assistant-cases";
import { formatDateTime, fromRfc3339 } from "~/lib/datetime";
import { t } from "~/lib/i18n";
import { stepLabel } from "~/lib/step-label";
import * as m from "~/paraglide/messages";

// O caso em palavras. A tela e a cópia em Markdown saem daqui, então a cópia é o que
// está na tela.

export type Tone = "error" | "secondary" | "warning";

/** Um texto do caso, com o que vinha junto dele. */
export interface Passage {
  extra: string[];
  text: string;
}

export interface StepView {
  arguments: string | null;
  duration: string | null;
  notes: string[];
  outcome: string;
  /** O que foi buscado ou lido, quando os argumentos dizem. */
  target: string | null;
  title: string;
  tone: Tone;
  written: string | null;
}

export interface CaseView {
  /** Quando, onde, quem e a situação. */
  facts: string[];
  notes: string[];
  reasons: string[];
  /** `null` depois de analisado: o servidor apagou tudo isto. */
  text: {
    answer: string | null;
    comment: string | null;
    conversation: Array<Passage & { who: string }>;
    error: string | null;
    pages: string[];
    question: Passage;
    steps: StepView[];
  } | null;
  technical: Array<{ label: string; value: string }>;
}

export function durationText(ms: number | null): string | null {
  if (ms === null) return null;
  return ms < 1_000 ? t(() => m.cases_under_second()) : formatApproxDuration(ms);
}

/** O nome curto, para a tabela. */
export function reasonLabel(reason: string): string {
  switch (reason) {
    case "error":
      return t(() => m.cases_reason_error());
    case "step_cut":
      return t(() => m.cases_reason_step_cut());
    case "slow":
      return t(() => m.cases_reason_slow());
    case "not_found":
      return t(() => m.cases_reason_not_found());
    case "bad_answer":
      return t(() => m.cases_reason_bad_answer());
    default:
      return reason;
  }
}

function reasonSentence(reason: string): string {
  switch (reason) {
    case "error":
      return t(() => m.cases_why_error());
    case "step_cut":
      return t(() => m.cases_why_step_cut());
    case "slow":
      return t(() => m.cases_why_slow());
    case "not_found":
      return t(() => m.cases_why_not_found());
    case "bad_answer":
      return t(() => m.cases_why_bad_answer());
    default:
      return t(() => m.cases_why_unknown({ reason }));
  }
}

function errorSentence(code: string): string {
  if (code === "provider_error") return t(() => m.cases_error_provider());
  if (code === "turn_timeout") return t(() => m.cases_error_timeout());
  return t(() => m.cases_error_unknown({ code }));
}

export const statusText = ({ analyzed_at }: Pick<CaseSummary, "analyzed_at">): string =>
  t(() => (analyzed_at === null ? m.cases_status_open() : m.cases_status_analyzed()));

export const projectText = ({ project, workspace }: Pick<CaseSummary, "project" | "workspace">): string | null =>
  workspace !== null && project !== null ? `${workspace}/${project}` : null;

function stepTitle({ kind, name }: CaseStep): string {
  if (kind === "model") {
    if (name === "step") return t(() => m.cases_step_decide());
    if (name === "direction") return t(() => m.cases_step_direction());
    if (name === "answer") return t(() => m.cases_step_answer());
    return t(() => m.cases_step_model({ name }));
  }
  if (name === "notices") return t(() => m.cases_step_notices());
  const known = stepLabel(name);
  return known === t(() => m.assistant_step_unknown()) ? t(() => m.cases_step_tool({ name })) : known;
}

function outcome(end: string): { text: string; tone: Tone } {
  switch (end) {
    case "complete":
    case "ok":
      return { text: t(() => m.cases_end_done()), tone: "secondary" };
    case "cut":
      return { text: t(() => m.cases_end_cut()), tone: "warning" };
    case "error":
    case "failed":
      return { text: t(() => m.cases_end_failed()), tone: "error" };
    case "timeout":
      return { text: t(() => m.cases_end_timeout()), tone: "warning" };
    case "interrupted":
      return { text: t(() => m.cases_end_interrupted()), tone: "warning" };
    case "protocol":
      return { text: t(() => m.cases_end_protocol()), tone: "error" };
    case "not_found":
      return { text: t(() => m.cases_end_not_found()), tone: "warning" };
    case "not_permitted":
      return { text: t(() => m.cases_end_not_permitted()), tone: "warning" };
    case "unavailable":
      return { text: t(() => m.cases_end_unavailable()), tone: "warning" };
    case "repeated":
      return { text: t(() => m.cases_end_repeated()), tone: "secondary" };
    case "proposed":
      return { text: t(() => m.cases_end_proposed()), tone: "secondary" };
    default:
      return { text: end, tone: "secondary" };
  }
}

/** Os argumentos podem vir cortados: sem JSON inteiro, só o texto recolhido fala deles. */
function stepTarget(raw: string | null): string | null {
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const found = [parsed.query, parsed.path, parsed.operation].find((value) => typeof value === "string" && value !== "");
  return (found as string | undefined) ?? null;
}

function passage({ images, text }: CaseMessage, mentions: readonly string[] = []): Passage {
  const extra: string[] = [];
  if (images === 1) extra.push(t(() => m.cases_images_one()));
  else if (images > 1) extra.push(t(() => m.cases_images_n({ count: images })));
  if (mentions.length > 0) extra.push(t(() => m.cases_mentions({ names: mentions.join(", ") })));
  return { extra, text: text === "" ? t(() => m.cases_empty_text()) : text };
}

function roleText(role: string): string {
  if (role === "user") return t(() => m.cases_role_user());
  if (role === "assistant") return t(() => m.cases_role_assistant());
  return role;
}

function stepView(step: CaseStep): StepView {
  const { text, tone } = outcome(step.end);
  const notes: string[] = [];
  if (step.input_tokens !== null) notes.push(t(() => m.cases_step_tokens_in({ count: step.input_tokens! })));
  if (step.output_tokens !== null) notes.push(t(() => m.cases_step_tokens_out({ count: step.output_tokens! })));
  if (step.error_class !== null) notes.push(t(() => m.cases_step_error_class({ name: step.error_class! })));
  return {
    arguments: step.arguments,
    duration: durationText(step.duration_ms),
    notes,
    outcome: text,
    target: stepTarget(step.arguments),
    title: stepTitle(step),
    tone,
    written: step.written,
  };
}

/** `asker`: só quem administra vê casos de outras pessoas. */
export function describeCase(found: CaseDetail, asker: boolean): CaseView {
  const { case: text } = found;
  const technical: Array<[string, string | null]> = [
    [t(() => m.cases_tech_id()), found.id],
    [t(() => m.cases_tech_version()), found.version],
    [t(() => m.cases_tech_model()), found.model],
    [t(() => m.cases_tech_total()), found.duration_ms === null ? null : `${found.duration_ms} ms`],
    [t(() => m.cases_tech_model_time()), found.model_ms === null ? null : `${found.model_ms} ms`],
    [t(() => m.cases_tech_wait()), found.admission_wait_ms === null ? null : `${found.admission_wait_ms} ms`],
    [t(() => m.cases_tech_error()), text?.error ?? null],
  ];
  const facts = [
    formatDateTime(fromRfc3339(found.at)),
    projectText(found),
    asker ? found.asker : null,
    durationText(found.duration_ms),
    statusText(found),
  ];
  return {
    facts: facts.filter((fact): fact is string => fact !== null && fact !== ""),
    notes: [
      ...(text === null ? [t(() => m.cases_erased())] : []),
      ...(text?.truncated ? [t(() => m.cases_truncated())] : []),
    ],
    reasons: found.reasons.map(reasonSentence),
    technical: technical.flatMap(([label, value]) => (value === null ? [] : [{ label, value }])),
    text: text && {
      answer: text.answer === "" ? null : text.answer,
      comment: text.comment === "" ? null : text.comment,
      conversation: text.conversation.map((message) => ({ ...passage(message), who: roleText(message.role) })),
      error: text.error === null ? null : errorSentence(text.error),
      pages: text.pages_read,
      question: passage(text.question, text.mentions),
      steps: text.steps.map(stepView),
    },
  };
}

const longestRun = (text: string) => Math.max(0, ...[...text.matchAll(/`+/g)].map(([run]) => run.length));

/** A cerca é mais longa que qualquer uma do texto: ele não sai de dentro dela. */
function fenced(text: string, indent = ""): string {
  const fence = "`".repeat(Math.max(3, longestRun(text) + 1));
  return [`${fence}text`, ...text.split(/\r\n|\r|\n/), fence].map((line) => `${indent}${line}`).join("\n");
}

/** Só letras, números e pontuação que não é do Markdown. Um ponto colado no que vem depois
 * pode ser de um endereço, que alguns leitores transformam em link sozinhos. */
const PLAIN = /^(?!.*(?:\/\/|\.\S))[\p{L}\p{N}(][\p{L}\p{N} .,:;()/-]*$/u;

/** Um trecho curto que pode ter vindo do caso, numa linha só e sem virar marcação. */
function inline(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  if (PLAIN.test(line)) return line;
  const ticks = "`".repeat(longestRun(line) + 1);
  const space = line.startsWith("`") || line.endsWith("`") ? " " : "";
  return `${ticks}${space}${line}${space}${ticks}`;
}

export function caseMarkdown(view: CaseView): string {
  const { text } = view;
  const blocks: string[] = [`# ${t(() => m.cases_tech_id())}`, view.facts.map(inline).join(" · ")];
  const section = (title: string, ...body: string[]) => blocks.push(`## ${title}`, ...body);
  const spoken = ({ extra, text: said }: Passage) => [fenced(said), ...extra.map(inline)];

  blocks.push(...view.notes);
  section(t(() => m.cases_section_why()), view.reasons.map((reason) => `- ${inline(reason)}`).join("\n"));
  if (text) {
    section(t(() => m.cases_section_question()), ...spoken(text.question));
    if (text.error !== null) section(t(() => m.cases_section_error()), inline(text.error));
    if (text.answer !== null) section(t(() => m.cases_section_answer()), fenced(text.answer));
    else if (text.error === null) section(t(() => m.cases_section_answer()), t(() => m.cases_no_answer()));
    if (text.comment !== null) section(t(() => m.cases_section_comment()), fenced(text.comment));
    if (text.conversation.length > 0) {
      section(
        t(() => m.cases_section_conversation()),
        ...text.conversation.flatMap((message) => [`**${inline(message.who)}**`, ...spoken(message)]),
      );
    }
    section(
      t(() => m.cases_section_steps()),
      ...(text.steps.length === 0
        ? [t(() => m.cases_no_steps())]
        : text.steps.map((step, index) => {
            const said = [step.title, step.target, step.outcome, step.duration, ...step.notes];
            const lines = [`${index + 1}. ${said.flatMap((part) => (part === null ? [] : [inline(part)])).join(" · ")}`];
            for (const [label, value] of [
              [t(() => m.cases_step_arguments()), step.arguments],
              [t(() => m.cases_step_written()), step.written],
            ] as const) {
              if (value !== null) lines.push(`    ${label}:`, fenced(value, "    "));
            }
            return lines.join("\n\n");
          })),
    );
    section(
      t(() => m.cases_section_pages()),
      text.pages.length === 0 ? t(() => m.cases_no_pages()) : text.pages.map((page) => `- ${inline(page)}`).join("\n"),
    );
  }
  section(
    t(() => m.cases_section_technical()),
    view.technical.map(({ label, value }) => `- ${label}: ${inline(value)}`).join("\n"),
  );
  return `${blocks.join("\n\n")}\n`;
}
