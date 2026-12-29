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
  params: { project_ids?: string[]; projects?: string[] };
}

const workspace = () => seededCredentials().workspace;
const read = async (api: RootApi): Promise<Notice[]> =>
  (await api.call<{ notices: Notice[] }>("GET", "/api/v1/assistant/notices")).notices;

/** O mesmo, com a chave de outra pessoa. */
async function readAs(key: string): Promise<Notice[]> {
  const base = seededCredentials().baseUrl.replace(/\/?web\/?$/, "");
  const response = await fetch(`${base}/api/v1/assistant/notices`, { headers: { Authorization: `Bearer ${key}` } });
  if (!response.ok) throw new Error(`avisos com chave: ${response.status}`);
  return ((await response.json()) as { notices: Notice[] }).notices;
}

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
    markAll: box.getByRole("button", "Marcar todos como lidos"),
    tab: (name: string) => box.getByRole("tab", new RegExp(`^${name}`)),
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

describe("assistant-resolve-a-notice (lidos)", () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-resolve-a-notice: a notice marked as read is read for that person only, and can be unread again", async ({
    app,
    screen,
    browser,
  }) => {
    await withSharedName(async ({ old }) => {
      const { box, items, open } = parts(screen, browser);
      const own = items.filter({ hasText: old });
      await signIn(app, screen, "root");
      await open();
      await own.getByRole("button", "Marcar como lido").tap();
      await expect(own.getByRole("button", "Marcar como não lido")).toBeVisible();
      await expect(box.getByRole("status")).toContainText(/^Marcado como lido\. /);
      await browser.reload();
      await open();
      await expect(own.getByRole("button", "Marcar como não lido")).toBeVisible();
      await browser.keyboard.press("Escape");
      await expect(box).toHaveCount(0);

      // Quem não é administrador vê o aviso, não lido, e só pode pedir uma explicação.
      await signOutViaAvatar(screen, new RegExp(credentials.user("root").username));
      await signIn(app, screen, "common");
      await open();
      await expect(own.getByRole("button", "Marcar como lido")).toBeVisible();
      await expect(own.getByRole("button", "Ver detalhes")).toBeEnabled();
      await expect(own.getByRole("button", "Resolver")).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await expect(box).toHaveCount(0);

      await signOutViaAvatar(screen, new RegExp(credentials.user("common").username));
      await signIn(app, screen, "root");
      await open();
      await own.getByRole("button", "Marcar como não lido").tap();
      await expect(own.getByRole("button", "Marcar como lido")).toBeVisible();
      await expect(own.getByRole("button", "Resolver")).toBeVisible();
    });
  });
});

/** Um engine sem a rota responde a página da tela, ou 404 quando ela não está na raiz. */
async function knowsDecisions(): Promise<boolean> {
  const base = seededCredentials().baseUrl.replace(/\/?web\/?$/, "");
  const response = await fetch(`${base}/api/v1/assistant/notices/distinct-projects`);
  return response.status !== 404 && !response.headers.get("content-type")?.includes("text/html");
}

describe("notifications-projects-are-different (engine anterior)", { session: "root" }, () => {
  test.beforeEach(async () => test.skip(await knowsDecisions(), "o engine tem a rota de projetos diferentes"));

  test("notifications-projects-are-different: with an engine without the route, nothing changes in the bell", async ({ app, screen, browser }) => {
    await withSharedName(async ({ old }) => {
      const { box, items, open } = parts(screen, browser);
      const own = items.filter({ hasText: old });
      await app.open("/help");
      await open();
      await expect(own.getByRole("button", "Resolver")).toBeVisible();
      await expect(own.getByRole("button", "Marcar como lido")).toBeVisible();
      await expect(own.getByRole("button")).toHaveCount(2);
      await expect(box.getByRole("button", /^Projetos diferentes/)).toHaveCount(0);
      await expect(box.getByRole("button", "Marcar todos como lidos")).toBeVisible();
    });
  });
});

/** Uma segunda conta de administrador, com sessão própria fora do navegador. */
async function withOtherAdmin(api: RootApi, run: (other: { call: RootApi["call"]; username: string }) => Promise<void>): Promise<void> {
  const username = `e2e-outra-${randomUUID().slice(0, 8)}`;
  const { temporary_password } = await api.call<{ temporary_password: string }>("POST", "/admin/human-users", { role: "root", username });
  const jar = new Map<string, string>();
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const response = await fetch(`${api.base}${path}`, {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        "Content-Type": "application/json",
        Cookie: [...jar].map((pair) => pair.join("=")).join("; "),
        "X-CSRF-Token": decodeURIComponent(jar.get("ai_memory_csrf") ?? ""),
      },
      method,
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      jar.set(name, value);
    }
    if (!response.ok) throw new Error(`outra conta: ${method} ${path}: ${response.status}`);
    return (await response.json().catch(() => undefined)) as T;
  };
  try {
    await call("POST", "/auth/login", { password: temporary_password, username });
    const password = randomUUID();
    await call("POST", "/auth/password", { current_password: temporary_password, new_password: password, new_password_confirmation: password });
    await run({ call, username });
  } finally {
    await api.call("POST", `/admin/users/${username}/disable`);
    await api.call("DELETE", `/admin/users/${username}`);
  }
}

describe("notifications-projects-are-different (engine)", () => {
  test.beforeEach(async () => test.skip(!(await knowsDecisions()), "o engine não tem a rota de projetos diferentes"));

  test("notifications-projects-are-different: marked once by an administrator, gone for everyone after a reload, and back when undone in the list", async ({
    app,
    screen,
    browser,
  }) => {
    await withSharedName(async ({ api, kept, notice, old }) => {
      const { bell, box, items, open } = parts(screen, browser);
      const own = items.filter({ hasText: old });
      const action = own.getByRole("button", "São projetos diferentes");
      const line = browser.locator('[data-testid="notifications"] [data-distinct-line]');
      const pair = browser.locator("[data-distinct-pair]").filter({ hasText: old });
      const urgent = (await read(api)).filter(({ severity }) => severity !== "suggestion").length;
      const named = (count: number) => (count === 0 ? "Notificações" : new RegExp(`^Notificações, ${count} avisos?$`));

      // Quem não é administrador vê o aviso, sem a ação e sem a lista. O engine guarda por
      // 30 s o que mediu para cada pessoa: a tela só entra quando ele já mede o nome novo.
      const seenByCommon = async () => (await readAs(seededCredentials().users.common!.apiKey!)).map(({ id }) => id);
      await expect.poll(seenByCommon, { timeout: 45_000 }).toContain(notice.id);
      await signIn(app, screen, "common");
      await open();
      await expect(own.getByRole("button", "Marcar como lido")).toBeVisible();
      await expect(action).toHaveCount(0);
      await expect(box.getByRole("button", /^Projetos diferentes/)).toHaveCount(0);
      await browser.keyboard.press("Escape");
      await expect(box).toHaveCount(0);
      await signOutViaAvatar(screen, new RegExp(credentials.user("common").username));

      await signIn(app, screen, "root");
      await expect(bell).toHaveAccessibleName(named(urgent));
      await open();
      await action.tap();
      await expect(line).toContainText("estão marcados como projetos diferentes. Vale para todos");
      await expect(line).toContainText(kept);
      await expect(own).toHaveCount(0);
      await expect(box.getByRole("status")).toContainText("estão marcados como projetos diferentes");
      await expect(bell).toHaveAccessibleName(named(urgent - 1));
      expect(await browser.evaluate(() => document.activeElement?.textContent)).toBe("Desfazer");
      expect((await read(api)).map(({ id }) => id)).not.toContain(notice.id);
      expect(await seenByCommon(), "nem para quem não decidiu").not.toContain(notice.id);

      await browser.reload();
      await expect(bell).toHaveAccessibleName(named(urgent - 1));
      await open();
      await expect(box.getByRole("button", /^Projetos diferentes \(\d+\)$/)).toBeVisible();
      await expect(own).toHaveCount(0);
      await expect(line).toHaveCount(0);
      await box.getByRole("button", /^Projetos diferentes/).tap();
      await expect(pair).toContainText(kept);
      await expect(pair).toContainText(workspace());
      await expect(pair).toContainText(credentials.user("root").username);
      await pair.getByRole("button", "Desfazer").tap();
      await expect(pair).toHaveCount(0);
      await expect(box.getByRole("status")).toContainText(/^Desfeito\. /);
      await box.getByRole("button", "Voltar às notificações").tap();
      await expect(action).toBeVisible();
      await expect(bell).toHaveAccessibleName(named(urgent));
      expect((await read(api)).map(({ id }) => id)).toContain(notice.id);
    });
  });

  test("notifications-projects-are-different: Undo leaves the pair another administrator marked with the panel open, with its author", async ({
    app,
    screen,
    browser,
  }) => {
    await withSharedName(async ({ api, kept, old }) => {
      const third = `outra-${old}`;
      await createHookSessionIn(third, "Outra sessão.", `/tmp/${third}`, { repository: `github.com/outra/${old}` });
      const route = "/api/v1/assistant/notices/distinct-projects";
      interface Decision { decided_at: string; decided_by: string | null; project_ids: string[]; projects: string[] }
      const decisions = async () =>
        (await api.call<{ decisions: Decision[] }>("GET", route)).decisions.filter(({ projects }) => projects.some((one) => [kept, old, third].includes(one)));
      try {
        const ofThree = async () => (await read(api)).find(({ params }) => params.projects?.includes(third) && params.projects.length === 3);
        await expect.poll(async () => (await ofThree()) !== undefined, { timeout: 45_000 }).toBe(true);
        const projectIds = (await ofThree())!.params.project_ids!;
        const rows = await api.call<{ project_id: string; workspace_id: string }[]>("GET", `/api/v1/projects?workspace=${workspace()}`);
        const workspaceId = rows.find(({ project_id }) => project_id === projectIds[0])!.workspace_id;
        await withOtherAdmin(api, async (other) => {
          const { items, open } = parts(screen, browser);
          const own = items.filter({ hasText: third });
          const line = browser.locator('[data-testid="notifications"] [data-distinct-line]');
          await signIn(app, screen, "root");
          await open();
          await expect(own.getByRole("button", "São projetos diferentes")).toBeVisible();

          await other.call("POST", route, { project_ids: projectIds.slice(0, 2), workspace_id: workspaceId });
          const [theirs] = await decisions();
          expect(theirs.decided_by).toBe(other.username);
          await own.getByRole("button", "São projetos diferentes").tap();
          await expect(line.getByRole("button", "Desfazer")).toBeVisible();
          expect(await decisions()).toHaveLength(3);
          await line.getByRole("button", "Desfazer").tap();
          await expect(own.getByRole("button", "São projetos diferentes")).toBeVisible();
          expect(await decisions()).toEqual([theirs]);
        });
      } finally {
        await purgeTestProject(api, third);
      }
    });
  });
});

// O resto da jornada do sino pede dias de espera ou disco cheio: a lista é escrita aqui,
// e a tela, o foco, o teclado e o armazenamento são os do navegador.

const HOUR = 60 * 60_000;
const storageKey = () => `ai-memory-ui.notices-hidden.${credentials.user("root").username}`;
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
const SUGGESTION = fake("s", { kind: "waiting_handoffs", severity: "suggestion" });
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
/** Os da aba aberta, com os lidos entre parênteses. */
const marks = (browser: Browser) =>
  browser.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('[data-testid="notifications"] [data-notice-id]')].map(({ dataset }) =>
      dataset.read === "true" ? `(${dataset.noticeId})` : dataset.noticeId,
    ),
  );
const focused = (browser: Browser) =>
  browser.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    return active?.closest<HTMLElement>("[data-notice-id]")?.dataset.noticeId ?? active?.dataset.testid ?? active?.tagName;
  });

describe("notifications-mark-as-read", { session: "root" }, () => {
  test("notifications-mark-as-read: the bell opens its own panel, and Escape, the bell and a click outside close it", async ({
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

  test("notifications-mark-as-read: by the keyboard, one and all, the row and the focus stay, and the unread come first at the next opening", async ({
    app,
    screen,
    browser,
  }) => {
    await serve(browser, () => [DISK, fake("a"), fake("b"), SUGGESTION]);
    const { box, count, markAll, open, tab } = parts(screen, browser);
    await app.open("/help");
    await expect(count).toHaveText("3");
    await open();
    await browser.evaluate(() => document.querySelector<HTMLElement>('[data-notice-id="a"] [data-notice-mark]')!.focus());
    await browser.keyboard.press("Enter");
    await expect.poll(() => marks(browser)).toEqual(["disk", "(a)", "b", "s"]);
    expect(await focused(browser)).toBe("a");
    await expect(box.getByRole("status")).toContainText(/^Marcado como lido\. 3 mensagens esperam/);
    await expect(count).toHaveText("2");

    await tab("Todas").focus();
    await browser.keyboard.press("ArrowRight");
    await expect.poll(() => marks(browser)).toEqual(["disk", "(a)", "b"]);
    await expect(tab("Problemas")).toHaveAccessibleName(/2 não lidos$/);
    await browser.keyboard.press("ArrowRight");
    await expect.poll(() => marks(browser)).toEqual(["s"]);
    await markAll.focus();
    await browser.keyboard.press("Enter");
    await expect.poll(() => marks(browser)).toEqual(["(s)"]);
    await expect(box.getByRole("status")).toContainText(/^Marcado como lido\. .*um-projeto$/);
    expect(await focused(browser), "desabilitado, e ainda com o foco").toBe("notifications-mark-all");
    await expect(count, "só a aba aberta").toHaveText("2");

    await browser.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    await browser.reload();
    await expect(count).toHaveText("2");
    await open();
    await expect(tab("Todas")).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => marks(browser)).toEqual(["disk", "b", "(a)", "(s)"]);
  });

  test("notifications-mark-as-read: a serious error is unread again after a day with the screen open, and what was hidden before is read", async ({
    app,
    screen,
    browser,
  }) => {
    let list: unknown[] = [DISK, fake("a"), fake("c")];
    await serve(browser, () => list);
    const { box, count, markAll, open, tab } = parts(screen, browser);
    await browser.clock.install({ time: new Date(2026, 11, 30, 12, 0, 0) });
    await app.open("/help");
    // Recarregar com o código da tela ainda chegando faz o roteador recarregar
    // também, e no Firefox uma recarga interrompe a outra.
    await browser.locator("#quickstart").waitFor();
    // O formato de quando se escondia para sempre.
    await browser.evaluate((name) => localStorage.setItem(name, JSON.stringify(["c"])), storageKey());
    await browser.reload();
    await expect(count).toHaveText("2");
    await open();
    await expect.poll(() => marks(browser)).toEqual(["disk", "a", "(c)"]);
    await markAll.tap();
    await expect(count).toHaveCount(0);
    await browser.clock.runFor(23 * HOUR);
    await expect.poll(() => marks(browser)).toEqual(["(disk)", "(a)", "(c)"]);
    await browser.clock.runFor(HOUR + 1_000);
    await expect.poll(() => marks(browser)).toEqual(["disk", "(a)", "(c)"]);
    await expect(count).toHaveText("1");
    await tab("Sugestões").tap();
    await expect(box).toContainText("Nenhuma sugestão nesta lista.");
    await browser.keyboard.press("Escape");

    list = [];
    await browser.reload();
    await open();
    await expect(box).toContainText("Tudo em ordem");
    await expect(box.getByRole("tab")).toHaveCount(0);
    await expect(count).toHaveCount(0);
  });

  test("notifications-mark-as-read: two tabs of the browser, and the layout at 1440 and 390 in three languages", async ({
    app,
    screen,
    browser,
  }) => {
    await serve(browser, () => [DISK, fake("a"), ...Array.from({ length: 12 }, (_, at) => fake(`n${at}`)), SUGGESTION]);
    const { box, count, open } = parts(screen, browser);
    await app.open("/help");
    await open();
    // Outra aba grava, e o navegador só avisa as que não gravaram: um quadro faz o papel dela.
    await browser.evaluate((name) => {
      const other = document.createElement("iframe");
      document.body.append(other);
      other.contentWindow!.localStorage.setItem(name, JSON.stringify([{ count: 3, from: Date.now(), id: "a", severity: "warning" }]));
      other.remove();
    }, storageKey());
    await expect.poll(async () => (await marks(browser)).slice(0, 3)).toEqual(["disk", "(a)", "n0"]);
    await browser.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    const names = {
      en: ["All", "Problems", "Suggestions", "Mark all as read"],
      es: ["Todas", "Problemas", "Sugerencias", "Marcar todos como leídos"],
      "pt-BR": ["Todas", "Problemas", "Sugestões", "Marcar todos como lidos"],
    };
    for (const [locale, texts] of Object.entries(names)) {
      for (const [width, height] of [[1440, 900], [390, 844]] as const) {
        await browser.setViewport({ width, height });
        await browser.evaluate((name) => localStorage.setItem("PARAGLIDE_LOCALE", name), locale);
        await browser.reload();
        await expect(count).toBeVisible();
        await browser.evaluate(() => document.querySelector<HTMLElement>('[data-testid="notifications-bell"]')!.click());
        await expect(box).toBeVisible();
        for (const text of texts) await expect(box).toContainText(text);
        const layout = () =>
          browser.evaluate(() => {
            const panel = document.querySelector<HTMLElement>('[data-testid="notifications"]')!;
            const edge = panel.getBoundingClientRect();
            const tabs = panel.querySelector<HTMLElement>('[role="tablist"]')!;
            const all = panel.querySelector('[data-testid="notifications-mark-all"]')!.getBoundingClientRect();
            const rows = panel.querySelector('[data-testid="notifications-list"]')!;
            return {
              fixed: all.bottom <= edge.bottom && all.top >= rows.getBoundingClientRect().bottom,
              right: Math.round(edge.right - all.right) < 16,
              scrolls: rows.scrollHeight > rows.clientHeight && rows.scrollWidth <= rows.clientWidth,
              tabs: tabs.scrollWidth <= tabs.clientWidth && Math.round(tabs.getBoundingClientRect().width) >= Math.round(edge.width) - 34,
            };
          });
        await expect.poll(layout, { message: `${locale} ${width}` }).toEqual({ fixed: true, right: true, scrolls: true, tabs: true });
      }
    }
  });

  test("notifications-mark-as-read: a double click marks once, and only a very low window scrolls the whole panel", async ({
    app,
    screen,
    browser,
  }) => {
    await serve(browser, () => [DISK, fake("a"), ...Array.from({ length: 12 }, (_, at) => fake(`n${at}`))]);
    const { box, count, open } = parts(screen, browser);
    await app.open("/help");
    await open();
    const button = browser.locator('[data-notice-id="a"] [data-notice-mark]');
    // Com o painel ainda crescendo, o segundo clique pode cair fora do botão.
    await expect
      .poll(() => browser.evaluate(() => document.querySelector('[data-testid="notifications"]')!.getAnimations().length))
      .toBe(0);
    await browser.evaluate(() => {
      const mark = document.querySelector<HTMLElement>('[data-notice-id="a"] [data-notice-mark]')!;
      mark.addEventListener("click", ({ detail }) => (mark.dataset.clicks = `${mark.dataset.clicks ?? ""}${detail}`));
    });
    await button.dblclick();
    await expect(button, "os dois cliques chegaram").toHaveAttribute("data-clicks", "12");
    await expect(button).toHaveText("Marcar como não lido");
    await expect.poll(async () => (await marks(browser)).slice(0, 3)).toEqual(["disk", "(a)", "n0"]);
    await browser.keyboard.press("Escape");
    await expect(box).toHaveCount(0);

    // 844x390 com zoom de 200%, 1280x1024 com 400%, e as que continuam com a lista rolando.
    for (const [width, height, whole] of [[422, 195, true], [320, 256, true], [640, 360, false], [844, 390, false]] as const) {
      await browser.setViewport({ width, height });
      await browser.reload();
      await expect(count).toBeVisible();
      await browser.evaluate(() => document.querySelector<HTMLElement>('[data-testid="notifications-bell"]')!.click());
      await expect(box).toBeVisible();
      // Levar à vista um texto escondido do fim da lista não pode rolar o painel de cabeçalho fixo.
      const scroll = () =>
        browser.evaluate(() => {
          const panel = document.querySelector<HTMLElement>('[data-testid="notifications"]')!;
          const list = panel.querySelector<HTMLElement>('[data-testid="notifications-list"]')!;
          const all = panel.querySelector('[data-testid="notifications-mark-all"]')!;
          const hidden = [...list.querySelectorAll(".sr-only")].at(-1)!;
          hidden.scrollIntoView({ block: "end" });
          const header = panel.scrollTop === 0;
          all.scrollIntoView({ block: "end" });
          const edge = panel.getBoundingClientRect();
          const button = all.getBoundingClientRect();
          return {
            footer: button.top >= edge.top && button.bottom <= edge.bottom && button.bottom <= innerHeight,
            header,
            list: list.scrollHeight > list.clientHeight,
            panel: panel.scrollHeight > panel.clientHeight,
          };
        });
      await expect.poll(scroll, { message: `${width}x${height}` }).toEqual({ footer: true, header: !whole, list: !whole, panel: whole });
      await browser.keyboard.press("Escape");
    }
  });
});

describe("notifications-projects-are-different", { session: "root" }, () => {
  const PAIR = { ids: ["id-a", "id-b"], names: ["acme-loja", "beta-loja"] };
  const SAME = fake("same", {
    count: 2,
    kind: "shared_project_name",
    operation: { arguments: {}, id: "merge_project" },
    params: { name: "loja", project_ids: PAIR.ids, projects: PAIR.names },
    project: null,
    since: null,
  });

  test.beforeEach(() => {
    PAIR.names = ["acme-loja", "beta-loja"];
    SAME.params = { ...SAME.params, projects: PAIR.names };
  });

  /** O engine de mentira: guarda se o par foi decidido; `answer` responde no lugar dele. */
  async function engine(browser: Browser, answer: (method: string) => { body: unknown; status: number } | null = () => null) {
    const state = { decided: false, sent: [] as string[] };
    const json = (body: unknown, status = 200) => ({ body: JSON.stringify(body), headers: { "content-type": "application/json" }, status });
    await browser.route({ method: "GET", url: /\/assistant\/notices$/ }, (route) =>
      route.fulfill(json({ more: 0, notices: [DISK, ...(state.decided ? [] : [SAME]), fake("z")] })),
    );
    await browser.route({ method: "GET", url: /\/api\/v1\/projects\?workspace=/ }, (route) =>
      route.fulfill(json(PAIR.ids.map((id, at) => ({ page_count: 0, project_id: id, project_name: PAIR.names[at], workspace_id: "id-ws", workspace_name: workspace() })))),
    );
    await browser.route({ method: "GET", url: /\/distinct-projects$/ }, (route) =>
      route.fulfill(
        json({
          decisions: state.decided
            ? [{ decided_at: "2026-12-26T15:04:05Z", decided_by: credentials.user("root").username, project_ids: PAIR.ids, projects: PAIR.names, workspace: workspace(), workspace_id: "id-ws" }]
            : [],
        }),
      ),
    );
    for (const method of ["POST", "DELETE"] as const) {
      await browser.route({ method, url: /\/distinct-projects$/ }, (route) => {
        state.sent.push(method);
        const instead = answer(method);
        if (instead) return route.fulfill(json(instead.body, instead.status));
        state.decided = method === "POST";
        return route.fulfill(json({ changed: 1 }));
      });
    }
    return state;
  }
  const order = (browser: Browser) =>
    browser.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid="notifications"] :is([data-notice-id], [data-distinct-line])')].map(
        ({ dataset }) => dataset.noticeId ?? `[${dataset.distinctLine}]`,
      ),
    );
  const active = (browser: Browser) => browser.evaluate(() => document.activeElement?.textContent || document.activeElement?.getAttribute("aria-label"));

  test("notifications-projects-are-different: by the keyboard alone, the focus stays, and a refusal keeps the notice", async ({ app, screen, browser }) => {
    let refuse = true;
    const state = await engine(browser, () => (refuse ? { body: { code: "unavailable", error: "file" }, status: 503 } : null));
    const { box, count, open } = parts(screen, browser);
    await app.open("/help");
    await expect(count).toHaveText("3");
    await open();
    await browser.evaluate(() => document.querySelector<HTMLElement>('[data-notice-id="same"] [data-distinct]')!.focus());
    await browser.keyboard.press("Enter");
    await expect(box.getByRole("status")).toContainText("O servidor não consegue ler nem gravar estas decisões agora.");
    expect(await order(browser)).toEqual(["disk", "same", "z"]);
    expect(await active(browser)).toBe("São projetos diferentes");
    await expect(count).toHaveText("3");

    refuse = false;
    await browser.keyboard.press("Enter");
    await expect.poll(() => order(browser)).toEqual(["disk", "[same]", "z"]);
    await expect.poll(() => active(browser)).toBe("Desfazer");
    await expect(count).toHaveText("2");
    await browser.keyboard.press("Enter");
    await expect.poll(() => order(browser)).toEqual(["disk", "same", "z"]);
    await expect.poll(() => active(browser)).toBe("São projetos diferentes");

    await browser.keyboard.press("Enter");
    await expect.poll(() => active(browser)).toBe("Desfazer");
    await browser.evaluate(() => document.querySelector<HTMLElement>("[data-distinct-open]")!.focus());
    await browser.keyboard.press("Enter");
    await expect.poll(() => active(browser)).toBe("Voltar às notificações");
    await browser.evaluate(() => document.querySelector<HTMLElement>("[data-distinct-pair] [data-distinct]")!.focus());
    await browser.keyboard.press("Enter");
    await expect(box).toContainText("Nenhum projeto está marcado como diferente.");
    await expect.poll(() => active(browser)).toBe("Voltar às notificações");
    await browser.keyboard.press("Enter");
    await expect.poll(() => order(browser)).toEqual(["disk", "same", "z"]);
    await browser.keyboard.press("Escape");
    await expect(box).toHaveCount(0);
    expect(await focused(browser)).toBe("notifications-bell");
    expect(state.sent).toEqual(["POST", "POST", "DELETE", "POST", "DELETE"]);
  });

  test("notifications-projects-are-different: a double click marks once, the panel stays open, and nothing is cut at 1440, 390 and 320 in three languages", async ({
    app,
    screen,
    browser,
  }) => {
    const state = await engine(browser);
    const { box, count, open } = parts(screen, browser);
    await app.open("/help");
    await open();
    await expect
      .poll(() => browser.evaluate(() => document.querySelector('[data-testid="notifications"]')!.getAnimations().length))
      .toBe(0);
    await browser.locator('[data-notice-id="same"] [data-distinct]').dblclick();
    await expect.poll(() => order(browser)).toEqual(["disk", "[same]", "z"]);
    expect(state.sent).toEqual(["POST"]);
    const texts = {
      en: ["They are different projects", "Different projects (1)"],
      es: ["Son proyectos diferentes", "Proyectos diferentes (1)"],
      "pt-BR": ["São projetos diferentes", "Projetos diferentes (1)"],
    };
    /** Todo texto do painel cabe, e a ação nova fica abaixo das outras. */
    const fits = () =>
      browser.evaluate(() => {
        const panel = document.querySelector<HTMLElement>('[data-testid="notifications"]')!;
        const edge = panel.getBoundingClientRect();
        const cut = [...panel.querySelectorAll<HTMLElement>("button, p, h2")].filter((one) => {
          if (one.closest(".sr-only")) return false;
          const box = one.getBoundingClientRect();
          return box.width > 0 && (box.left < edge.left || box.right > edge.right || one.scrollWidth > one.clientWidth + 1);
        });
        const added = panel.querySelector('[data-notice-id="same"] [data-distinct]')?.getBoundingClientRect();
        const others = panel.querySelector('[data-notice-id="same"] [data-notice-mark]')?.getBoundingClientRect();
        return { below: added && others ? added.top >= others.bottom : null, cut: cut.map((one) => one.textContent) };
      });
    await box.getByRole("button", "Desfazer").tap();
    await expect.poll(() => order(browser)).toEqual(["disk", "same", "z"]);
    // Pelo teclado: o painel fica surdo por meio segundo no ponto do último clique, e as voltas
    // deste laço caem no mesmo ponto antes disso.
    const press = async (button: ReturnType<typeof box.getByRole>) => {
      await button.focus();
      await browser.keyboard.press("Enter");
    };
    for (const [locale, [action, list]] of Object.entries(texts)) {
      await browser.evaluate((name) => localStorage.setItem("PARAGLIDE_LOCALE", name), locale);
      await app.open("/help");
      for (const [width, height] of [[1440, 900], [390, 844], [320, 640]] as const) {
        const at = `${locale} ${width}`;
        await browser.setViewport({ width, height });
        await expect(count).toHaveText("3");
        await browser.evaluate(() => document.querySelector<HTMLElement>('[data-testid="notifications-bell"]')!.click());
        await expect(box).toContainText(action);
        await expect.poll(fits, { message: at }).toEqual({ below: true, cut: [] });
        await press(box.getByRole("button", action));
        await expect(box.getByRole("button", list)).toBeVisible();
        await expect.poll(fits, { message: `${at}, a linha` }).toEqual({ below: null, cut: [] });
        await press(box.getByRole("button", list));
        const pair = browser.locator("[data-distinct-pair]");
        await expect(pair).toHaveCount(1);
        await expect.poll(fits, { message: `${at}, a lista` }).toEqual({ below: null, cut: [] });
        await press(pair.getByRole("button"));
        await expect(pair).toHaveCount(0);
        await browser.keyboard.press("Escape");
        await expect(box).toHaveCount(0);
      }
    }
  });

  test("notifications-projects-are-different: long names of mixed direction stay inside the panel, in the notice, the line and the list", async ({
    app,
    screen,
    browser,
  }) => {
    const long = "x".repeat(400);
    const names = [
      [long, "\u202Eoãrdauq <img src=x>"],
      [long, "\u05d0\u05d1\u05d2 1"],
      ["\u0627\u0628 1", long],
      [long, "evil\u2066 <img src=x>"],
    ];
    const state = await engine(browser);
    const { box, open } = parts(screen, browser);
    /** Quanto o texto passa da borda do painel, à esquerda ou à direita; no máximo, zero. */
    const over = (within: string) =>
      browser.evaluate((selector) => {
        const panel = document.querySelector<HTMLElement>('[data-testid="notifications"]')!;
        const edge = panel.getBoundingClientRect();
        const texts = [...panel.querySelectorAll(`${selector} p`)];
        const boxes = texts.flatMap((text) => {
          const range = document.createRange();
          range.selectNodeContents(text);
          return [text.getBoundingClientRect(), ...range.getClientRects()].filter(({ width }) => width > 1);
        });
        return { found: texts.length > 0, images: panel.querySelectorAll("img").length, over: Math.max(0, ...boxes.map(({ left, right }) => Math.round(Math.max(edge.left - left, right - edge.right)))) };
      }, within);
    const inside = { found: true, images: 0, over: 0 };
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      for (const [at, pair] of names.entries()) {
        PAIR.names = pair;
        SAME.params = { ...SAME.params, projects: pair };
        state.decided = false;
        await browser.setViewport({ width, height });
        await app.open("/help");
        await open();
        const message = `${width}, par ${at}`;
        await expect.poll(() => over('[data-notice-id="same"]'), { message: `${message}, o aviso` }).toEqual(inside);
        await box.getByRole("button", "São projetos diferentes").tap();
        await expect(box.getByRole("button", "Projetos diferentes (1)")).toBeVisible();
        await expect.poll(() => over("[data-distinct-line]"), { message: `${message}, a linha` }).toEqual(inside);
        await box.getByRole("button", "Projetos diferentes (1)").tap();
        await expect.poll(() => over("[data-distinct-pair]"), { message: `${message}, a lista` }).toEqual(inside);
      }
    }
  });

  for (const admin of [true, false]) {
    test(`notifications-projects-are-different: another account, ${admin ? "an administrator" : "not an administrator"}, signed in elsewhere with the list open: the panel goes back to the notices`, async ({
      app,
      screen,
      browser,
    }) => {
      const state = await engine(browser);
      state.decided = true;
      const { box, open } = parts(screen, browser);
      await app.open("/help");
      await open();
      await box.getByRole("button", "Projetos diferentes (1)").tap();
      const me = {
        capabilities: { admin, normal_read: true, normal_write: true, user_management: admin },
        must_change_password: false,
        name: "Outra",
        role: admin ? "root" : "user",
        username: "outra",
        via: "session",
      };
      await browser.route({ method: "GET", url: /\/auth\/me$/ }, (route) =>
        route.fulfill({ body: JSON.stringify(me), headers: { "content-type": "application/json" }, status: 200 }),
      );
      await browser.locator("[data-distinct-pair]").getByRole("button", "Desfazer").tap();
      await expect.poll(() => order(browser)).toEqual(["disk", "z"]);
      await expect(box).not.toContainText("Nenhum projeto está marcado como diferente.");
      await expect(box.getByRole("button", "Projetos diferentes (1)")).toHaveCount(admin ? 1 : 0);
      expect(state.sent).toEqual([]);
      expect(await browser.evaluate(() => document.querySelector('[data-testid="notifications"]')!.contains(document.activeElement))).toBe(true);
    });
  }
});
