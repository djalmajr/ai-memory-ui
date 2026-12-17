import { readFileSync } from "node:fs";
import { join } from "node:path";

import { credentials, expect } from "e2e";
import type { App, Screen } from "e2e";

// Credenciais semeadas pelo harness (arquivo ignorado, modo 600). Os testes
// leem usuário/senha só para montar o login e a chave de hook da fixture; os
// fills usam os handles de `credentials`, e nada de segredo vai para o log.
export interface SeededFile {
  baseUrl: string;
  workspace: string;
  project: string;
  otherProject?: string;
  sessions?: Array<{ id: string; cwd: string; prompt: string }>;
  otherSession?: { id: string; cwd: string; prompt: string };
  /** Sessão exclusiva do fixture de handoffs (`scope-handoffs-empty-filter`). */
  handoffSession?: { id: string; cwd: string; prompt: string };
  users: Record<string, { username: string; password: string; apiKey?: string }>;
}

// Esperas da fila assíncrona de hooks do engine (`POST /hook` responde
// `202 queued`): um `session-end` processado antes de a sessão existir é
// ignorado (`ignoring missing SessionEnd`), então a fixture só retorna
// quando a sessão existe e, se encerrada, tem `ended_at` preenchido. O
// endpoint que lista a sessão com `ended_at` é
// `GET /api/v1/workspaces/:ws/projects/:proj/sessions?include_open=true`
// (mesmo cliente da UI: `src/lib/scope-api.ts:46-52,212`; confirmado por
// sonda no engine descartável, inclusive com a apiKey da usuária comum).
const SESSION_APPEAR_TIMEOUT_MS = 30_000;
const SESSION_END_TIMEOUT_MS = 30_000;
const SESSION_END_RESEND_MS = 3_000;
const SESSION_POLL_INTERVAL_MS = 500;
const SESSION_PAGE_SIZE = 100;

interface SessionRow {
  session_id: string;
  cwd: string | null;
  ended_at: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Procura a sessão na lista paginada; `null` quando não está na lista. */
async function findSession(
  base: string,
  seeded: SeededFile,
  token: string,
  id: string,
): Promise<SessionRow | null> {
  for (let offset = 0; ; offset += SESSION_PAGE_SIZE) {
    const response = await fetch(
      `${base}/api/v1/workspaces/${seeded.workspace}/projects/${seeded.project}` +
        `/sessions?include_open=true&limit=${SESSION_PAGE_SIZE}&offset=${offset}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } },
    );
    if (!response.ok) {
      throw new Error(
        `consulta de sessões falhou: ${response.status} ao procurar a sessão ${id}`,
      );
    }
    const body = (await response.json()) as { sessions?: SessionRow[] };
    const rows = body.sessions ?? [];
    const found = rows.find((row) => row.session_id === id);
    if (found) return found;
    if (rows.length < SESSION_PAGE_SIZE) return null;
  }
}

export function seededCredentials(): SeededFile {
  const path =
    process.env.AIMUI_E2E_CREDENTIALS ??
    join(process.cwd(), ".tmp/e2e-engine/credentials.json");
  return JSON.parse(readFileSync(path, "utf8")) as SeededFile;
}

type CredentialName = "common" | "pwchange" | "firstlogin" | "root";

/** Login manual pela tela (usado onde não há sessão salva utilizável). */
export async function signIn(
  app: App,
  screen: Screen,
  name: CredentialName,
  passwordOverride?: string,
): Promise<void> {
  const user = credentials.user(name);
  await app.open("/login");
  await screen.getByTestId("login-username").fill(user.username);
  await screen
    .getByTestId("login-password")
    .fill(passwordOverride ?? user.password);
  await screen.getByTestId("login-submit").tap();
}

// Abre o menu do avatar (o botão leva o nome de exibição = usuário semeado).
export async function openAvatarMenu(screen: Screen, username: RegExp): Promise<void> {
  await screen.getByRole("button", username).tap();
  await screen.getByRole("button", "Sair").waitFor();
}

export async function signOutViaAvatar(screen: Screen, username: RegExp): Promise<void> {
  await openAvatarMenu(screen, username);
  await screen.getByRole("button", "Sair").tap();
  await expect(screen.getByTestId("login-username")).toBeVisible();
}

/**
 * Cria uma sessão via hook com a chave da usuária comum — a mesma sequência
 * do seed (`scripts/e2e-engine/seed.py`), mas escolhida pelo teste. Usada só
 * por jornadas que precisam de sessões próprias no engine descartável do
 * harness (o engine não garante quais sessões semeadas ficam abertas).
 * `end: false` deixa a sessão aberta (sem `session-end`).
 *
 * Determinística apesar da fila assíncrona de hooks: antes do `session-end`
 * espera a sessão aparecer na lista (`include_open=true`); depois espera o
 * `ended_at` ser preenchido e reenvia o `session-end` se ela continuar
 * aberta, com timeout e erro claro (um `session-end` processado antes da
 * sessão existir é ignorado pelo engine).
 */
export async function createHookSession(
  prompt: string,
  cwd: string,
  options: { end?: boolean } = {},
): Promise<{ id: string; cwd: string; prompt: string }> {
  const seeded = seededCredentials();
  const base = seeded.baseUrl.replace(/\/?web\/?$/, "");
  const token = seeded.users.common?.apiKey ?? "";
  const id = crypto.randomUUID();
  const query = new URLSearchParams({
    agent: "claude-code",
    cwd,
    project: seeded.project,
    workspace: seeded.workspace,
  });
  const wantEnd = options.end !== false;
  const postHook = async (
    event: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    const response = await fetch(`${base}/hook?event=${event}&${query.toString()}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "X-AI-Memory-Client": "hook-sh",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error(`hook ${event} falhou: ${response.status}`);
    }
    await response.arrayBuffer();
  };

  await postHook("session-start", { session_id: id, cwd, source: "startup", transcript_path: "" });
  await postHook("user-prompt", { session_id: id, cwd, prompt, transcript_path: "" });

  // Espera a sessão existir antes do session-end: o engine processa a fila
  // de forma assíncrona e um session-end chegaria antes dela (e seria
  // ignorado). Para sessão aberta, basta a sessão aparecer.
  const appearDeadline = Date.now() + SESSION_APPEAR_TIMEOUT_MS;
  for (;;) {
    const row = await findSession(base, seeded, token, id);
    if (row) break;
    if (Date.now() >= appearDeadline) {
      throw new Error(
        `createHookSession: a sessão ${id} (${cwd}) não apareceu na lista de ` +
          `sessões em ${SESSION_APPEAR_TIMEOUT_MS}ms (fila de hooks do engine)`,
      );
    }
    await sleep(SESSION_POLL_INTERVAL_MS);
  }

  if (!wantEnd) {
    return { id, cwd, prompt };
  }

  await postHook("session-end", { session_id: id, cwd, reason: "clear", transcript_path: "" });

  // Espera o encerramento; reenvia o session-end se a sessão continuar
  // aberta (o engine pode ter ignorado um envio anterior).
  const endDeadline = Date.now() + SESSION_END_TIMEOUT_MS;
  let lastSentAt = Date.now();
  for (;;) {
    const row = await findSession(base, seeded, token, id);
    if (row?.ended_at) {
      return { id, cwd, prompt };
    }
    const now = Date.now();
    if (now >= endDeadline) {
      throw new Error(
        `createHookSession: a sessão ${id} (${cwd}) não encerrou em ` +
          `${SESSION_END_TIMEOUT_MS}ms (ended_at vazio; a fila de hooks do ` +
          `engine pode ter ignorado o session-end)`,
      );
    }
    if (row && now - lastSentAt >= SESSION_END_RESEND_MS) {
      await postHook("session-end", { session_id: id, cwd, reason: "clear", transcript_path: "" });
      lastSentAt = now;
    }
    await sleep(SESSION_POLL_INTERVAL_MS);
  }
}

// ---------------------------------------------------------------------------
// Sessão root fora do browser (jornadas de escrita do admin): os testes
// criam e apagam os próprios dados na API do engine descartável do harness.
// O login usa a conta root do seed (arquivo ignorado, modo 600); nenhum
// segredo é impresso — os helpers só devolvem nomes/ids e descartam senhas.
//
// Superfície confirmada por sonda no engine descartável (porta 49413):
// - criação de usuário humano é `POST /admin/human-users` (a UI ainda chama
//   `POST /admin/users`, que devolve 405 — defeito registrado no relatório);
// - `POST /admin/write-page` cria workspace+projeto se não existirem;
// - mutações exigem o cookie `ai_memory_csrf` espelhado em `X-CSRF-Token`.

export interface EngineAdmin {
  /** Chamada autenticada em `/admin/*` (cookie de sessão + CSRF). Lança fora de 2xx. */
  call<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** Cria usuário humano no endpoint real do engine; a senha temporária é descartada. */
  createHumanUser(username: string): Promise<void>;
  /** Escreve uma página; `write-page` cria o workspace+projeto se ainda não existirem. */
  writePage(workspace: string, project: string, path: string, body: string): Promise<void>;
  /** Apaga um workspace com `force`; usado na limpeza dos dados criados pelo teste. */
  deleteWorkspace(workspace: string): Promise<void>;
}

export async function engineAdmin(): Promise<EngineAdmin> {
  const seeded = seededCredentials();
  const base = seeded.baseUrl.replace(/\/?web\/?$/, "");
  const root = seeded.users.root;
  const jar = new Map<string, string>();
  const absorb = (response: Response): void => {
    for (const raw of response.headers.getSetCookie()) {
      const [pair] = raw.split(";");
      const idx = pair.indexOf("=");
      if (idx > 0) jar.set(pair.slice(0, idx), pair.slice(idx + 1));
    }
  };
  const request = async (method: string, path: string, body?: unknown): Promise<Response> => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      Cookie: [...jar].map(([key, value]) => `${key}=${value}`).join("; "),
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const csrf = jar.get("ai_memory_csrf");
    if (csrf !== undefined && method !== "GET") headers["X-CSRF-Token"] = csrf;
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    absorb(response);
    return response;
  };

  const login = await request("POST", "/auth/login", {
    username: root.username,
    password: root.password,
  });
  if (!login.ok) {
    throw new Error(`engineAdmin: login root falhou: ${login.status}`);
  }
  await login.arrayBuffer();

  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await request(method, path, body);
    if (!response.ok) {
      const text = await response.text();
      throw new Error(
        `engineAdmin: ${method} ${path} falhou: ${response.status} ${text.slice(0, 200)}`,
      );
    }
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  };

  return {
    call,
    createHumanUser: async (username: string): Promise<void> => {
      await call("POST", "/admin/human-users", { username, role: "user" });
    },
    writePage: async (
      workspace: string,
      project: string,
      path: string,
      body: string,
    ): Promise<void> => {
      await call("POST", "/admin/write-page", {
        workspace,
        project,
        path,
        body,
        tier: "semantic",
        tags: [],
        pinned: false,
      });
    },
    deleteWorkspace: async (workspace: string): Promise<void> => {
      await call("POST", "/admin/delete-workspace", { workspace, force: true });
    },
  };
}
