// O que o cartão diz de cada operação do catálogo. Uma operação sem texto aqui
// usa os genéricos: aparece e executa sem código novo.

import { ApiError } from "~/lib/api";
import type { AssistantOperationProposal } from "~/lib/assistant-api";
import type { ProposalFailure } from "~/lib/assistant-thread";
import { engineErrorText } from "~/lib/engine-errors";
import { t, useLocale } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

type Shown = Pick<AssistantOperationProposal, "operation" | "target">;

const TITLES = new Map<string, () => string>([
  ["approve_pending", () => m.assistant_operation_approve_pending()],
  ["commit", () => m.assistant_operation_commit()],
  ["compact", () => m.assistant_operation_compact()],
  ["embed", () => m.assistant_operation_embed()],
  ["forget_sweep", () => m.assistant_operation_forget_sweep()],
  ["lint", () => m.assistant_operation_lint()],
  ["merge_project", () => m.assistant_operation_merge_project()],
  ["move_project", () => m.assistant_operation_move_project()],
  ["rename_project", () => m.assistant_operation_rename_project()],
  ["reorg", () => m.assistant_operation_reorg()],
  ["reject_pending", () => m.assistant_operation_reject_pending()],
]);

export function operationTitle(operation: string): string {
  const own = TITLES.get(operation);
  return t(own ?? (() => m.assistant_operation_unknown({ id: operation })));
}

/** Um nome dentro de uma frase, isolado: uma marca de direção nele não troca a
 * ordem do resto, que diz qual projeto some. */
export function quoted(name: string): string {
  return `“\u2068${name}\u2069”`;
}

const text = (target: Shown["target"], key: string): string => String(target[key] ?? "");

export interface OperationFact {
  label: string;
  value: string;
}

export interface OperationBrief {
  /** O que acontece, no lugar do resumo do servidor, que vem em inglês. */
  explains: string;
  facts: OperationFact[];
}

const BRIEFS = new Map<string, (target: Shown["target"]) => OperationBrief>([
  [
    "merge_project",
    (target) => ({
      explains: m.assistant_operation_merge_explains({
        from: quoted(text(target, "from")),
        into: quoted(text(target, "into")),
      }),
      facts: [
        { label: m.assistant_operation_fact_gone(), value: named(target, "from") },
        { label: m.assistant_operation_fact_stays(), value: named(target, "into") },
        { label: m.assistant_operation_fact_workspace(), value: text(target, "workspace") },
      ],
    }),
  ],
  [
    "move_project",
    (target) => ({
      explains: m.assistant_operation_move_explains(),
      facts: [
        { label: m.assistant_operation_fact_project(), value: text(target, "project") },
        { label: m.assistant_operation_fact_workspace_now(), value: text(target, "workspace") },
        { label: m.assistant_operation_fact_workspace_new(), value: text(target, "to_workspace") },
      ],
    }),
  ],
  [
    "rename_project",
    (target) => ({
      explains: m.assistant_operation_rename_explains(),
      facts: [
        { label: m.assistant_operation_fact_name_now(), value: text(target, "project") },
        { label: m.assistant_operation_fact_name_new(), value: text(target, "to") },
        { label: m.assistant_operation_fact_workspace(), value: text(target, "workspace") },
      ],
    }),
  ],
]);

/** Dois projetos que se escrevem igual só se distinguem pelo id. */
function named(target: Shown["target"], key: "from" | "into"): string {
  const alike = text(target, "from").normalize("NFKC").toLowerCase() === text(target, "into").normalize("NFKC").toLowerCase();
  return alike ? `${text(target, key)} (${text(target, `${key}_project_id`)})` : text(target, key);
}

/** `null` quando o cartão mostra o resumo que veio na proposta. */
export function operationBrief({ operation, target }: Shown): OperationBrief | null {
  useLocale();
  return BRIEFS.get(operation)?.(target) ?? null;
}

/** O alvo em uma linha. */
export function operationTarget({ operation, target }: Shown): string {
  const at = (workspace: string, project: string) => `${text(target, workspace)}/${text(target, project)}`;
  if (operation === "merge_project") return `${at("workspace", "from")} → ${at("workspace", "into")}`;
  if (operation === "move_project") return `${at("workspace", "project")} → ${at("to_workspace", "project")}`;
  if (operation === "rename_project") return `${at("workspace", "project")} → ${at("workspace", "to")}`;
  const values = Object.values(target).filter((value) => value !== null);
  if (values.length === 0) return t(() => m.assistant_operation_target_server());
  if (Object.hasOwn(target, "workspace") && Object.hasOwn(target, "project")) {
    return `${at("workspace", "project")}/${text(target, "path")}`;
  }
  return values.join(" · ");
}

/** O alvo na linha do cartão recolhido: só o que distingue uma ação da outra. */
export function operationShortTarget(shown: Shown): string {
  const { operation, target } = shown;
  if (operation === "merge_project") return `${text(target, "from")} → ${text(target, "into")}`;
  if (operation === "move_project") return `${text(target, "project")} → ${text(target, "to_workspace")}`;
  if (operation === "rename_project") return `${text(target, "project")} → ${text(target, "to")}`;
  return operationTarget(shown);
}

/** `null` quando não há o que dizer: a operação não muda conteúdo de ninguém. */
export function undoText(undo: string | undefined): string | null {
  if (undo === undefined || undo === "not_needed") return null;
  if (undo === "checkpoint") return t(() => m.assistant_operation_undo_checkpoint());
  if (undo === "inverse") return t(() => m.assistant_operation_undo_inverse());
  if (undo === "none") return t(() => m.assistant_operation_undo_none());
  return t(() => m.assistant_operation_undo_unknown());
}

/** As recusas 409 das rotas de projeto, na ordem em que são testadas. */
const CONFLICTS: ReadonlyArray<[RegExp, () => string]> = [
  [/open session|active session/i, () => m.assistant_operation_error_session_open()],
  [/managed run/i, () => m.assistant_operation_error_agent_running()],
  [/already holds a project/i, () => m.assistant_operation_error_name_taken()],
  [/changed while/i, () => m.assistant_operation_error_changed()],
  [/case or Unicode|duplicate|page path/i, () => m.assistant_operation_error_page_repeated()],
];

export interface FailedAttempt {
  /** Uma tentativa anterior ficou sem resposta certa. */
  maybeDone: boolean;
  operation: string;
  /** Era a execução, e não a prévia. */
  ran: boolean;
}

/** O alvo não está mais onde estava, ou o nome novo já existe: é também o que se
 * vê quando a tentativa anterior deu certo. */
function looksDone(status: number, said: string): boolean {
  if (status === 404) return /project/i.test(said);
  return status === 422 ? /already taken/i.test(said) : status === 409 && /already holds a project/i.test(said);
}

/** Por que não deu certo, em linguagem de gente. */
export function operationFailureText(failure: ProposalFailure, { maybeDone, operation, ran }: FailedAttempt): string {
  const { code, status } = failure;
  const said = failure.message ?? code ?? "";
  if (maybeDone && looksDone(status, said)) return t(() => m.assistant_operation_error_maybe_done());
  if (status === 409 && operation === "reject_pending") return t(() => m.assistant_operation_error_already_decided());
  // O pedido pode ter chegado, e a operação, terminado. Um 503 não a começou.
  if (ran && code === "network") return t(() => m.assistant_operation_error_network_unconfirmed());
  if (ran && [500, 502, 504].includes(status)) return t(() => m.assistant_operation_error_unconfirmed());
  if (code === "network") return t(() => m.assistant_operation_network_error());
  if (code === "unreadable") return t(() => m.assistant_operation_error_unreadable());
  if (status === 0) return said || t(() => m.assistant_operation_server_error());
  if (status === 403) return t(() => m.assistant_operation_error_forbidden());
  if (status === 404 && /project/i.test(said)) return t(() => m.assistant_operation_error_project_gone());
  if (status === 409) {
    const known = CONFLICTS.find(([pattern]) => pattern.test(said));
    return t(known ? known[1] : () => m.assistant_operation_error_conflict());
  }
  if (status === 422 && /already taken/i.test(said)) return t(() => m.assistant_operation_error_name_taken());
  return engineErrorText(new ApiError(status, said || t(() => m.assistant_operation_server_error())));
}
