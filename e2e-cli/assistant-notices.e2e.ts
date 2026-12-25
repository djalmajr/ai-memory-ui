import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { Screen } from "e2e";

import { NO_ASSISTANT, assistantPanel, hasAssistant, script, step, stubCalls } from "./assistant-helpers.js";
import {
  createHookSessionIn,
  purgeTestProject,
  rootApi,
  seededCredentials,
  signIn,
  signOutViaAvatar,
  writeTestPage,
} from "./helpers.js";
import type { RootApi } from "./helpers.js";

// O que o engine mediu e a tela conta sem ninguém perguntar. O nome repetido é de
// verdade: um projeto simples e um repositório que também atende por esse nome.

interface Notice {
  id: string;
  kind: string;
  severity: string;
  operation: { id: string; arguments: Record<string, string> } | null;
  params: { projects?: string[] };
}

const workspace = () => seededCredentials().workspace;
const read = async (api: RootApi): Promise<Notice[]> =>
  (await api.call<{ notices: Notice[] }>("GET", "/api/v1/assistant/notices")).notices;

/** O aviso do nome repetido, quando o engine mede de novo (ele guarda 30 s). */
async function sameNameNotice(api: RootApi, name: string): Promise<Notice> {
  const deadline = Date.now() + 45_000;
  for (;;) {
    const found = (await read(api)).find((one) => one.params.projects?.includes(name));
    if (found) return found;
    if (Date.now() >= deadline) throw new Error(`o engine não avisou do nome repetido ${name}`);
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

async function withSharedName(run: (names: { api: RootApi; kept: string; notice: Notice; old: string }) => Promise<void>) {
  const old = `e2e-nome-${randomUUID().slice(0, 8)}`;
  const kept = `acme-${old}`;
  const api = await rootApi();
  try {
    await writeTestPage(api, old, "notes/so-no-antigo.md", "# Só no antigo\n\nEsta página muda de projeto.\n");
    await createHookSessionIn(kept, "Uma sessão do repositório.", `/tmp/${kept}`, { repository: `github.com/acme/${old}` });
    await run({ api, kept, notice: await sameNameNotice(api, old), old });
  } finally {
    // O antigo por último: enquanto há dois, o engine não sabe de qual é o nome.
    await purgeTestProject(api, kept);
    await purgeTestProject(api, old);
  }
}

const parts = (screen: Screen, browser: Browser) => ({
  bar: browser.locator('[data-testid="assistant-notice-bar"]'),
  count: browser.locator('[data-testid="assistant-notice-count"]'),
  items: browser.locator("#assistant-panel [data-notice-id]"),
  toggle: screen.getByRole("button", /^Abrir o assistente/),
});

describe("assistant-resolve-a-notice", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-resolve-a-notice: from the number on the button to the merge the person confirms, and the notice is gone", async ({
    app,
    screen,
    browser,
  }) => {
    await withSharedName(async ({ api, kept, notice, old }) => {
      expect(notice.operation?.id).toBe("merge_project");
      const [one, other] = notice.params.projects!;
      const question = `Os projetos @${one} e @${other} do workspace ${workspace()} respondem pelo mesmo nome. Una os dois.`;
      await script(question, {
        plan: [
          step("notices", {}),
          step("propose_operation", {
            operation: "merge_project",
            params: notice.operation!.arguments,
            summary: "Juntar os dois projetos",
          }),
        ],
        text: "Preparei a união; veja a prévia antes de confirmar.",
      });
      const urgent = (await read(api)).filter(({ severity }) => severity !== "suggestion").length;
      const chat = assistantPanel(screen, browser);
      const { bar, count, items, toggle } = parts(screen, browser);
      const own = items.filter({ hasText: old });

      await app.open(`/workspaces/${workspace()}`);
      await expect(count).toHaveText(urgent > 9 ? "9+" : String(urgent));
      await expect(toggle).toHaveAccessibleName(new RegExp(`^Abrir o assistente, ${urgent} avisos?$`));

      await chat.open();
      await expect(own).toContainText("2 projetos respondem pelo mesmo nome");
      await own.getByRole("button", "Resolver").tap();
      await expect(chat.questions.last()).toContainText(question);
      await expect(chat.card).toContainText("Unir projetos");
      await chat.settled();
      // Perguntar não muda nada: os dois projetos continuam lá, e o aviso também.
      expect((await read(api)).map(({ id }) => id)).toContain(notice.id);
      await expect(bar).toBeVisible();
      await expect(own).toHaveCount(0);
      // Os ids são do engine: a pergunta não os leva.
      const asked = (await stubCalls(question))[0].question;
      for (const id of Object.values(notice.operation!.arguments).filter((value) => value !== workspace())) {
        expect(asked.slice(asked.lastIndexOf("Os projetos"))).not.toContain(id);
      }

      await chat.card.getByRole("button", "Prévia").tap();
      await expect(chat.card).toContainText("Nada mudou ainda.");
      await chat.card.getByRole("textbox", `Digite ${old} para confirmar`).fill(old);
      await chat.card.getByRole("button", "Executar").tap();
      await expect(chat.card.getByRole("status")).toHaveText("concluído");

      const left = (await read(api)).filter(({ severity }) => severity !== "suggestion");
      expect(left.map(({ id }) => id)).not.toContain(notice.id);
      if (left.length === 0) await expect(count).toHaveCount(0);
      else await expect(count).toHaveText(left.length > 9 ? "9+" : String(left.length));
      await expect(screen.getByRole("row").filter({ hasText: kept })).toHaveCount(1);
    });
  });
});

describe("assistant-resolve-a-notice (escondidos)", () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-resolve-a-notice: a hidden notice stays hidden for that person only, and can be brought back", async ({
    app,
    screen,
    browser,
  }) => {
    await withSharedName(async ({ old }) => {
      const chat = assistantPanel(screen, browser);
      const { items } = parts(screen, browser);
      const own = items.filter({ hasText: old });
      const showAll = async () => {
        const all = chat.button("Ver todos");
        if ((await all.count()) > 0) await all.tap();
      };
      await signIn(app, screen, "root");
      await chat.open();
      await showAll();
      await own.getByRole("button", "Não avisar mais").tap();
      await expect(own).toHaveCount(0);
      await browser.reload();
      await chat.open();
      await showAll();
      await expect(own).toHaveCount(0);

      // Quem não é administrador vê o aviso, e só pode pedir uma explicação.
      await signOutViaAvatar(screen, new RegExp(credentials.user("root").username));
      await signIn(app, screen, "common");
      await chat.open();
      await showAll();
      await expect(own).toHaveCount(1);
      await expect(own.getByRole("button", "Entender")).toBeEnabled();
      await expect(own.getByRole("button", "Resolver")).toHaveCount(0);

      await signOutViaAvatar(screen, new RegExp(credentials.user("common").username));
      await signIn(app, screen, "root");
      await chat.open();
      await showAll();
      await expect(own).toHaveCount(0);
      await chat.button(/^Trazer de volta/).tap();
      await expect(own).toHaveCount(1);
    });
  });
});
