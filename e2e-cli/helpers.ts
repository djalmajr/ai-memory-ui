import { readFileSync } from "node:fs";
import { join } from "node:path";

import { credentials, expect, test } from "e2e";
import type { App, Locator, Screen } from "e2e";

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
  /** Projeto restrito que o membro somente leitura (`reader`) lê. */
  readonlyProject?: string;
  /** Só com `AIMUI_E2E_ENGINE_BIN`: o stub do modelo e o engine sem provedor. */
  assistant?: { stubUrl: string; plainUrl: string };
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

type CredentialName = "common" | "pwchange" | "firstlogin" | "root" | "reader";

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
  await screen.getByRole("menuitem", "Sair").waitFor();
}

export async function signOutViaAvatar(screen: Screen, username: RegExp): Promise<void> {
  await openAvatarMenu(screen, username);
  await screen.getByRole("menuitem", "Sair").tap();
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

// ---- helpers das ações de escrita (fatia #32b) ----
// Sessão de API do root (cookie + CSRF), para o teste criar o próprio dado no
// engine descartável: projeto (write-page), proposta (curator stage), chave de
// hook do root e limpeza de chaves antigas. Mesma sequência do `seed.py`
// (login via /auth/login, CSRF no cookie `ai_memory_csrf`); nenhuma credencial
// sai daqui para o log.

export interface RootApi {
  base: string;
  call<T = unknown>(method: string, path: string, body?: unknown): Promise<T>;
}

export async function rootApi(): Promise<RootApi> {
  const seeded = seededCredentials();
  const base = seeded.baseUrl.replace(/\/?web\/?$/, "");
  const user = seeded.users.root;
  if (!user) throw new Error("rootApi: o seed não gravou a credencial root");
  let cookie = "";
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(cookie ? { Cookie: cookie } : {}),
    };
    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      const csrf = /(?:^|;\s*)ai_memory_csrf=([^;]+)/.exec(cookie)?.[1];
      if (csrf) headers["X-CSRF-Token"] = decodeURIComponent(csrf);
    }
    const response = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookies = response.headers.getSetCookie?.() ?? [];
    if (setCookies.length > 0) {
      cookie = setCookies.map((entry) => entry.split(";")[0]).join("; ");
    }
    if (!response.ok) {
      const text = (await response.text()).slice(0, 200);
      throw new Error(`rootApi: ${method} ${path} falhou: ${response.status} ${text}`);
    }
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  };
  await call("POST", "/auth/login", {
    username: user.username,
    password: user.password,
  });
  return { base, call };
}

/** Cria (ou reaproveita) o projeto do teste escrevendo a primeira página. */
export async function writeTestPage(
  api: RootApi,
  project: string,
  path: string,
  body: string,
): Promise<void> {
  await api.call("POST", "/admin/write-page", {
    body,
    project,
    path,
    tier: "semantic",
    workspace: seededCredentials().workspace,
  });
}

/**
 * Estagia uma proposta pendente determinística (rule-based, sem LLM): o
 * engine estagia UMA proposta por caminho de alvo — rodar de novo com a
 * mesma pendência volta `skipped`. Usar após decidir a anterior.
 */
export async function stageCuratorProposal(api: RootApi, project: string): Promise<string> {
  const result = await api.call<{
    proposal_ids?: string[];
    skipped?: Array<{ target_path: string; reason: string }>;
  }>("POST", "/admin/curator", {
    project,
    stage: true,
    workspace: seededCredentials().workspace,
  });
  const id = result.proposal_ids?.[0];
  if (!id) {
    throw new Error(
      `stageCuratorProposal: o engine não estagiou proposta em ${project}: ` +
        JSON.stringify(result.skipped ?? []),
    );
  }
  return id;
}

/** Aguarda o motor criar o handoff aberto da sessão de teste (fila assíncrona). */
export async function waitForOpenHandoff(
  api: RootApi,
  project: string,
  cwd: string,
): Promise<void> {
  const workspace = seededCredentials().workspace;
  const deadline = Date.now() + 30_000;
  for (;;) {
    const result = await api.call<{ handoffs?: Array<{ cwd?: string }> }>(
      "GET",
      `/api/v1/workspaces/${workspace}/projects/${project}/handoffs?all_owners=true&state=open&limit=50`,
    );
    if ((result.handoffs ?? []).some((handoff) => handoff.cwd === cwd)) return;
    if (Date.now() >= deadline) {
      throw new Error(
        `waitForOpenHandoff: o motor não criou handoff aberto para ${cwd} em 30s`,
      );
    }
    await sleep(500);
  }
}

/** Procura a sessão num projeto próprio nas listas paginadas; `null` se não está. */
async function findSessionIn(
  base: string,
  project: string,
  token: string,
  id: string,
): Promise<SessionRow | null> {
  const workspace = seededCredentials().workspace;
  for (let offset = 0; ; offset += SESSION_PAGE_SIZE) {
    const response = await fetch(
      `${base}/api/v1/workspaces/${workspace}/projects/${project}` +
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

/**
 * Variante de `createHookSession` com projeto e token próprios: as jornadas de
 * escrita criam as sessões num projeto do próprio teste (nunca em `e2e-proj`)
 * e, no handoff de root, com a chave do root (a posse da sessão — e do
 * handoff criado ao encerrá-la — vem da chave usada nos hooks).
 */
export async function createHookSessionIn(
  project: string,
  prompt: string,
  cwd: string,
  options: { end?: boolean; token?: string } = {},
): Promise<{ id: string; cwd: string; prompt: string }> {
  const seeded = seededCredentials();
  const base = seeded.baseUrl.replace(/\/?web\/?$/, "");
  const token = options.token ?? seeded.users.common?.apiKey ?? "";
  const id = crypto.randomUUID();
  const query = new URLSearchParams({
    agent: "claude-code",
    cwd,
    project,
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

  const appearDeadline = Date.now() + SESSION_APPEAR_TIMEOUT_MS;
  for (;;) {
    const row = await findSessionIn(base, project, token, id);
    if (row) break;
    if (Date.now() >= appearDeadline) {
      throw new Error(
        `createHookSessionIn: a sessão ${id} (${cwd}) não apareceu na lista de ` +
          `sessões em ${SESSION_APPEAR_TIMEOUT_MS}ms (fila de hooks do engine)`,
      );
    }
    await sleep(SESSION_POLL_INTERVAL_MS);
  }

  if (!wantEnd) {
    return { id, cwd, prompt };
  }

  await postHook("session-end", { session_id: id, cwd, reason: "clear", transcript_path: "" });

  const endDeadline = Date.now() + SESSION_END_TIMEOUT_MS;
  let lastSentAt = Date.now();
  for (;;) {
    const row = await findSessionIn(base, project, token, id);
    if (row?.ended_at) {
      return { id, cwd, prompt };
    }
    const now = Date.now();
    if (now >= endDeadline) {
      throw new Error(
        `createHookSessionIn: a sessão ${id} (${cwd}) não encerrou em ` +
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

/** Cria uma chave de API do root (hook attribution) e devolve o token. */
export async function createRootApiKey(api: RootApi, label: string): Promise<string> {
  const seeded = seededCredentials();
  const created = await api.call<{ token?: string }>("POST", "/admin/api-credentials", {
    label,
    username: seeded.users.root?.username ?? "",
  });
  if (!created.token) throw new Error("createRootApiKey: o engine não devolveu o token da chave");
  return created.token;
}

/** Revoga chaves ativas criadas por rodadas anteriores com o mesmo prefixo. */
export async function revokeApiKeysByLabelPrefix(api: RootApi, prefix: string): Promise<number> {
  const listed = await api.call<{
    credentials?: Array<{ id: string; label?: string; revoked_at?: string | null }>;
  }>("GET", "/admin/api-credentials");
  let revoked = 0;
  for (const cred of listed.credentials ?? []) {
    if (cred.revoked_at != null) continue;
    if (!cred.label?.startsWith(prefix)) continue;
    await api.call("POST", `/admin/api-credentials/${cred.id}/revoke`);
    revoked += 1;
  }
  return revoked;
}

/**
 * Apaga um projeto criado pelo teste (`POST /admin/purge-project`, force):
 * páginas, sessões, observações e handoffs do projeto. Os commits de wiki do
 * projeto ficam no histórico git (o purge também commita) — a limpeza remove
 * o projeto da lista (fan-out de `/admin/sessions/by-agent` etc.), não o
 * histórico. Projeto inexistente (teste falhou antes de criar) não é erro.
 */
export async function purgeTestProject(api: RootApi, project: string): Promise<void> {
  try {
    await api.call("POST", "/admin/purge-project", {
      confirm: true,
      force: true,
      project,
      workspace: seededCredentials().workspace,
    });
  } catch (error) {
    if (!/\b404\b/.test(String(error))) throw error;
  }
}

/**
 * Depois de voltar ao filtro com que a tela abriu: `wanted` é o que ele mostra e
 * `previous`, uma linha do outro filtro. Defeito aberto do produto: a grade
 * continua com as linhas do outro. Só esse estado, visto na tela, conta como
 * falha esperada; qualquer outra falha reprova o teste.
 */
export async function expectAfterFilterReturn(wanted: Locator, previous: Locator): Promise<void> {
  await expect(wanted.or(previous).first()).toBeVisible();
  const deadline = Date.now() + 4_000;
  while (!(await wanted.isVisible()) && Date.now() < deadline) await sleep(100);
  test.fail(
    !(await wanted.isVisible()) && (await previous.isVisible()),
    "defeito do produto: voltar ao filtro com que a tela abriu mantém as linhas do outro filtro",
  );
  await expect(wanted).toBeVisible({ timeout: 1_000 });
}
