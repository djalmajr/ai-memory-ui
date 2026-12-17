import { ApiError } from "~/lib/api";
import { t } from "~/lib/i18n";
import * as m from "~/paraglide/messages";

// Mensagens de recusa do engine chegam em inglês cru ("page not found",
// "admin operation is root-only in multi-user mode", …) e vazavam para telas
// em pt-BR/es (r4-F7, r6b-F5, r8-F7, r9-F5, r10-F5, r12-F10, r12-F13). Este
// módulo classifica o erro e o resolve para a chave i18n correspondente; a
// renderização com o texto original em `<details>` (mensagem desconhecida)
// vive em `~/components/engine-error`.

/** Chave de catálogo (sem o prefixo do Paraglide) para cada recusa conhecida. */
export type EngineErrorKey =
  | "engine_error_page_not_found"
  | "engine_error_workspace_not_found"
  | "engine_error_project_not_found"
  | "engine_error_admin_root_only"
  | "engine_error_invalid_credentials"
  | "engine_error_unknown";

export interface EngineErrorMapping {
  /** `engine_error_unknown` quando o engine devolveu algo fora do mapa. */
  key: EngineErrorKey;
  /** Texto cru do engine (o que o servidor disse), sempre preservado. */
  original: string;
}

// Ordem importa: a mensagem de projeto contém "not found" e a de workspace
// também — os padrões específicos primeiro.
const PATTERNS: ReadonlyArray<{ key: EngineErrorKey; pattern: RegExp }> = [
  { key: "engine_error_project_not_found", pattern: /project\s+'.*'\s+not\s+found\s+in\s+workspace/i },
  { key: "engine_error_workspace_not_found", pattern: /workspace\s+'.*'\s+not\s+found/i },
  { key: "engine_error_page_not_found", pattern: /page\s+not\s+found/i },
  { key: "engine_error_admin_root_only", pattern: /root-only/i },
  { key: "engine_error_invalid_credentials", pattern: /invalid\s+credentials/i },
];

/** Texto cru de um erro desconhecido (ApiError, Error ou outro valor). */
export function errorOriginalText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * Classifica um erro pelo texto: padrão conhecido → chave i18n; qualquer
 * outro texto → `engine_error_unknown` com o original preservado. A
 * classificação não olha o tipo: `signIn`/`recovery` lançam `Error` puro com
 * a mensagem do engine. O rótulo "servidor recusou" (e o `<details>` do
 * `EngineError`) só vale para `ApiError`; o chamador decide o que fazer com
 * os demais (`engineErrorText` mantém o texto original).
 */
export function classifyEngineError(error: unknown): EngineErrorMapping {
  const original = errorOriginalText(error);
  for (const { key, pattern } of PATTERNS) {
    if (pattern.test(original)) return { key, original };
  }
  return { key: "engine_error_unknown", original };
}

/**
 * Mensagem localize da recusa: conhecida → texto do catálogo no idioma
 * ativo; desconhecida e `ApiError` → "O servidor recusou a operação." (o
 * texto original fica no `<details>` do `EngineError`, que é o caminho com
 * JSX; slots de string não têm como mostrar o detalhe). Outros erros sem
 * padrão conhecido (rede, TypeError…) mantêm o texto original — não são
 * recusa do servidor. A classificação é pelo texto: `signIn`/`recovery` de
 * `~/lib/auth` lançam `Error` puro com a mensagem do engine (r12-F10).
 */
export function localizeEngineErrorKey(key: EngineErrorKey): string {
  switch (key) {
    case "engine_error_page_not_found":
      return t(() => m.engine_error_page_not_found());
    case "engine_error_workspace_not_found":
      return t(() => m.engine_error_workspace_not_found());
    case "engine_error_project_not_found":
      return t(() => m.engine_error_project_not_found());
    case "engine_error_admin_root_only":
      return t(() => m.engine_error_admin_root_only());
    case "engine_error_invalid_credentials":
      return t(() => m.engine_error_invalid_credentials());
    default:
      return t(() => m.engine_error_unknown());
  }
}

export function engineErrorText(error: unknown): string {
  const mapped = classifyEngineError(error);
  if (mapped.key !== "engine_error_unknown") return localizeEngineErrorKey(mapped.key);
  if (error instanceof ApiError) return t(() => m.engine_error_unknown());
  return mapped.original;
}