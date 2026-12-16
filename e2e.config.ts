import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { E2EConfig } from "e2e";
import { web } from "@e2e-dev/web";

// Suíte determinística da CLI e2e contra o engine real (harness em
// scripts/e2e-engine.sh). Sem modelo: nenhum `agent.*` aqui — só locators e
// asserções. As credenciais dos testes vivem no arquivo ignorado gerado pelo
// seed (`.tmp/e2e-engine/credentials.json`, modo 600); sem seed, a suíte
// falha no carregamento em vez de usar senha versionada.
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

export default {
  tests: "e2e-cli/**/*.e2e.ts",
  workers: 1,
  targets: [
    {
      engine: web({ locale: "pt-BR" }),
      app: {
        url: process.env.AIMUI_E2E_BASE_URL ?? "http://127.0.0.1:49410/web",
        // Clipboard do botão de copiar do breadcrumb em browser headless.
        permissions: "all",
      },
    },
  ],
  credentials: {
    common: userCredentials("common"),
    pwchange: userCredentials("pwchange"),
    firstlogin: userCredentials("firstlogin"),
    root: userCredentials("root"),
  },
} satisfies E2EConfig;
