// O que a tela diz de cada aviso. A frase é daqui, por `kind`; do servidor vêm só
// números e nomes. Um `kind` novo, ou sem o que a frase precisa, usa a genérica.

import type { AssistantNotice } from "~/lib/assistant-notices";
import { t, useLocale } from "~/lib/i18n";
import { formatBytes } from "~/lib/utils";
import * as m from "~/paraglide/messages";

type Said = Pick<AssistantNotice, "count" | "kind" | "params">;
type Name = (name: string) => string;

/** Quantos nomes a frase cita um a um. */
const NAMES_SHOWN = 3;

/** "a, b e c", ou "a, b, c e mais 4" além de `max`. */
export function listed(names: readonly string[], name: Name, max: number): string {
  const cited = names.slice(0, max).map(name);
  const left = names.length - cited.length;
  if (left > 0) cited.push(m.assistant_notice_more_names({ count: left }));
  return new Intl.ListFormat(useLocale(), { type: "conjunction" }).format(cited);
}

const amount = (value: number) => new Intl.NumberFormat(useLocale()).format(value);
const days = (value: number) =>
  new Intl.NumberFormat(useLocale(), { style: "unit", unit: "day", unitDisplay: "long" }).format(value);

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value : undefined);
const number = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

const SOURCES = new Map<string, () => string>([
  ["failed_summaries", () => m.assistant_notice_source_failed_summaries()],
  ["lint_warnings", () => m.assistant_notice_source_lint_warnings()],
  ["low_disk", () => m.assistant_notice_source_low_disk()],
  ["missing_embeddings", () => m.assistant_notice_source_missing_embeddings()],
  ["reclaimable_space", () => m.assistant_notice_source_reclaimable_space()],
  ["shared_project_name", () => m.assistant_notice_source_shared_project_name()],
  ["waiting_handoffs", () => m.assistant_notice_source_waiting_handoffs()],
  ["waiting_messages", () => m.assistant_notice_source_waiting_messages()],
  ["waiting_proposals", () => m.assistant_notice_source_waiting_proposals()],
]);

/** `undefined`: falta à frase algo que o servidor não mandou. */
type Sentence = (said: Said, name: Name) => string | undefined;

/** Um provedor cuja última chamada falhou. */
function provider(sentence: (inputs: { model: string }) => string): Sentence {
  return ({ params }, name) => {
    const model = text(params.model);
    if (model === undefined) return undefined;
    const status = number(params.http_status);
    const failed = sentence({ model: name(model) });
    return status === undefined ? failed : `${failed} ${m.assistant_notice_http_status({ status })}`;
  };
}

/** Uma fila parada há mais dias do que o servidor tolera. */
function waiting(
  one: (inputs: { days: string }) => string,
  many: (inputs: { count: string; days: string }) => string,
): Sentence {
  return ({ count, params }) => {
    const limit = number(params.days);
    if (limit === undefined) return undefined;
    return count === 1 ? one({ days: days(limit) }) : many({ count: amount(count), days: days(limit) });
  };
}

const SENTENCES = new Map<string, Sentence>([
  ["embedding_provider", provider((inputs) => m.assistant_notice_embedding_provider(inputs))],
  [
    "failed_summaries",
    waiting(
      (inputs) => m.assistant_notice_failed_summaries_one(inputs),
      (inputs) => m.assistant_notice_failed_summaries_n(inputs),
    ),
  ],
  [
    "lint_warnings",
    ({ count }) =>
      count === 1 ? m.assistant_notice_lint_warnings_one() : m.assistant_notice_lint_warnings_n({ count: amount(count) }),
  ],
  [
    "low_disk",
    ({ params }) => {
      const free = number(params.free_bytes);
      const total = number(params.total_bytes);
      if (free === undefined || total === undefined) return undefined;
      return m.assistant_notice_low_disk({ free: formatBytes(free), total: formatBytes(total) });
    },
  ],
  [
    "missing_embeddings",
    ({ count, params }) => {
      if (params.at_least === true) return m.assistant_notice_missing_embeddings_at_least({ count: amount(count) });
      if (count === 1) return m.assistant_notice_missing_embeddings_one();
      return m.assistant_notice_missing_embeddings_n({ count: amount(count) });
    },
  ],
  ["model_provider", provider((inputs) => m.assistant_notice_model_provider(inputs))],
  [
    "reclaimable_space",
    ({ params }) => {
      const free = number(params.reclaimable_bytes);
      const total = number(params.database_bytes);
      if (free === undefined || total === undefined) return undefined;
      return m.assistant_notice_reclaimable_space({ free: formatBytes(free), total: formatBytes(total) });
    },
  ],
  [
    "shared_project_name",
    ({ count, params }, name) => {
      const names = Array.isArray(params.projects) ? params.projects.filter((one) => typeof one === "string") : [];
      if (names.length < 2) return undefined;
      return m.assistant_notice_shared_project_name({ count: amount(count), projects: listed(names, name, NAMES_SHOWN) });
    },
  ],
  [
    "source_unavailable",
    ({ params }) => {
      const source = SOURCES.get(String(params.source));
      return source && m.assistant_notice_source_unavailable({ source: source() });
    },
  ],
  [
    "waiting_handoffs",
    waiting(
      (inputs) => m.assistant_notice_waiting_handoffs_one(inputs),
      (inputs) => m.assistant_notice_waiting_handoffs_n(inputs),
    ),
  ],
  [
    "waiting_messages",
    waiting(
      (inputs) => m.assistant_notice_waiting_messages_one(inputs),
      (inputs) => m.assistant_notice_waiting_messages_n(inputs),
    ),
  ],
  [
    "waiting_proposals",
    waiting(
      (inputs) => m.assistant_notice_waiting_proposals_one(inputs),
      (inputs) => m.assistant_notice_waiting_proposals_n(inputs),
    ),
  ],
]);

/** O que está acontecendo, com o número medido. `name` escreve cada nome. */
export function noticeText(notice: Said, name: Name): string {
  return t(
    () =>
      SENTENCES.get(notice.kind)?.(notice, name) ??
      (notice.count === 1
        ? m.assistant_notice_unknown_one()
        : m.assistant_notice_unknown_n({ count: amount(notice.count) })),
  );
}
