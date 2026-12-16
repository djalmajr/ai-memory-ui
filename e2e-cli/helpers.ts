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
  users: Record<string, { username: string; password: string; apiKey?: string }>;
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
  const events: Array<[string, Record<string, unknown>]> = [
    ["session-start", { session_id: id, cwd, source: "startup", transcript_path: "" }],
    ["user-prompt", { session_id: id, cwd, prompt, transcript_path: "" }],
  ];
  if (options.end !== false) {
    events.push(["session-end", { session_id: id, cwd, reason: "clear", transcript_path: "" }]);
  }
  for (const [event, payload] of events) {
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
  }
  return { id, cwd, prompt };
}
