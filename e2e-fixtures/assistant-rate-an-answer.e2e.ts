import { test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";
import type { App, Screen } from "e2e";

// Jornada assistant-rate-an-answer: as recusas que o engine do harness não dá, a rolagem e
// as medidas, que só um browser prova.

const PANEL = "#assistant-panel";
const LONG = Array.from({ length: 14 }, (_one, at) => `Paragraph ${at + 1}. The contract stays in the blue box, on the shelf of the hall.`).join("\n\n");

type Reply = { body: unknown; status: number };

/** Cada resposta tem o próprio id; `null` é um servidor sem avaliações. */
async function serve(browser: Browser, { ids = true }: { ids?: boolean } = {}) {
  const sent: Array<{ comment?: string; rating: string; turn: string }> = [];
  const replies: Reply[] = [];
  let turns = 0;
  await browser.route("**/assistant/status", (route) =>
    route.fulfill({ body: JSON.stringify({ available: true, reason: "ok" }), contentType: "application/json", status: 200 }),
  );
  await browser.route("**/assistant/turn", (route) => {
    turns += 1;
    const answer = `event: answer\ndata: ${JSON.stringify({ citations: [], text: LONG })}\n\n`;
    const done = ids ? `event: done\ndata: {"turn_id":"t${turns}"}\n\n` : "event: done\n\n";
    return route.fulfill({ body: answer + done, contentType: "text/event-stream", status: 200 });
  });
  await browser.route(/\/assistant\/turns\/[^/]+\/feedback$/, (route) => {
    const request = route.request;
    const body = JSON.parse(request.postData ?? "{}") as { comment?: string; rating: string };
    sent.push({ ...body, turn: /turns\/([^/]+)/.exec(request.url)![1]! });
    const reply = replies.shift() ?? {
      body: { case_id: null, comment_kept: body.comment !== undefined, rating: body.rating },
      status: 200,
    };
    return route.fulfill({ body: JSON.stringify(reply.body), contentType: "application/json", status: reply.status });
  });
  return { replies, sent };
}

const refusal = (status: number, code: string): Reply => ({ body: { code, error: "refused" }, status });

async function ask(app: App, screen: Screen, browser: Browser, times = 1): Promise<void> {
  await app.open("/s/centralit/smart-city");
  await browser.locator('button[aria-label="Open the assistant"]').click();
  for (let at = 1; at <= times; at += 1) {
    await screen.getByRole("textbox", "Ask about the memory…").fill(`Question ${at}`);
    await browser.keyboard.press("Enter");
    await expect(browser.locator(`${PANEL} [data-role="assistant"] [data-testid="assistant-message-time"]`)).toHaveCount(at);
  }
}

const parts = (browser: Browser, at = 0) => {
  const answer = browser.locator(`${PANEL} [data-role="assistant"]`).nth(at);
  return {
    answer,
    bad: answer.getByRole("button", "Bad answer"),
    field: answer.getByRole("textbox", "What was missing? (optional)"),
    good: answer.getByRole("button", "Good answer"),
    line: answer.getByTestId("assistant-vote-line"),
  };
};

const scroll = (browser: Browser) =>
  browser.evaluate(() => {
    const log = document.querySelector('#assistant-panel [role="log"]')!;
    return { left: Math.round(log.scrollHeight - log.clientHeight - log.scrollTop), top: Math.round(log.scrollTop) };
  });

test("assistant-rate-an-answer: day_full keeps the vote that was there, 503 can be tried again, and the text is not lost", async ({
  app,
  screen,
  browser,
}) => {
  const { replies, sent } = await serve(browser);
  await ask(app, screen, browser);
  const { bad, field, good, line } = parts(browser);
  await good.click();
  await expect(good).toHaveAttribute("aria-pressed", "true");
  replies.push(refusal(429, "day_full"));
  await bad.click();
  await expect(line).toContainText("Today's limit was reached, and this rating was not kept.");
  // O clique fecha a dica; de volta ao botão, ela diz o mesmo.
  await good.hover();
  await bad.hover();
  await expect(browser.locator('[data-slot="tooltip-content"]').filter({ hasText: "Today's limit was reached" })).toBeVisible();
  await expect(good).toHaveAttribute("aria-pressed", "true");
  await expect(bad).toHaveAttribute("aria-pressed", "false");
  await expect(field).toHaveCount(0);

  await bad.click();
  await field.fill("the month");
  replies.push(refusal(503, "unavailable"));
  await field.press("Enter");
  await expect(line).toContainText("Could not confirm that the comment was kept. Try again.");
  await expect(field).toHaveValue("the month");
  await field.press("Enter");
  await expect(line).toContainText("Comment sent.");
  expect(sent.map(({ comment, rating }) => [rating, comment ?? null])).toEqual([
    ["good", null],
    ["bad", null],
    ["bad", null],
    ["bad", "the month"],
    ["bad", "the month"],
  ]);
});

test("assistant-rate-an-answer: a server without ratings shows nothing, not even a place", async ({ app, screen, browser }) => {
  await serve(browser, { ids: false });
  await ask(app, screen, browser);
  const { answer, bad, good } = parts(browser);
  await expect(good).toHaveCount(0);
  await expect(bad).toHaveCount(0);
  await expect(answer.getByTestId("assistant-message-actions").getByRole("button")).toHaveCount(2);
  const gap = await browser.evaluate(() => {
    const [copy, redo] = document.querySelectorAll('[data-role="assistant"] [data-testid="assistant-message-actions"] button');
    return Math.round(redo!.getBoundingClientRect().left - copy!.getBoundingClientRect().right);
  });
  expect(gap).toBeLessThan(4);
});

test("assistant-rate-an-answer: the conversation stays at its end, or where the person left it, when the field opens and closes", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ height: 700, width: 1280 });
  await serve(browser);
  await ask(app, screen, browser, 2);
  const latest = parts(browser, 1);
  await expect.poll(async () => (await scroll(browser)).left).toBeLessThan(2);
  await latest.bad.click();
  await expect(latest.field).toBeVisible();
  await expect.poll(async () => (await scroll(browser)).left).toBeLessThan(2);
  await latest.field.press("Escape");
  await expect(latest.field).toHaveCount(0);
  await expect.poll(async () => (await scroll(browser)).left).toBeLessThan(2);

  // No meio da conversa, com espaço embaixo: nada anda.
  const older = parts(browser, 0);
  await browser.evaluate(() => {
    const log = document.querySelector('#assistant-panel [role="log"]')!;
    const actions = document.querySelector('#assistant-panel [data-role="assistant"] [data-testid="assistant-message-actions"]')!;
    log.scrollTop += actions.getBoundingClientRect().top - log.getBoundingClientRect().top - 100;
  });
  const before = await scroll(browser);
  expect(before.left).toBeGreaterThan(200);
  await older.bad.click();
  await expect(older.field).toBeVisible();
  await browser.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  expect((await scroll(browser)).top).toBe(before.top);
  await older.field.press("Escape");
  await expect(older.field).toHaveCount(0);
  expect((await scroll(browser)).top).toBe(before.top);

  // Rente ao pé da vista: a conversa anda só o que falta para o campo aparecer.
  await older.good.click();
  await expect(older.good).toHaveAttribute("aria-pressed", "true");
  await browser.evaluate(() => {
    const log = document.querySelector('#assistant-panel [role="log"]')!;
    const actions = document.querySelector('#assistant-panel [data-role="assistant"] [data-testid="assistant-message-actions"]')!;
    log.scrollTop += actions.getBoundingClientRect().bottom - log.getBoundingClientRect().bottom + 4;
  });
  await older.bad.click();
  await expect(older.field).toBeVisible();
  await expect
    .poll(() =>
      browser.evaluate(() => {
        const log = document.querySelector('#assistant-panel [role="log"]')!.getBoundingClientRect();
        const form = document.querySelector('[data-testid="assistant-comment"]')!.getBoundingClientRect();
        return Math.abs(Math.round(form.bottom - log.bottom)) <= 1;
      }),
    )
    .toBe(true);
});

test("assistant-rate-an-answer: fits 320px in the three languages and both themes", async ({
  app,
  screen,
  browser,
}) => {
  await browser.setViewport({ height: 700, width: 320 });
  await serve(browser);
  const labels = { en: "What was missing? (optional)", es: "¿Qué faltó? (opcional)", "pt-BR": "O que faltou? (opcional)" };
  const { answer } = parts(browser);
  for (const [locale, label] of Object.entries(labels)) {
    await app.open("/s/centralit/smart-city");
    await browser.evaluate((to) => localStorage.setItem("PARAGLIDE_LOCALE", to), locale);
    await browser.reload();
    await screen.getByRole("button", /^(Open the assistant|Abrir o assistente|Abrir el asistente)/).click();
    await browser.locator(`${PANEL} textarea`).fill("Question");
    await browser.keyboard.press("Enter");
    await browser.locator(`${PANEL} [data-action="bad"]`).click();
    await answer.getByRole("textbox", label).fill("x".repeat(950));
    for (const dark of [false, true]) {
      await browser.evaluate((isDark) => document.documentElement.classList.toggle("dark", isDark), dark);
      const cut = await browser.evaluate(() => {
        const form = document.querySelector<HTMLElement>('[data-testid="assistant-comment"]')!;
        const actions = document.querySelector<HTMLElement>('[data-role="assistant"] [data-testid="assistant-message-actions"]')!;
        return [form, actions, ...form.querySelectorAll<HTMLElement>("button, p, label")]
          .filter((one) => {
            const box = one.getBoundingClientRect();
            return box.left < 0 || box.right > innerWidth || one.scrollWidth > one.clientWidth + 1;
          })
          .map((one) => one.outerHTML.slice(0, 80));
      });
      expect(cut, `${locale} ${dark ? "dark" : "light"}`).toEqual([]);
    }
  }
});
