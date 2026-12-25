import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { credentials, expect } from "e2e";
import type { App, Screen } from "e2e";

import { NO_ASSISTANT, assistantPanel, hasAssistant } from "./assistant-helpers.js";
import { openAvatarMenu, seededCredentials, signIn } from "./helpers.js";

// A conta troca enquanto a tela relê os dados. A página não recarrega em momento
// nenhum: recarregar esconderia uma tela parada.

const READS = { method: "GET", url: /\/api\/v1\/(?!assistant\/)/ };

/** Segura a resposta, já dada pelo engine a quem estava na conta. */
async function holdReads(browser: Browser) {
  let holding = true;
  let held = 0;
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await browser.route(READS, async (intercepted) => {
    if (!holding) return intercepted.continue();
    const answer = await intercepted.fetch();
    const { headers, status } = answer;
    const body = await answer.body();
    held += 1;
    await released;
    await intercepted.fulfill({ body, headers: { ...headers }, status });
  });
  return { count: () => held, let: () => void (holding = false), release };
}

/** De volta à aba depois de os dados envelhecerem (15 s): a tela relê tudo. O
 * evento se repete até a primeira releitura, porque o que ainda carregava não
 * tinha envelhecido. */
async function comeBack(browser: Browser, count: () => number): Promise<void> {
  await browser.evaluate(() => {
    const now = Date.now;
    let ahead = 0;
    Date.now = () => now() + ahead;
    window.addEventListener("visibilitychange", () => (ahead += 20_000), { capture: true });
    document.documentElement.dataset.samePage = "yes";
    return true;
  });
  await expect
    .poll(async () => {
      if (count() === 0) await browser.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
      return count();
    })
    .toBeGreaterThan(0);
}

async function onWorkspaces(app: App, screen: Screen, browser: Browser): Promise<void> {
  await signIn(app, screen, "common");
  await screen.getByRole("link", "Workspaces").first().tap();
  await expect(browser).toHaveURL(/\/workspaces$/);
  await expect(screen.getByRole("row").filter({ hasText: seededCredentials().workspace }).first()).toBeVisible();
}

async function nextPersonGetsIn(screen: Screen, browser: Browser): Promise<void> {
  const next = credentials.user("root");
  await screen.getByTestId("login-username").fill(next.username);
  await screen.getByTestId("login-password").fill(next.password);
  await screen.getByTestId("login-submit").tap();
  await expect(screen.getByRole("button", /e2e-root/)).toBeVisible();
  await expect(screen.getByRole("link", "Usuários")).toBeVisible();
  await expect(browser.locator('html[data-same-page="yes"]')).toHaveCount(1);
}

describe("sign-out-during-a-refetch", () => {
  test("sign-out-during-a-refetch: leaving by the menu while the lists reload lets the next person in", async ({
    app,
    screen,
    browser,
  }) => {
    await onWorkspaces(app, screen, browser);
    const reads = await holdReads(browser);
    try {
      await comeBack(browser, reads.count);

      await openAvatarMenu(screen, /e2e-common/);
      await screen.getByRole("menuitem", "Sair").tap();
      await expect(screen.getByTestId("login-username")).toBeVisible();
      reads.let();
      await nextPersonGetsIn(screen, browser);
      // As respostas da pessoa anterior chegam agora: a tela é a da nova.
      reads.release();
      await screen.getByRole("link", "Usuários").tap();
      await expect(browser).toHaveURL(/\/users$/);
      await expect(screen.getByRole("row").filter({ hasText: "e2e-common" })).toBeVisible();
    } finally {
      reads.release();
    }
  });

  test("sign-out-during-a-refetch: a question refused with 401 while the lists reload leads to the login", async ({
    app,
    screen,
    browser,
  }) => {
    test.skip(!hasAssistant(), NO_ASSISTANT);
    await onWorkspaces(app, screen, browser);
    const chat = assistantPanel(screen, browser);
    await chat.open();
    await chat.field.fill("oi");
    const reads = await holdReads(browser);
    await browser.route(/\/assistant\/turn$/, (intercepted) => intercepted.fulfill({ status: 401, json: {} }));
    try {
      await comeBack(browser, reads.count);

      await chat.field.press("Enter");
      await expect(screen.getByTestId("login-username")).toBeVisible();
      reads.let();
      await nextPersonGetsIn(screen, browser);
    } finally {
      reads.release();
    }
  });
});
