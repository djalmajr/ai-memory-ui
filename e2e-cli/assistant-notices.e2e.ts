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

// O que o engine mediu e o sino do cabeçalho conta sem ninguém perguntar. O nome repetido é de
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

/** O sino do cabeçalho e o painel dele. */
const parts = (screen: Screen, browser: Browser) => {
  const box = browser.locator('[data-testid="notifications"]');
  const bell = screen.getByRole("button", /^Notificações/);
  return {
    bell,
    box,
    count: browser.locator('[data-testid="notifications-count"]'),
    items: browser.locator('[data-testid="notifications"] [data-notice-id]'),
    open: async (): Promise<void> => {
      await bell.tap();
      await expect(box).toBeVisible();
    },
    snoozed: box.getByRole("button", /adiadas?$/),
  };
};

describe("assistant-resolve-a-notice", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-resolve-a-notice: from the number on the bell to the merge the person confirms, and the notice is gone", async ({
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
        stays: "not_said",
        text: "Preparei a união; veja a prévia antes de confirmar.",
      });
      const urgent = (await read(api)).filter(({ severity }) => severity !== "suggestion").length;
      const chat = assistantPanel(screen, browser);
      const { bell, box, count, items, open } = parts(screen, browser);
      const own = items.filter({ hasText: old });

      await app.open(`/workspaces/${workspace()}`);
      await expect(count).toHaveText(urgent > 9 ? "9+" : String(urgent));
      await expect(bell).toHaveAccessibleName(new RegExp(`^Notificações, ${urgent} avisos?$`));

      await open();
      await expect(own).toContainText("2 projetos respondem pelo mesmo nome");
      await own.getByRole("button", "Resolver").tap();
      await expect(box).toHaveCount(0);
      await expect(chat.questions.last()).toContainText(question);
      await expect(chat.card).toContainText("Unir projetos");
      await chat.settled();
      // Perguntar não muda nada: os dois projetos continuam lá, e o aviso também.
      expect((await read(api)).map(({ id }) => id)).toContain(notice.id);
      await expect(browser.locator("#assistant-panel [data-notice-id]")).toHaveCount(0);
      // Os ids são do engine: a pergunta não os leva.
      const asked = (await stubCalls(question))[0].question;
      for (const id of Object.values(notice.operation!.arguments).filter((value) => value !== workspace())) {
        expect(asked.slice(asked.lastIndexOf("Os projetos"))).not.toContain(id);
      }

      await chat.decide("Prévia");
      await expect(chat.card).toContainText("Nada mudou ainda.");
      await chat.card.getByRole("textbox", `Digite ${old} para confirmar`).fill(old);
      await chat.decide("Executar");
      await expect(chat.card.getByRole("status")).toHaveText("concluído");

      const left = (await read(api)).filter(({ severity }) => severity !== "suggestion");
      expect(left.map(({ id }) => id)).not.toContain(notice.id);
      if (left.length === 0) await expect(count).toHaveCount(0);
      else await expect(count).toHaveText(left.length > 9 ? "9+" : String(left.length));
      await expect(screen.getByRole("row").filter({ hasText: kept })).toHaveCount(1);
    });
  });
});

describe("assistant-resolve-a-notice (adiados)", () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-resolve-a-notice: a snoozed notice stays away for that person only, and can be brought back", async ({
    app,
    screen,
    browser,
  }) => {
    await withSharedName(async ({ old }) => {
      const { box, items, open, snoozed } = parts(screen, browser);
      const own = items.filter({ hasText: old });
      await signIn(app, screen, "root");
      await open();
      await own.getByRole("button", "Lembrar mais tarde").tap();
      await screen.getByRole("menuitem", "Em 1 semana").tap();
      await expect(own).toHaveCount(0);
      await expect(box.getByRole("status")).toContainText(/^Adiada até /);
      await browser.reload();
      await open();
      await expect(snoozed).toBeVisible();
      await expect(own).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await expect(box).toHaveCount(0);

      // Quem não é administrador vê o aviso, e só pode pedir uma explicação.
      await signOutViaAvatar(screen, new RegExp(credentials.user("root").username));
      await signIn(app, screen, "common");
      await open();
      await expect(own).toHaveCount(1);
      await expect(own.getByRole("button", "Ver detalhes")).toBeEnabled();
      await expect(own.getByRole("button", "Resolver")).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await expect(box).toHaveCount(0);

      await signOutViaAvatar(screen, new RegExp(credentials.user("common").username));
      await signIn(app, screen, "root");
      await open();
      await expect(snoozed).toBeVisible();
      await expect(own).toHaveCount(0);
      await snoozed.tap();
      await own.getByRole("button", "Mostrar agora").tap();
      await expect(own.getByRole("button", "Resolver")).toBeVisible();
    });
  });
});

// O resto da jornada do sino pede dias de espera ou disco cheio: a lista é escrita aqui,
// e a tela, o foco, o teclado e o armazenamento são os do navegador.

const HOUR = 60 * 60_000;
const hiddenKey = () => `ai-memory-ui.notices-hidden.${credentials.user("root").username}`;
const fake = (id: string, more: Record<string, unknown> = {}) => ({
  count: 3,
  id,
  kind: "waiting_messages",
  operation: null,
  params: { days: 7 },
  project: "um-projeto",
  severity: "warning",
  since: "2026-12-10T10:00:00Z",
  workspace: workspace(),
  ...more,
});
const DISK = fake("disk", {
  count: 1,
  kind: "low_disk",
  params: { free_bytes: 3 * 1024 ** 3, total_bytes: 100 * 1024 ** 3 },
  project: null,
  severity: "error",
  workspace: null,
});
const LONG = `<b>projeto</b>-${"comprido-".repeat(20)}fim`;
const serve = (browser: Browser, notices: () => unknown[]) =>
  browser.route({ method: "GET", url: /\/assistant\/notices/ }, (route) =>
    route.fulfill({
      body: JSON.stringify({ more: 0, notices: notices() }),
      headers: { "content-type": "application/json" },
      status: 200,
    }),
  );
const ids = (browser: Browser) =>
  browser.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="notifications"] [data-notice-id]')].map((row) => row.dataset.noticeId),
  );
const focused = (browser: Browser) =>
  browser.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    return active?.closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId ?? active?.dataset.testid ?? active?.tagName;
  });

describe("notifications-snooze-and-return", { session: "root" }, () => {
  test("notifications-snooze-and-return: the bell opens its own panel, and Escape, the bell and a click outside close it", async ({
    app,
    screen,
    browser,
  }) => {
    await serve(browser, () => [fake("a", { project: LONG }), DISK, ...Array.from({ length: 12 }, (_, at) => fake(`n${at}`))]);
    const { bell, box, count, open } = parts(screen, browser);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await browser.setViewport({ width, height });
      await app.open("/help");
      await expect(count).toHaveText("9+");
      await expect(bell).toHaveAccessibleName("Notificações, 14 avisos");
      await open();
      expect((await ids(browser)).slice(0, 2), "o mais grave primeiro").toEqual(["disk", "a"]);
      await expect(browser.locator('[data-testid="notifications"] b')).toHaveCount(0);
      // O painel cresce ao abrir: a medida vale quando ele para.
      const placed = () => browser.evaluate(() => {
        const panel = document.querySelector('[data-testid="notifications"]')!.getBoundingClientRect();
        const anchor = document.querySelector('[data-testid="notifications-bell"]')!.getBoundingClientRect();
        const list = document.querySelector('[data-testid="notifications-list"]')!;
        const order = ["language-switcher", "theme-toggle", "notifications-bell"].map(
          (id) => document.querySelector(`[data-testid="${id}"]`)!.getBoundingClientRect().left,
        );
        order.push(document.querySelector('header button[aria-label="Abrir o assistente"]')!.getBoundingClientRect().left);
        return {
          anchored: panel.left <= anchor.left && panel.right >= anchor.right && panel.top >= anchor.bottom,
          inside: panel.left >= 0 && panel.right <= innerWidth && panel.bottom <= innerHeight,
          ordered: order.every((left, at) => at === 0 || left > order[at - 1]),
          page: document.documentElement.scrollWidth > innerWidth,
          scrolls: list.scrollHeight > list.clientHeight && list.scrollWidth <= list.clientWidth,
          width: Math.round(panel.width),
        };
      });
      await expect.poll(placed).toEqual({ anchored: true, inside: true, ordered: true, page: false, scrolls: true, width: width < 640 ? width - 16 : 384 });
      await browser.keyboard.press("Escape");
      await expect(box).toHaveCount(0);
      expect(await focused(browser)).toBe("notifications-bell");
      await open();
      await bell.tap();
      await expect(box).toHaveCount(0);
      expect(await focused(browser)).toBe("notifications-bell");
      await open();
      await browser.mouse.move(width - 8, height - 8);
      await browser.mouse.down();
      await browser.mouse.up();
      await expect(box).toHaveCount(0);
      await expect.poll(() => focused(browser)).toBe("notifications-bell");
    }
  });

  test("notifications-snooze-and-return: snoozed by the keyboard, it comes back at its time with the screen open", async ({
    app,
    screen,
    browser,
  }) => {
    await serve(browser, () => [DISK, fake("a"), fake("b")]);
    const { box, count, items, open, snoozed } = parts(screen, browser);
    const choices = browser.locator('[role="menu"] [role="menuitem"]');
    await app.open("/help");
    await expect(count).toHaveText("3");
    await open();
    // Um erro grave não some por mais de um dia. "Final do dia" depende da hora em que o teste roda.
    const disk = items.filter({ hasText: "disco" }).getByRole("button", "Lembrar mais tarde");
    await disk.tap();
    await expect(choices.last()).toHaveText("Em 1 dia");
    // Aberto ou fechado, o botão tem o mesmo fundo.
    const paint = () =>
      browser.evaluate(() => getComputedStyle(document.querySelector('[data-notice-id="disk"] [data-notice-snooze]')!).backgroundColor);
    await browser.mouse.move(4, 400);
    await expect.poll(paint).toBe("rgba(0, 0, 0, 0)");
    await browser.keyboard.press("Escape");
    await expect(choices).toHaveCount(0);
    await expect(box, "o Esc fechou só o menu").toBeVisible();
    await expect.poll(() => focused(browser)).toBe("disk");
    await expect.poll(paint).toBe("rgba(0, 0, 0, 0)");

    await browser.evaluate(() => document.querySelector<HTMLElement>('[data-notice-id="a"] [data-notice-snooze]')!.focus());
    await browser.keyboard.press("Enter");
    await expect(choices.last()).toHaveText("Escolher data…");
    await browser.keyboard.press("End");
    await browser.keyboard.press("ArrowUp");
    await browser.keyboard.press("Enter");
    await expect.poll(() => ids(browser)).toEqual(["disk", "b"]);
    await expect.poll(() => focused(browser)).toBe("b");
    await expect(box.getByRole("status")).toContainText(/^Adiada até .*3 mensagens esperam/);
    await expect(count).toHaveText("2");

    // O prazo escolhido, a poucos segundos do fim: volta sozinho, sem recarregar.
    const key = hiddenKey();
    const kept = await browser.evaluate((name) => JSON.parse(localStorage.getItem(name) ?? "[]"), key);
    expect(kept).toMatchObject([{ count: 3, id: "a", severity: "warning" }]);
    expect(kept[0].until - Date.now()).toBeGreaterThan(7 * 24 * HOUR - 60_000);
    await browser.evaluate(
      ([name, value]) => localStorage.setItem(name, value),
      [key, JSON.stringify([{ ...kept[0], until: Date.now() + 6_000 }])] as const,
    );
    await browser.reload();
    await expect(count).toHaveText("2");
    await open();
    await expect(snoozed).toHaveText("1 adiada");
    await expect(count).toHaveText("3", { timeout: 15_000 });
    await expect(snoozed).toHaveCount(0);
  });

  test("notifications-snooze-and-return: a double click takes one notice, and nothing is left hidden for good", async ({
    app,
    screen,
    browser,
  }) => {
    let list: unknown[] = [fake("a"), fake("b"), fake("c")];
    await serve(browser, () => list);
    const { box, count, open, snoozed } = parts(screen, browser);
    const key = hiddenKey();
    await app.open("/help");
    // O formato de quando se escondia sem prazo.
    await browser.evaluate((name) => localStorage.setItem(name, JSON.stringify(["c"])), key);
    await browser.reload();
    await expect(count).toHaveText("2");
    const until = await browser.evaluate((name) => JSON.parse(localStorage.getItem(name)!)[0].until as number, key);
    expect(Math.abs(until - Date.now() - 7 * 24 * HOUR)).toBeLessThan(60_000);

    await open();
    await browser.locator('[data-notice-id="a"] [data-notice-snooze]').tap();
    await screen.getByRole("menuitem", "Em 1 hora").dblclick();
    await expect.poll(() => ids(browser)).toEqual(["b"]);
    await expect(box).toBeVisible();
    await expect(browser.locator('[role="menu"]')).toHaveCount(0);
    await expect(browser.locator("#assistant-panel")).toHaveCount(0);
    await expect(snoozed).toHaveText("2 adiadas");
    await browser.keyboard.press("Escape");

    list = [];
    await browser.reload();
    await open();
    await expect(box).toContainText("Tudo em ordem");
    await expect(count).toHaveCount(0);
  });

  test("notifications-snooze-and-return: a picked day brings it back at nine, and Escape in the calendar goes back to the menu", async ({
    app,
    screen,
    browser,
  }) => {
    await serve(browser, () => [DISK, fake("a"), fake("b")]);
    const { box, items, open, snoozed } = parts(screen, browser);
    const choices = browser.locator('[role="menu"] [role="menuitem"]');
    const calendar = browser.locator('[data-testid="notice-calendar"]');
    const day = () => browser.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset.value);
    const inside = (selector: string) =>
      browser.evaluate((name) => {
        const place = document.querySelector(name)!.getBoundingClientRect();
        return place.left >= 0 && place.right <= innerWidth && place.top >= 0 && place.bottom <= innerHeight;
      }, selector);
    // O penúltimo dia do ano, ao meio-dia: o calendário vira o mês e o ano.
    await browser.clock.install({ time: new Date(2026, 11, 30, 12, 0, 0) });
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await browser.setViewport({ width, height });
      await app.open("/help");
      await browser.evaluate((name) => localStorage.removeItem(name), hiddenKey());
      await browser.reload();
      await open();
      await browser.evaluate(() => document.querySelector<HTMLElement>('[data-notice-id="a"] [data-notice-snooze]')!.focus());
      await browser.keyboard.press("Enter");
      await expect(choices).toHaveText(["Em 1 hora", "Em 2 horas", "Em 4 horas", "Final do dia", "Em 1 dia", "Em 1 semana", "Escolher data…"]);
      await expect.poll(() => inside('[role="menu"]')).toBe(true);
      await browser.keyboard.press("End");
      await browser.keyboard.press("Enter");
      await expect(calendar).toBeVisible();
      await expect(choices).toHaveCount(0);
      await expect.poll(day).toBe("2026-12-31");
      await expect.poll(() => inside('[data-testid="notice-calendar"]')).toBe(true);

      await browser.keyboard.press("Escape");
      await expect(calendar).toHaveCount(0);
      await expect(box, "o Esc não fechou o sino").toBeVisible();
      await expect.poll(() => browser.evaluate(() => document.activeElement?.textContent)).toBe("Escolher data…");
      await browser.keyboard.press("Enter");
      await expect.poll(day).toBe("2026-12-31");
      await browser.keyboard.press("ArrowDown");
      await expect.poll(day).toBe("2027-01-07");
      await expect(calendar).toContainText("janeiro de 2027");
      await browser.keyboard.press("Enter");
      await expect(calendar).toHaveCount(0);
      await expect.poll(() => ids(browser)).toEqual(["disk", "b"]);
      await expect.poll(() => focused(browser)).toBe("b");
      await expect(box.getByRole("status")).toContainText(/^Adiada até 07 de jan\. de 2027, 09:00/);

      // Com o ponteiro: o clique duplo num dia adia um aviso só.
      await browser.locator('[data-notice-id="b"] [data-notice-snooze]').tap();
      await screen.getByRole("menuitem", "Escolher data…").dblclick();
      await calendar.getByRole("button", "Próximo mês").tap();
      await browser.locator('[data-testid="notice-calendar"] [data-value="2027-01-29"]').dblclick();
      await expect.poll(() => ids(browser)).toEqual(["disk"]);
      await expect(box, "o dia fica fora do painel, e o segundo clique não o fecha").toBeVisible();
      await expect(snoozed).toHaveText("2 adiadas");
      await snoozed.tap();
      await expect(items.nth(2)).toContainText("Volta em 29 de jan. de 2027, 09:00");
      const until = await browser.evaluate((name) => (JSON.parse(localStorage.getItem(name)!) as Array<{ until: number }>).map((one) => one.until), hiddenKey());
      expect(until).toEqual([new Date(2027, 0, 7, 9).getTime(), new Date(2027, 0, 29, 9).getTime()]);
    }
  });
});
