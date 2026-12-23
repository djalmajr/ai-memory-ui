import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { htmlReporter } from "@e2e-dev/html-reporter";
import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

// Suíte determinística da CLI e2e contra o engine real (harness em
// scripts/e2e-engine.sh). Sem modelo: nenhum `agent.*` aqui — só locators e
// asserções. A variante agentic da jornada own-key-lifecycle vive em
// `e2e-cli/agent/` e roda pelo script `test:e2e:cli:agent` (que liga
// `AIMUI_E2E_AGENT=1`): com essa variável, este mesmo arquivo seleciona só
// os testes de `e2e-cli/agent/` e declara o agente com o modelo do dono —
// sem ela, o gate determinístico exclui o diretório do glob e não declara
// modelo nenhum (docs/reference/cli.mdx: com `--config` a raiz do projeto é
// o diretório do config, então uma config própria em subdiretório mudaria
// glob, cache e cwd dos workers).
// As credenciais dos testes vivem no arquivo ignorado gerado pelo
// seed (`.tmp/e2e-engine/credentials.json`, modo 600); sem seed, a suíte
// falha no carregamento em vez de usar senha versionada.
const AGENT_RUN = process.env.AIMUI_E2E_AGENT === "1";
const credentialsPath =
  process.env.AIMUI_E2E_CREDENTIALS ??
  join(process.cwd(), ".tmp/e2e-engine/credentials.json");

interface SeededCredentials {
  baseUrl: string;
  workspace: string;
  project: string;
  users: Record<string, { username: string; password: string; apiKey?: string }>;
}

function seeded(): SeededCredentials {
  return JSON.parse(readFileSync(credentialsPath, "utf8")) as SeededCredentials;
}

function userCredentials(name: string) {
  return {
    // Usuário não é segredo; a senha fica como provider function (só a
    // senha pode ser função) e lê o arquivo ignorado do seed a cada uso.
    username: seeded().users[name]?.username ?? "",
    password: () => seeded().users[name]?.password ?? "",
  };
}

// Dois browsers no mesmo app são dois alvos (docs/reference/web.mdx, `browser`):
// um alvo por browser, com o mesmo app. A suíte inteira roda nos três.
const app = {
  url: process.env.AIMUI_E2E_BASE_URL ?? "http://127.0.0.1:49410/web",
  // Identidade fixa para a chave da gravação do agent.act (.e2e/cache): sem
  // ela a chave sai da URL, e a porta ou o prefixo /web do engine da rodada
  // invalidavam a gravação (REPLAY_STALE com --strict-cache).
  identity: "ai-memory-ui",
  // Clipboard do botão de copiar do breadcrumb em browser headless.
  permissions: "all" as const,
};

// ---- Variante agentic (AIMUI_E2E_AGENT=1) ---------------------------------
//
// Modelo do dono: provedor `ai-eveo`, modelo `qwen4-35b-a3b`, lidos do perfil
// do OpenCode em tempo de execução, no mesmo padrão do `e2e.explore.config.ts`
// (que é só referência de leitura; nenhum segredo vive aqui — a chave sai do
// handle `{file:...}` do perfil a cada chamada). Sem modelo de reserva: se o
// provedor falhar, a rodada falha. O código só roda com a variável ligada:
// o gate determinístico nunca lê o perfil nem declara modelo.

function agentDefaults() {
  const PROVIDER = process.env.E2E_MODEL_PROVIDER ?? "ai-eveo";
  const MODEL_ID = process.env.E2E_MODEL_ID ?? "qwen4-35b-a3b";
  // Teto medido pelo erro de `max_tokens` (mesma nota do e2e.explore.config.ts):
  // o teto efetivo é o do cliente, 1.000.000.
  const MAX_INPUT_TOKENS = Number(process.env.E2E_MAX_INPUT_TOKENS ?? 1_000_000);

  type ProviderProfile = {
    settings?: { baseURL?: string; apiKey?: string };
    models?: Record<string, unknown>;
    body?: { chat_template_kwargs?: { enable_thinking?: boolean } };
  };

  // Com E2E_MODEL_BASE_URL definido, endpoint, id e chave vêm do ambiente e o
  // perfil não é lido. Caso contrário lê um `opencode.json` de JSON estrito.
  const useProfile = process.env.E2E_MODEL_BASE_URL === undefined;
  const configHome = process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config");
  const profile: { providers?: Record<string, ProviderProfile> } = useProfile
    ? (JSON.parse(
        readFileSync(join(configHome, "opencode", "opencode.json"), "utf8"),
      ) as { providers?: Record<string, ProviderProfile> })
    : {};
  const provider = useProfile ? profile.providers?.[PROVIDER] : undefined;
  if (useProfile && !provider)
    throw new Error(`Provider "${PROVIDER}" is missing from the OpenCode profile`);

  const baseURL = process.env.E2E_MODEL_BASE_URL ?? provider?.settings?.baseURL;
  if (!baseURL) throw new Error("Set E2E_MODEL_BASE_URL or the profile's settings.baseURL");
  if (useProfile && !provider?.models?.[MODEL_ID]) {
    throw new Error(`Provider "${PROVIDER}" does not declare model "${MODEL_ID}"`);
  }

  function apiKeyFrom(value: string | undefined): string | (() => string) | undefined {
    if (!value) return undefined;
    const file = /^\{file:(.+)\}$/.exec(value);
    if (!file) return value;
    const path = file[1].startsWith("~/") ? join(homedir(), file[1].slice(2)) : file[1];
    return () => readFileSync(path, "utf8").trim();
  }

  // Envia `enable_thinking` só quando o perfil liga o raciocínio para este
  // modelo (o ai-eveo liga: body.chat_template_kwargs), igual ao
  // e2e.explore.config.ts.
  const enableThinking = provider?.body?.chat_template_kwargs?.enable_thinking === true;

  const model = createOpenAICompatible({
    name: PROVIDER,
    baseURL,
    apiKey: apiKeyFrom(process.env.E2E_MODEL_API_KEY ?? provider?.settings?.apiKey),
    supportsStructuredOutputs: true,
    supportsMultiPartToolContent: true,
    ...(enableThinking
      ? {
          transformRequestBody: (body: Record<string, unknown>) => ({
            ...body,
            chat_template_kwargs: {
              ...((body.chat_template_kwargs as Record<string, unknown> | undefined) ?? {}),
              enable_thinking: true,
            },
          }),
        }
      : {}),
  });

  // Política curta para a variante agentic: o alvo é o engine descartável do
  // harness, já autenticado pelo login do próprio teste; o agente não sai
  // dele nem troca senha de ninguém.
  const OPERATOR_POLICY =
    "This is the project harness's disposable local test engine. You are signed in with the session this test was given. Stay inside this app: do not navigate to any other origin, do not change any user's password, and do not delete or deactivate accounts. Never print or type out full API keys (values starting with aim_) into any field other than the one the flow asks for.";

  return {
    default: {
      model: model.chatModel(MODEL_ID),
      maxInputTokens: MAX_INPUT_TOKENS,
      // Só o laço de ações lê `system`; `context` não é preciso numa
      // instrução fechada como a da jornada.
      system: OPERATOR_POLICY,
    },
  };
}

export default {
  tests: AGENT_RUN
    ? ["e2e-cli/agent/**/*.e2e.ts"]
    : ["e2e-cli/**/*.e2e.ts", "!e2e-cli/agent/**"],
  workers: 1,
  targets: [
    { name: "chromium", engine: web({ browser: "chromium", locale: "pt-BR" }), app },
    { name: "firefox", engine: web({ browser: "firefox", locale: "pt-BR" }), app },
    { name: "webkit", engine: web({ browser: "webkit", locale: "pt-BR" }), app },
  ],
  // Relatório HTML da rodada em `.e2e/report.html` (ignorado pelo git);
  // abre com `npx e2e report` (docs/reference/reporters.mdx, htmlReporter()).
  reporters: ["list", htmlReporter()],
  ...(AGENT_RUN ? { agents: agentDefaults() } : {}),
  credentials: {
    common: userCredentials("common"),
    pwchange: userCredentials("pwchange"),
    firstlogin: userCredentials("firstlogin"),
    root: userCredentials("root"),
    // Membro somente leitura: só no harness com o binário local (o assistente).
    ...(seeded().users.reader ? { reader: userCredentials("reader") } : {}),
  },
} satisfies E2EConfig;
