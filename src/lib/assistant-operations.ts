// Catálogo de operações do assistente (`GET /assistant/operations`) e o pedido
// que cada proposta vira. O método, o caminho e o lugar de cada campo vêm
// daqui; do evento da conversa só se usam o id da operação, o alvo e o corpo.

import {
  apiErrorFrom,
  isOperationValue,
  isRecord,
  type AssistantOperationProposal,
  type OperationValue,
} from "~/lib/assistant-api";
import { API_ROOT, BASE_PATH } from "~/lib/base-path";

const METHODS = ["POST", "PUT", "PATCH", "DELETE"] as const;
const PLACES = ["body", "path", "query"] as const;

export type OperationMethod = (typeof METHODS)[number];

interface OperationArgument {
  maxChars: number | null;
  name: string;
  required: boolean;
  type: string;
}

interface RequestField {
  /** O argumento de onde vem o valor; `null` num valor fixo. */
  argument: OperationArgument | null;
  name: string;
  place: (typeof PLACES)[number];
  value: OperationValue;
}

export interface CatalogOperation {
  group: string;
  id: string;
  method: OperationMethod;
  path: string;
  permission: string;
  /** O trecho do corpo que muda para pedir a prévia; `null` sem prévia. */
  preview: Record<string, OperationValue> | null;
  request: RequestField[];
  secret: boolean;
  /** O campo do alvo que a pessoa digita; `null` quando basta o botão. */
  typedField: string | null;
  /** Só informa: um valor que a tela não conhece não esconde a operação. */
  undo: string;
  /** O servidor pede uma confirmação que esta tela não conhece: não executa. */
  unsupported: boolean;
}

export interface OperationRequest {
  /** Ausente quando nenhum campo vai no corpo. */
  body?: string;
  method: OperationMethod;
  /** Com o prefixo do servidor, na mesma origem. */
  url: string;
}

export const OPERATIONS_KEY = ["assistant", "operations"];

const NAME = /^[a-z][a-z0-9_]*$/i;
const SEGMENT = /^(?:[a-z0-9_-]+|\{([a-z][a-z0-9_]*)\})$/i;
const ROOTS = ["/admin/", "/management/v1/"];

function oneOf<T extends string>(known: readonly T[], value: unknown): value is T {
  return known.includes(value as T);
}

/** Os `{campo}` do caminho, ou `null` se ele não é uma rota de administração. */
function placeholders(path: string): string[] | null {
  const root = ROOTS.find((prefix) => path.startsWith(prefix));
  if (!root) return null;
  const names: string[] = [];
  for (const segment of path.slice(root.length).split("/")) {
    const match = SEGMENT.exec(segment);
    if (!match) return null;
    if (match[1]) names.push(match[1]);
  }
  return names;
}

function parseArgument(value: unknown): OperationArgument | null {
  if (!isRecord(value)) return null;
  const { max_chars: maxChars, name, required, type } = value;
  if (typeof name !== "string" || typeof type !== "string" || typeof required !== "boolean") return null;
  if (maxChars !== null && !(Number.isInteger(maxChars) && (maxChars as number) > 0)) return null;
  return { maxChars: maxChars as number | null, name, required, type };
}

function parseField(value: unknown, known: readonly OperationArgument[]): RequestField | null {
  if (!isRecord(value)) return null;
  const { argument: source, in: place, name } = value;
  if (typeof name !== "string" || !NAME.test(name) || !oneOf(PLACES, place)) return null;
  const fixed = Object.hasOwn(value, "value");
  if (fixed === Object.hasOwn(value, "argument")) return null;
  if (fixed) {
    return isOperationValue(value.value) ? { argument: null, name, place, value: value.value } : null;
  }
  const argument = known.find((item) => item.name === source);
  return argument ? { argument, name, place, value: null } : null;
}

function all<T>(values: readonly unknown[], parse: (value: unknown) => T | null): T[] | null {
  const parsed = values.map(parse);
  return parsed.includes(null) ? null : (parsed as T[]);
}

function parseOperation(value: unknown): CatalogOperation | null {
  if (!isRecord(value) || !Array.isArray(value.arguments) || !Array.isArray(value.request)) return null;
  const { confirmation, group, id, method, path, permission, preview, secret, typed_field: typed, undo } = value;
  if (typeof id !== "string" || !NAME.test(id)) return null;
  if (typeof group !== "string" || typeof permission !== "string" || typeof secret !== "boolean") return null;
  if (typeof path !== "string" || !oneOf(METHODS, method) || typeof undo !== "string") return null;

  const known = all(value.arguments, parseArgument);
  const request = known && all(value.request, (field) => parseField(field, known));
  if (!request || new Set(request.map(({ name }) => name)).size !== request.length) return null;

  const inPath = request.filter(({ place }) => place === "path").map(({ name }) => name);
  if (placeholders(path)?.sort().join() !== inPath.sort().join()) return null;

  if (typeof confirmation !== "string") return null;
  if (confirmation === "typed" && (typeof typed !== "string" || typed === "")) return null;
  if (confirmation === "button" && typed !== null) return null;
  if (preview !== null) {
    if (!isRecord(preview) || Object.keys(preview).length === 0) return null;
    // Uma prévia que não troca um valor fixo do corpo seria a própria execução.
    const differs = ([name, changed]: [string, unknown]) =>
      isOperationValue(changed) &&
      request.some(
        (field) => field.name === name && field.place === "body" && field.argument === null && field.value !== changed,
      );
    if (!Object.entries(preview).every(differs)) return null;
  }
  return {
    group,
    id,
    method,
    path,
    permission,
    preview: preview as CatalogOperation["preview"],
    request,
    secret,
    typedField: confirmation === "typed" ? (typed as string) : null,
    undo,
    unsupported: confirmation !== "typed" && confirmation !== "button",
  };
}

/** Só as entradas que a tela sabe executar com segurança. Um id repetido não diz
 * qual das rotas vale: nenhuma das duas entra. */
export function parseCatalog(payload: unknown): CatalogOperation[] {
  if (!isRecord(payload) || !Array.isArray(payload.operations)) {
    throw new Error("operations catalog out of contract");
  }
  const entries: unknown[] = payload.operations;
  const times = new Map<unknown, number>();
  for (const entry of entries) {
    if (isRecord(entry)) times.set(entry.id, (times.get(entry.id) ?? 0) + 1);
  }
  return entries
    .map(parseOperation)
    .filter((operation): operation is CatalogOperation => operation !== null && times.get(operation.id) === 1);
}

export async function assistantOperations(): Promise<CatalogOperation[]> {
  const response = await fetch(`${API_ROOT}/assistant/operations`, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) throw await apiErrorFrom(response);
  return parseCatalog(await response.json());
}

function fits(argument: OperationArgument, value: OperationValue): boolean {
  if (value === null) return !argument.required;
  if (argument.type === "boolean") return typeof value === "boolean";
  if (argument.type === "integer" || argument.type === "number") return typeof value === "number";
  if (typeof value !== "string") return false;
  if (argument.required && value.trim() === "") return false;
  return argument.maxChars === null || Array.from(value).length <= argument.maxChars;
}

/** O valor num segmento do caminho. O navegador resolve `..` antes de enviar, e um
 * intermediário pode decodificar o segmento: nada que mude a rota passa. */
function pathSegment(value: OperationValue): string | null {
  if (typeof value !== "string" || value === "") return null;
  if (/[?#\\\u0000-\u001f]|%(?:2[ef3]|3f|5c)/i.test(value)) return null;
  if (value.split("/").some((part) => part === "" || part === "." || part === "..")) return null;
  return encodeURIComponent(value);
}

/** Argumentos que dizem onde a operação age: o cartão tem de mostrar todos. */
const PLACE_TYPES = ["workspace", "project_name", "project"];

/** O que o cartão mostra (`target`) é o que o pedido leva (`body`). O argumento
 * `project` vai por id, e o alvo guarda também o nome, com o nome do argumento. */
function sameAsShown({ argument, name }: RequestField, value: OperationValue, target: AssistantOperationProposal["target"]): boolean {
  const byId = argument?.type === "project";
  const shown = [name, ...(argument && !byId ? [argument.name] : [])].filter((key) => Object.hasOwn(target, key));
  if (byId && (typeof target[argument.name] !== "string" || target[argument.name] === "")) return false;
  if (argument && PLACE_TYPES.includes(argument.type) && shown.length === 0) return false;
  return shown.every((key) => target[key] === value);
}

/** O pedido de uma proposta, ou `null` se ela não confere com o catálogo. */
export function buildRequest(
  operation: CatalogOperation,
  { body, target }: Pick<AssistantOperationProposal, "body" | "target">,
  preview = false,
): OperationRequest | null {
  if (operation.unsupported || (preview && !operation.preview)) return null;
  const { request } = operation;
  if (Object.keys(body).length !== request.length) return null;
  if (operation.typedField !== null && !typedValue(operation, target)) return null;

  let path = operation.path;
  const query = new URLSearchParams();
  const sent: Record<string, OperationValue> = {};
  for (const field of request) {
    const { argument, name, place } = field;
    if (!Object.hasOwn(body, name)) return null;
    const value = body[name]!;
    if (argument ? !fits(argument, value) : value !== field.value) return null;
    if (!sameAsShown(field, value, target)) return null;
    if (place === "body") {
      sent[name] = value;
    } else if (value === null) {
      return null;
    } else if (place === "query") {
      query.set(name, String(value));
    } else {
      const segment = pathSegment(value);
      if (segment === null) return null;
      path = path.replace(`{${name}}`, () => segment);
    }
  }
  if (preview) Object.assign(sent, operation.preview);

  const url = `${BASE_PATH}${path}${query.size > 0 ? `?${query}` : ""}`;
  return {
    method: operation.method,
    url,
    ...(request.some(({ place }) => place === "body") && { body: JSON.stringify(sent) }),
  };
}

/** O que a pessoa precisa digitar; `null` quando o alvo não tem o campo. */
export function typedValue(
  { typedField }: CatalogOperation,
  target: AssistantOperationProposal["target"],
): string | null {
  if (typedField === null || !Object.hasOwn(target, typedField)) return null;
  const value = target[typedField];
  return typeof value === "string" && value !== "" ? value : null;
}
