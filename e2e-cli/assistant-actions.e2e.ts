import { randomUUID } from "node:crypto";

import { describe, test } from "@e2e-dev/web";
import type { Browser } from "@e2e-dev/web";
import { expect } from "e2e";

import {
  LONG_START,
  NO_ASSISTANT,
  assistantPanel,
  hasAssistant,
  script,
  step,
  storedPage,
  stubCalls,
} from "./assistant-helpers.js";
import { purgeTestProject, rootApi, seededCredentials, writeTestPage } from "./helpers.js";
import type { RootApi } from "./helpers.js";

// O cartão de ação fixo acima do campo de pergunta: onde fica, como recolhe, uma
// ação por vez e o que a conversa guarda. As posições são medidas na tela.

const workspace = () => seededCredentials().workspace;
const DECISAO = "decisions/prazo-de-entrega.md";

async function withProject(run: (project: string, api: RootApi) => Promise<void>): Promise<void> {
  const project = `e2e-act-${randomUUID().slice(0, 8)}`;
  const api = await rootApi();
  try {
    await writeTestPage(api, project, DECISAO, "# Prazo de entrega\n\nO prazo é de 5 dias.\n");
    await run(project, api);
  } finally {
    await purgeTestProject(api, project);
  }
}

const rename = (to: string) =>
  step("propose_operation", { operation: "rename_project", params: { to }, summary: "Trocar o nome" });
const create = (path: string) =>
  step("propose_write_page", { path, content: `# ${path}\n\nTexto novo.\n`, summary: `Criar ${path}` });

/** Onde estão a conversa, o cartão e o campo, depois de a tela assentar. */
const layout = (browser: Browser, scrollTo?: number) =>
  browser.evaluate(async (top) => {
    const log = document.querySelector('#assistant-panel [role="log"]')!;
    if (top !== null) log.scrollTop = top;
    await new Promise((done) => setTimeout(done, 400));
    const panel = document.querySelector("#assistant-panel")!.getBoundingClientRect();
    const dock = document.querySelector('[data-testid="assistant-actions"]');
    const card = dock?.getBoundingClientRect();
    const field = document.querySelector('#assistant-panel [data-ui="input-group"], #assistant-panel textarea')!;
    const view = log.getBoundingClientRect();
    return {
      atEnd: log.scrollHeight - log.scrollTop - log.clientHeight < 2,
      belowConversation: card ? card.top >= view.bottom - 1 : null,
      aboveField: card ? card.bottom <= field.getBoundingClientRect().top + 1 : null,
      share: card ? card.height / panel.height : 0,
      scrollTop: Math.round(log.scrollTop),
      sideways: document.querySelector("#assistant-panel")!.scrollWidth > panel.width + 1,
    };
  }, scrollTo ?? null);

/** O stub entrega o texto em dois pedaços. Aqui toda resposta cresce a cada 50 ms, até
 * o teste mandar parar. */
const growing = (browser: Browser, head: string, piece: string) =>
  browser.evaluate(
    ([start, next]) => {
      const page = window as unknown as { finish: boolean; real?: typeof fetch; sent: number };
      const real = (page.real ??= window.fetch.bind(window));
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.endsWith("/assistant/turn")) return real(input, init);
        page.finish = false;
        page.sent = 0;
        const encoder = new TextEncoder();
        let all = "";
        const body = new ReadableStream({
          start(stream) {
            const put = (event: string, data: unknown) =>
              stream.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
            const add = (text: string) => {
              all += text;
              put("delta", { text });
              page.sent += 1;
            };
            add(start!);
            const timer = setInterval(() => {
              add(next!);
              if (!page.finish) return;
              clearInterval(timer);
              put("answer", { citations: [], text: all });
              put("done", {});
              stream.close();
            }, 50);
          },
        });
        return Promise.resolve(new Response(body, { headers: { "content-type": "text/event-stream" } }));
      };
    },
    [head, piece],
  );

/** Defeito conhecido, anterior ao cartão de ação: no WebKit, um layout forçado no meio
 * da troca do texto leva a posição ao topo, e a biblioteca solta o fim. Acontece com
 * tabela e código, e no fim da resposta. Lá, as jornadas não conferem esses pontos. */
const losesTheEnd = (browser: Browser) =>
  browser.evaluate(() => /AppleWebKit/.test(navigator.userAgent) && !/Chrom/.test(navigator.userAgent));

const arriving = (browser: Browser) => {
  const sent = () => browser.evaluate(() => (window as unknown as { sent: number }).sent);
  return {
    /** Quanto falta para o fim, em px. */
    left: () =>
      browser.evaluate(() => {
        const log = document.querySelector('#assistant-panel [role="log"]')!;
        return Math.round(log.scrollHeight - log.scrollTop - log.clientHeight);
      }),
    more: async (count: number) => {
      const from = await sent();
      await expect.poll(async () => (await sent()) - from >= count).toBe(true);
    },
  };
};

const finishAnswer = async (browser: Browser, chat: ReturnType<typeof assistantPanel>) => {
  await browser.evaluate(() => {
    (window as unknown as { finish: boolean }).finish = true;
  });
  await chat.settled();
};

/** A seta que abre e recolhe: tamanho e distância até a borda e o topo do cartão. */
const arrow = (browser: Browser) =>
  browser.evaluate(async () => {
    await new Promise((done) => setTimeout(done, 300));
    const card = document.querySelector('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])')!;
    const seen = [...card.querySelectorAll("[data-action-arrow] svg")].filter((one) => one.getBoundingClientRect().width > 0);
    const box = card.getBoundingClientRect();
    const at = seen[0]!.getBoundingClientRect();
    const row = seen[0]!.closest('[data-testid="assistant-action-expand"], [data-slot="action-header"]')!;
    const round = (value: number) => Math.round(value * 10) / 10;
    return {
      arrows: seen.length,
      fromRight: round(box.right - at.right),
      fromTop: round(at.top - box.top),
      row: row.clientHeight,
      width: round(at.width),
      x: round(at.x),
    };
  });

describe("assistant-decide-an-action", { session: "root" }, () => {
  test.beforeEach(() => test.skip(!hasAssistant(), NO_ASSISTANT));

  test("assistant-decide-an-action: the card stays between the conversation and the field, collapses, and the conversation keeps its place", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = `Renomeie ${project}, com explicação longa.`;
      await script(question, { plan: [rename(`${project}-novo`)], text: `${LONG_START}\n\n`.repeat(8) });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      await expect(chat.card).toContainText("Renomear projeto");
      const placed = { aboveField: true, belowConversation: true, sideways: false };
      const open = await layout(browser);
      expect(open).toMatchObject({ ...placed, atEnd: true });
      expect(open.share).toBeLessThan(0.61);

      // O mesmo fundo e a mesma borda do campo de pergunta, nos dois temas.
      const surfaces = () =>
        browser.evaluate(async () => {
          const look = (element: Element) => {
            const { backgroundColor, borderTopColor, borderTopWidth } = getComputedStyle(element);
            return [backgroundColor, borderTopColor, borderTopWidth].join(" ");
          };
          const card = document.querySelector('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])')!;
          const shown = [...card.children].find((one) => one.getBoundingClientRect().height > 0)!;
          const field = document.querySelector("#assistant-panel textarea")!.closest('[data-slot="input-group"]')!;
          (document.activeElement as HTMLElement | null)?.blur();
          const root = document.documentElement;
          const before = root.classList.contains("dark");
          const pairs = [];
          for (const dark of [false, true]) {
            root.classList.toggle("dark", dark);
            await new Promise((done) => setTimeout(done, 250));
            pairs.push({ card: look(shown), dark, field: look(field) });
          }
          root.classList.toggle("dark", before);
          return pairs;
        });
      for (const { card, dark, field } of await surfaces()) expect({ card, dark }).toEqual({ card: field, dark });

      await chat.card.getByRole("button", "Recolher").tap();
      const row = chat.card.getByRole("button", new RegExp(`Renomear projeto · .*${project}`));
      await expect(row).toBeVisible();
      await expect(chat.card.getByRole("button", "Executar")).toBeHidden();
      const collapsed = await layout(browser);
      expect(collapsed).toMatchObject({ ...placed, atEnd: true });
      expect(collapsed.share).toBeLessThan(open.share);
      for (const { card, dark, field } of await surfaces()) expect({ card, dark }).toEqual({ card: field, dark });
      await row.tap();
      await expect(chat.card.getByRole("button", "Executar")).toBeVisible();
      expect(await layout(browser)).toMatchObject({ ...placed, atEnd: true });

      // Quem rolou para cima fica onde está quando o cartão cresce ou some.
      const up = await layout(browser, 40);
      expect(up).toMatchObject({ atEnd: false });
      await chat.card.getByRole("button", "Recolher").tap();
      expect((await layout(browser)).scrollTop).toBe(up.scrollTop);
      await row.tap();
      await chat.decide("Cancelar");
      await expect(browser.locator('[data-testid="assistant-actions"]')).toHaveCount(0);
      expect((await layout(browser)).scrollTop).toBe(up.scrollTop);
      await expect(chat.card.getByRole("status")).toHaveText("cancelada");
      await expect(chat.field).toBeFocused();
      expect(await storedPage(api, project, DECISAO)).toContain("O prazo é de 5 dias.");
    });
  });

  test("assistant-decide-an-action: two actions come one at a time, and each button acts on the one on screen", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const [first, second] = ["notes/primeira.md", "notes/segunda.md"];
      const question = `Crie duas notas em ${project}.`;
      const next = `E as notas de ${project}?`;
      await script(question, { plan: [create(first), create(second)], text: "Duas notas para você decidir." });
      await script(next, { text: "Uma foi criada." });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(question);
      await chat.settled();
      const dock = browser.locator('[data-testid="assistant-actions"]');
      const card = browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])');
      await expect(card).toHaveCount(1);
      await expect(card).toContainText("1/2");
      await expect(card).toContainText(first);
      await card.getByRole("button", "Próxima ação").tap();
      await expect(card).toContainText("2/2");
      await expect(card).toContainText(second);
      await chat.decide("Confirmar", card);
      await expect(card).toContainText(first);
      await expect(card.getByRole("button", "Próxima ação")).toHaveCount(0);
      expect(await storedPage(api, project, second)).toContain("Texto novo.");
      expect(await storedPage(api, project, first)).toBeNull();

      await card.getByRole("button", "Cancelar").press("Enter");
      await expect(dock).toHaveCount(0);
      const records = chat.answer.getByRole("status");
      await expect(records).toHaveCount(2);
      await expect(records.first()).toHaveText("cancelada");
      await expect(records.last()).toHaveText("feito");
      expect(await storedPage(api, project, first)).toBeNull();
      await chat.ask(next);
      await expect(chat.answer).toContainText("Uma foi criada.");
      const told = JSON.stringify((await stubCalls(next)).map((call) => call.messages));
      expect(told).toContain("discarded by the user, nothing changed");
      expect(told).toContain("confirmed by the user and applied");
    });
  });

  test("assistant-decide-an-action: a question with the card waiting only collapses it, and a newer proposal takes its place", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const question = `Una ${project}-x com ${project}, agora.`;
      const doubt = `O que muda em ${project}?`;
      const other = `Prefiro renomear ${project}.`;
      const gone = `${project}-x`;
      try {
        await writeTestPage(api, gone, DECISAO, "# Prazo de entrega\n\nEram 9 dias.\n");
        await script(question, {
          plan: [
            step("propose_operation", {
              operation: "merge_project",
              params: { workspace: workspace(), from: gone, into: project },
              summary: "Juntar",
            }),
          ],
          text: "Preparei a união.",
        });
        await script(doubt, { text: "As páginas mudam de projeto." });
        await script(other, { plan: [rename(`${project}-novo`)], text: "Preparei o novo nome." });
        const chat = assistantPanel(screen, browser);
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await chat.ask(question);
        await chat.settled();
        const dock = browser.locator('[data-testid="assistant-actions"]');
        const typed = dock.getByRole("textbox", `Digite ${gone} para confirmar`);
        await typed.fill(gone);

        await chat.ask(doubt, "enter");
        await expect(chat.answer).toContainText("As páginas mudam de projeto.");
        await chat.settled();
        await expect(typed).toBeHidden();
        expect(await storedPage(api, gone, DECISAO)).toContain("Eram 9 dias.");
        await dock.getByRole("button", /Unir projetos/).tap();
        await expect(typed).toHaveValue(gone);

        // A janela encolhe e volta: a conversa segue mostrando o fim.
        await browser.setViewport({ width: 320, height: 640 });
        await layout(browser);
        await browser.setViewport({ width: 1280, height: 720 });
        await chat.ask(other);
        await chat.settled();
        expect(await layout(browser)).toMatchObject({ aboveField: true, atEnd: true, belowConversation: true });
        await expect(browser.locator('[data-testid="assistant-actions"] [data-proposal-id]')).toHaveCount(1);
        await expect(dock).toContainText("Renomear projeto");
        await expect(chat.answers.first().getByRole("status")).toHaveText("substituída por outra proposta");
        expect(await storedPage(api, gone, DECISAO)).toContain("Eram 9 dias.");
      } finally {
        await purgeTestProject(api, gone);
      }
    });
  });

  test("assistant-decide-an-action: a refused action stays with the reason until the person cancels it", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const taken = `${project}-ocupado`;
      const question = `Renomeie ${project} para ${taken}.`;
      try {
        await script(question, { plan: [rename(taken)], text: "Preparei o novo nome." });
        const chat = assistantPanel(screen, browser);
        await browser.setViewport({ width: 320, height: 700 });
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await chat.ask(question);
        await chat.settled();
        expect(await layout(browser)).toMatchObject({ aboveField: true, belowConversation: true, sideways: false });
        // Outra pessoa usa o nome antes de esta decidir.
        await writeTestPage(api, taken, DECISAO, "# Outro\n\nDe outra pessoa.\n");
        await chat.decide("Executar");
        await expect(chat.card.getByRole("alert")).toContainText("Já existe um projeto com esse nome");
        const dock = browser.locator('[data-testid="assistant-actions"]');
        await expect(dock).toHaveCount(1);
        await expect(chat.answer.getByRole("status")).toHaveCount(0);
        // Só resta cancelar.
        await expect(browser.locator('[data-testid="assistant-action-footer"] button')).toHaveCount(1);
        await chat.decide("Cancelar");
        await expect(dock).toHaveCount(0);
        await expect(chat.answer.getByRole("status")).toHaveText("cancelada");
        expect(await storedPage(api, project, DECISAO)).toContain("O prazo é de 5 dias.");
      } finally {
        await purgeTestProject(api, taken);
      }
    });
  });

  test("assistant-decide-an-action: the arrow stays in the same place, open or collapsed, with and without the pager", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project) => {
      const one = `Troque o nome de ${project}, só isso.`;
      const two = `Crie duas notas em ${project}, por favor.`;
      await script(one, { plan: [rename(`${project}-novo`)], text: "Preparei o novo nome." });
      await script(two, { plan: [create("notes/a.md"), create("notes/b.md")], text: "Duas notas." });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      const card = browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden])');
      const row = browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden]) [data-testid="assistant-action-expand"]');
      for (const [question, pager] of [[one, 0], [two, 1]] as const) {
        await browser.setViewport({ width: 1280, height: 720 });
        await chat.ask(question);
        await chat.settled();
        await expect(browser.locator('[data-testid="assistant-actions"] [data-proposal-id]:not([hidden]) [data-testid="assistant-action-pager"]')).toHaveCount(pager);
        for (const width of [1280, 320]) {
          await browser.setViewport({ width, height: 720 });
          const open = await arrow(browser);
          expect(open).toMatchObject({ arrows: 1 });
          await card.getByRole("button", "Recolher").tap();
          await expect(row).toBeVisible();
          expect(await arrow(browser)).toEqual(open);
          await row.tap();
          await expect(row).toHaveCount(0);
          expect(await arrow(browser)).toEqual(open);
        }
      }
    });
  });

  test("assistant-decide-an-action: a double click on the arrow of the collapsed card opens it and runs nothing", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const gone = `${project}-x`;
      try {
        await writeTestPage(api, gone, DECISAO, "# Prazo de entrega\n\nEram 9 dias.\n");
        const operation = (id: string, params: Record<string, unknown>) =>
          step("propose_operation", { operation: id, params, summary: "Motivo" });
        const cases = [
          ["Executar", operation("commit", { message: `Ponto de ${project}` })],
          ["Executar", operation("forget_sweep", {})],
          ["Executar", operation("merge_project", { workspace: workspace(), from: gone, into: project })],
          ["Confirmar", create("notes/nova.md")],
        ] as const;
        const chat = assistantPanel(screen, browser);
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        const dock = browser.locator('[data-testid="assistant-actions"]');
        const row = browser.locator('[data-testid="assistant-action-expand"]');
        for (const [label, proposal] of cases) {
          const question = `Prepare ${proposal.args.operation ?? "a nota"} em ${project}.`;
          await script(question, { plan: [proposal], text: "Preparei." });
          await chat.ask(question);
          await chat.settled();
          await expect(dock.getByRole("button", label)).toBeVisible();
          if (proposal.args.operation === "merge_project") {
            await dock.getByRole("textbox", `Digite ${gone} para confirmar`).fill(gone);
          }
          await dock.getByRole("button", "Recolher").tap();
          await expect(row).toBeVisible();
          await expect(browser.locator('[data-testid="assistant-actions"][data-settling]')).toHaveCount(0);
          const at = await browser.evaluate(() => {
            const box = document.querySelector('[data-testid="assistant-action-expand"] [data-action-arrow]')!.getBoundingClientRect();
            return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          });
          await browser.mouse.move(at.x, at.y);
          await browser.mouse.down();
          await browser.mouse.up();
          await browser.mouse.down();
          await browser.mouse.up();
          await expect(row).toHaveCount(0);
          await expect(browser.locator('[data-testid="assistant-actions"][data-settling]')).toHaveCount(0);
          // Era mesmo o botão que estava ali: sem isto a jornada passaria à toa.
          const under = await browser.evaluate(
            ({ x, y }) => document.elementFromPoint(x, y)?.closest('[data-testid="assistant-action-footer"] button')?.textContent ?? null,
            at,
          );
          expect(under).toBe(label);
          await expect(browser.locator('[data-testid="assistant-actions"] [data-status="pending"]')).toHaveCount(1);
        }
        const sent = await browser.evaluate(() =>
          performance
            .getEntriesByType("resource")
            .map(({ name }) => new URL(name).pathname)
            .filter((path) => /\/admin\/(commit|forget-sweep|merge-project)$|\/management\/v1\/pages\//.test(path)),
        );
        expect(sent).toEqual([]);
        expect(await storedPage(api, project, "notes/nova.md")).toBeNull();
        expect(await storedPage(api, gone, DECISAO)).toContain("Eram 9 dias.");
        // Um clique só, com o cartão parado, decide.
        await chat.decide("Confirmar");
        await expect(dock).toHaveCount(0);
        expect(await storedPage(api, project, "notes/nova.md")).toContain("Texto novo.");
      } finally {
        await purgeTestProject(api, gone);
      }
    });
  });

  test("assistant-decide-an-action: the field, the buttons and what is missing stay on screen in any height, with the notices", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project, api) => {
      const gone = `${project}-x`;
      const other = `${project}-outro`;
      try {
        await writeTestPage(api, gone, DECISAO, "# Prazo de entrega\n\nEram 9 dias.\n");
        // O mesmo nome noutro workspace: o cartão ganha o aviso, e fica mais alto.
        await api.call("POST", "/admin/write-page", { body: "# Outro\n", path: DECISAO, project: gone, tier: "semantic", workspace: other });
        const notice = (id: string) => ({
          count: 3,
          id,
          kind: "waiting_messages",
          operation: null,
          params: { days: 7 },
          project,
          severity: "warning",
          since: "2026-12-10T10:00:00Z",
          workspace: workspace(),
        });
        await browser.route({ method: "GET", url: /\/assistant\/notices/ }, (route) =>
          route.fulfill({
            body: JSON.stringify({ more: 0, notices: ["a", "b", "c", "d"].map(notice) }),
            headers: { "content-type": "application/json" },
            status: 200,
          }),
        );
        const question = `Una ${gone} com ${project}, com avisos.`;
        await script(question, {
          plan: [
            step("propose_operation", {
              operation: "merge_project",
              params: { workspace: workspace(), from: gone, into: project },
              summary: "Juntar",
            }),
          ],
          text: "Preparei a união.",
        });
        const chat = assistantPanel(screen, browser);
        await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await chat.ask(question);
        await chat.settled();
        const dock = browser.locator('[data-testid="assistant-actions"]');
        await expect(dock).toContainText("Há outro projeto");
        const line = browser.locator('[data-testid="assistant-notice-bar"] button').first();
        const row = browser.locator('[data-testid="assistant-action-expand"]');
        /** O que não se vê por inteiro no ponto em que deveria estar. */
        const covered = (selectors: string[]) =>
          browser.evaluate(async (wanted) => {
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            return wanted.flatMap((selector) => {
              const all = [...document.querySelectorAll(selector)];
              if (all.length === 0) return [`${selector}: ausente`];
              return all.flatMap((one) => {
                const box = one.getBoundingClientRect();
                const points = [box.top + 2, box.top + box.height / 2, box.bottom - 2];
                const seen = points.every((y) => {
                  const hit = document.elementFromPoint(box.left + box.width / 2, y);
                  return hit !== null && (one.contains(hit) || hit.contains(one));
                });
                return seen && box.height > 0 ? [] : [`${selector}: ${Math.round(box.top)}-${Math.round(box.bottom)}`];
              });
            });
          }, selectors);
        const composer = "#assistant-panel textarea";
        for (const [width, height] of [[1280, 720], [1280, 500], [320, 700], [320, 568]] as const) {
          await browser.setViewport({ width, height });
          await expect(row).toHaveCount(0);
          const card = [
            composer,
            '[data-testid="assistant-action-footer"] button',
            '[data-testid="assistant-action-needs"] input',
            '[data-testid="assistant-action-needs"] [data-operation-undo]',
          ];
          expect({ height, width, covered: await covered(card) }).toEqual({ height, width, covered: [] });
          // O miolo com mais coisa embaixo diz isso.
          const hidden = await browser.evaluate(() => {
            const body = document.querySelector('[data-testid="assistant-action-body"]')!;
            return { more: body.scrollHeight - body.scrollTop - body.clientHeight > 1, said: body.hasAttribute("data-more") };
          });
          expect(hidden.said).toBe(hidden.more);
          await line.tap();
          await expect(row).toBeVisible();
          await expect(line).toHaveAttribute("aria-expanded", "true");
          const list = await covered([composer, '[data-testid="assistant-action-expand"]', '[data-testid="assistant-notice-bar"] > button']);
          expect({ height, width, covered: list }).toEqual({ height, width, covered: [] });
          await row.tap();
          await expect(line).toHaveAttribute("aria-expanded", "false");
        }
        // Na menor janela, com o motivo de uma falha a mais na parte fixa.
        await browser.route({ method: "POST", url: /\/admin\/merge-project$/ }, (route) =>
          route.fulfill({
            body: JSON.stringify({ error: "project has 1 open session(s); finish them before merging the project" }),
            headers: { "content-type": "application/json" },
            status: 409,
          }),
        );
        await dock.getByRole("textbox", `Digite ${gone} para confirmar`).fill(gone);
        await chat.decide("Executar");
        await expect(dock.getByRole("alert")).toBeVisible();
        const failed = await covered([
          composer,
          '[data-testid="assistant-action-footer"] button',
          '[data-testid="assistant-action-needs"] input',
          '[data-testid="assistant-action-needs"] [role="alert"]',
        ]);
        expect(failed).toEqual([]);
      } finally {
        // O workspace inteiro: vazio, ele ficaria na lista das outras jornadas.
        await api.call("POST", "/admin/delete-workspace", { force: true, workspace: other }).catch((error: unknown) => {
          if (!/\b404\b/.test(String(error))) throw error;
        });
        await purgeTestProject(api, gone);
      }
    });
  });

  test("assistant-decide-an-action: the conversation follows its end when the window changes, unless the person scrolled up", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project) => {
      const first = `Troque o nome de ${project}, com calma.`;
      const second = `E o que muda em ${project}?`;
      const third = `Mais alguma coisa em ${project}?`;
      const text = `${LONG_START}\n\n`.repeat(4);
      await script(first, { plan: [rename(`${project}-novo`)], text });
      await script(second, { text });
      await script(third, { text });
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await chat.ask(first);
      await chat.settled();
      for (const [width, height] of [[1280, 560], [320, 640], [1280, 720]] as const) {
        await browser.setViewport({ width, height });
        await expect.poll(async () => (await layout(browser)).atEnd).toBe(true);
      }
      await browser.setViewport({ width: 1280, height: 560 });
      await chat.ask(second);
      await chat.settled();
      if (!(await losesTheEnd(browser))) await expect.poll(async () => (await layout(browser)).atEnd).toBe(true);

      // A roda é da pessoa: daí em diante a janela não a traz de volta.
      const over = await browser.evaluate(() => {
        const box = document.querySelector('#assistant-panel [role="log"]')!.getBoundingClientRect();
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      });
      await browser.mouse.move(over.x, over.y);
      await browser.mouse.wheel(0, -600);
      await expect.poll(async () => (await layout(browser)).atEnd).toBe(false);
      await browser.setViewport({ width: 1280, height: 640 });
      expect(await layout(browser)).toMatchObject({ atEnd: false });
      await chat.ask(third);
      await chat.settled();
      expect(await layout(browser)).toMatchObject({ atEnd: false });
    });
  });

  test("assistant-decide-an-action: while a long answer arrives, who scrolls up stays there, and going back to the end follows it again", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project) => {
      const chat = assistantPanel(screen, browser);
      await app.open(`/s/${workspace()}/${project}`);
      await chat.open();
      await growing(browser, "O começo da resposta, com bastante texto para rolar.\n\n".repeat(30), "Mais uma frase que chega e aumenta a altura da conversa. ");
      const { left, more } = arriving(browser);
      const finish = () => finishAnswer(browser, chat);
      const ways: Array<[string, () => Promise<unknown>]> = [
        ["por programa", () => browser.evaluate(() => document.querySelector('#assistant-panel [role="log"]')!.scrollTo(0, 0))],
        [
          "roda",
          async () => {
            const over = await browser.evaluate(() => {
              const box = document.querySelector('#assistant-panel [role="log"]')!.getBoundingClientRect();
              return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
            });
            await browser.mouse.move(over.x, over.y);
            // Um giro só pode perder para o pedaço que chega junto: a pessoa insiste.
            await expect
              .poll(async () => {
                await browser.mouse.wheel(0, -500);
                await more(2);
                return (await left()) > 200;
              })
              .toBe(true);
          },
        ],
        [
          "PageUp",
          async () => {
            // Só rola com o foco dentro da conversa; no WebKit ela mesma não o recebe.
            await browser.evaluate(() =>
              document.querySelector<HTMLElement>('#assistant-panel [role="log"] [data-role="user"] button')!.focus({ preventScroll: true }),
            );
            await browser.keyboard.press("PageUp");
          },
        ],
      ];
      for (const [way, scroll] of ways) {
        await chat.ask(`Escreva bastante, ${way}.`);
        await more(8);
        await expect.poll(async () => (await left()) < 60).toBe(true);
        await scroll();
        await more(12);
        expect({ away: (await left()) > 200, way }).toEqual({ away: true, way });
        await finish();
        expect({ away: (await left()) > 200, way }).toEqual({ away: true, way });
        await chat.button("Ir para o fim").tap();
        await expect.poll(async () => (await left()) < 2).toBe(true);
      }
      // De volta ao fim no meio de uma resposta, a conversa segue de novo.
      await chat.ask("Escreva mais um pouco.");
      await more(4);
      await ways[0]![1]();
      await more(4);
      await chat.button("Ir para o fim").tap();
      await expect.poll(async () => (await left()) < 60).toBe(true);
      await more(12);
      // Sem seguir, a distância só cresceria: cada pedaço põe mais texto embaixo.
      await expect.poll(async () => (await left()) < 60).toBe(true);
      await finish();
      await expect.poll(async () => (await left()) < 2).toBe(true);
    });
  });

  test("assistant-decide-an-action: an answer with a list, a table or code is followed to its end, and who is reading the middle stays there", async ({
    app,
    screen,
    browser,
  }) => {
    await withProject(async (project) => {
      const start = `${"Uma frase comprida que ocupa a largura do painel inteiro. ".repeat(20)}\n\n`;
      const kinds: Array<[kind: string, head: string, piece: string]> = [
        ["texto", start, "Mais uma frase que chega. "],
        ["lista", start, "- mais um item da lista\n"],
        ["tabela", `${start}| a | b |\n|---|---|\n`, "| um valor | outro valor |\n"],
        ["código", `${start}\`\`\`\n`, "mais uma linha de código\n"],
        ["código em ts", `${start}\`\`\`ts\n`, "const a = 1; // linha\n"],
      ];
      await app.open(`/s/${workspace()}/${project}`);
      const webkit = await losesTheEnd(browser);
      const { left, more } = arriving(browser);
      for (const [kind, head, piece] of webkit ? kinds.slice(0, 1) : kinds) {
        const chat = assistantPanel(screen, browser);
        if (kind !== kinds[0]![0]) await app.open(`/s/${workspace()}/${project}`);
        await chat.open();
        await growing(browser, head, piece);
        // Sem gesto, duas perguntas seguidas.
        for (const question of ["primeira", "segunda"]) {
          await chat.ask(`Escreva uma ${kind}, ${question}.`);
          await more(12);
          await expect.poll(async () => ({ follows: (await left()) < 60, kind, question })).toEqual({ follows: true, kind, question });
          await finishAnswer(browser, chat);
          if (webkit) break;
          await expect.poll(async () => ({ atEnd: (await left()) < 2, kind, question })).toEqual({ atEnd: true, kind, question });
        }
        if (webkit) {
          await chat.button("Ir para o fim").tap();
          await expect.poll(async () => (await left()) < 2).toBe(true);
        }
        // Quem subiu para o meio lê parado, enquanto o resto chega.
        await chat.ask(`Escreva outra ${kind}.`);
        await more(6);
        const top = () => browser.evaluate(() => Math.round(document.querySelector('#assistant-panel [role="log"]')!.scrollTop));
        await browser.evaluate(() => document.querySelector('#assistant-panel [role="log"]')!.scrollTo(0, 120));
        await more(12);
        expect({ kind, top: await top() }).toEqual({ kind, top: 120 });
        await finishAnswer(browser, chat);
        if (!webkit) expect({ kind, top: await top() }).toEqual({ kind, top: 120 });
      }
    });
  });
});
