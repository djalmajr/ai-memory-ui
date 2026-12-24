import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { A, B, bob, button, composer, draft, go, json, key, net, open, panel, settle, setUpApp, start, tearDownApp } from "~/components/assistant-app.testkit";
import { decoded, fakePixels, picture, pixels } from "~/components/assistant-images.testkit";
import type { AssistantStatus, ImageStatus } from "~/lib/assistant-api";
import { acceptedFiles, imageLimits, pastedFiles } from "~/lib/assistant-images";
import { resetAssistantPanel } from "~/lib/assistant-panel-state";
import { signOut, applyServerIdentity } from "~/lib/auth";
import { switchLocale } from "~/lib/i18n";

// As imagens no app real; só a rede e os pixels são falsos.

const LIMITS: ImageStatus = {
  max_bytes: 1_048_576,
  max_count: 4,
  max_side: 1568,
  types: ["image/png", "image/jpeg", "image/webp"],
};

const all = <T extends HTMLElement>(selector: string, scope: ParentNode = panel()!) => [...scope.querySelectorAll<T>(selector)];
const drafts = (scope?: ParentNode) => all('[data-testid="assistant-draft-images"] li', scope);
const ready = (scope?: ParentNode) => all('[data-testid="assistant-draft-images"] [data-ready="true"]', scope);
const sent = (scope?: ParentNode) => all('[data-testid="assistant-sent-images"] button', scope);
const errors = () => all('[data-testid="assistant-image-error"]').map((line) => line.textContent);
const waiting = () => panel()!.querySelector('[data-testid="assistant-image-preparing"]');
const named = (label: string, scope: ParentNode = panel()!) =>
  scope.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
const editor = () => panel()!.querySelector<HTMLElement>('[data-testid="assistant-edit"]')!;

async function until(check: () => void): Promise<void> {
  await vi.waitFor(() => {
    flush();
    check();
  }, { timeout: 4000 });
}

/** O jsdom não tem `DataTransfer`. */
function transfer(files: File[], text = "") {
  return { files, getData: (type: string) => (type === "text/plain" ? text : ""), types: files.length ? ["Files"] : ["text/plain"] };
}
function send(target: Element, name: string, field: string, data: unknown): Event {
  const event = new Event(name, { bubbles: true, cancelable: true });
  Object.assign(event, { [field]: data });
  target.dispatchEvent(event);
  flush();
  return event;
}
const paste = (files: File[], text = "", target: Element = composer()) =>
  send(target, "paste", "clipboardData", transfer(files, text));
const drop = (files: File[], target: Element = composer()) => send(target, "drop", "dataTransfer", transfer(files));
function pick(files: File[], scope: ParentNode = panel()!): void {
  const input = scope.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  input.dispatchEvent(new Event("change", { bubbles: true }));
  flush();
}

type Asked = { images?: { data: string; media_type: string }[]; role: string; text: string };
const asked = () => net.turns.at(-1)!.body.messages as Asked[];
/** Nome de cada imagem do pedido, por pergunta: as de teste diferem no tamanho. */
const askedSizes = () =>
  asked().filter(({ role }) => role === "user").map(({ images }) => images?.map((image) => decoded(image).split(" ")[1]));

async function submit(field: Element = composer()): Promise<void> {
  const before = net.turns.length;
  key(field, "Enter");
  await settle();
  expect(net.turns).toHaveLength(before + 1);
}
async function answer(text = "ok"): Promise<void> {
  net.turns.at(-1)!.push("answer", { citations: [], text });
  net.turns.at(-1)!.push("done");
  await settle();
}
async function askWith(files: File[], text: string): Promise<void> {
  paste(files);
  await until(() => expect(ready()).toHaveLength(files.length));
  draft(text);
  await submit();
  await answer();
}

beforeEach(async () => {
  setUpApp();
  fakePixels();
  net.status = { available: true, images: LIMITS, reason: "ok" };
  await start(A);
  await open();
});
afterEach(async () => {
  switchLocale("en");
  await tearDownApp();
});

describe("anexar", () => {
  it("cola, arrasta e escolhe no campo principal, e o pedido leva o tipo e os bytes", async () => {
    expect(paste([picture("10x10")]).defaultPrevented).toBe(true);
    expect(drop([picture("20x20")]).defaultPrevented).toBe(true);
    pick([picture("30x30", "image/jpeg")]);
    await until(() => expect(ready()).toHaveLength(3));
    draft("What is it?");
    await submit();
    expect(asked()).toEqual([{ images: expect.any(Array), role: "user", text: "What is it?" }]);
    expect(asked()[0]!.images!.map((image) => [image.media_type, decoded(image)])).toEqual([
      ["image/png", "image/png 10x10"],
      ["image/png", "image/png 20x20"],
      ["image/webp", "image/webp 30x30"],
    ]);
    expect(Object.keys(asked()[0]!.images![0]!).sort()).toEqual(["data", "media_type"]);
    expect(drafts()).toHaveLength(0);
    expect(sent()).toHaveLength(3);
  });

  it("anuncia quantas há, ao anexar e ao remover", async () => {
    const said = () => panel()!.querySelector('[data-testid="assistant-announcement"]')!.textContent;
    paste([picture("10x10")]);
    await until(() => expect(said()).toBe("Images attached: 1 of 4"));
    paste([picture("20x20")]);
    await until(() => expect(said()).toBe("Images attached: 2 of 4"));
    named("Remove image 1")!.click();
    await until(() => expect(said()).toBe("Images attached: 1 of 4"));
    expect(pixels.open.size, "a removida é fechada na hora").toBe(1);
  });

  it("arquivo solto fora do campo, ou durante a resposta, não abre no navegador nem entra", async () => {
    const title = panel()!.querySelector("#assistant-panel-title")!;
    const over = (target: Element, files = [picture()]) =>
      send(target, "dragover", "dataTransfer", { ...transfer(files), dropEffect: "move" }) as DragEvent;
    expect(over(composer()).dataTransfer!.dropEffect).toBe("copy");
    expect(over(title)).toMatchObject({ dataTransfer: { dropEffect: "none" }, defaultPrevented: true });
    expect(drop([picture()], title).defaultPrevented).toBe(true);
    expect(over(title, []).defaultPrevented, "texto arrastado é do navegador").toBe(false);
    draft("Hi");
    await submit();
    expect(over(composer())).toMatchObject({ dataTransfer: { dropEffect: "none" }, defaultPrevented: true });
    expect(drop([picture()]).defaultPrevented).toBe(true);
    await answer();
    expect(drafts()).toHaveLength(0);
  });

  it("colar texto, ou texto com imagem, deixa o texto com o navegador", async () => {
    expect(paste([], "only text").defaultPrevented).toBe(false);
    expect(paste([picture()], "A1\tB1").defaultPrevented).toBe(false);
    await settle();
    expect(drafts()).toHaveLength(0);
  });

  it("só com imagem, manda o texto padrão no idioma da pessoa", async () => {
    switchLocale("pt-BR");
    paste([picture()]);
    await until(() => expect(ready()).toHaveLength(1));
    await submit();
    expect(asked()[0]!.text).toBe("Descreva a imagem.");
  });

  it("sem `images` no status não há botão, e colar ou soltar não faz nada", async () => {
    await tearDownApp();
    setUpApp();
    fakePixels();
    await start(A);
    await open();
    expect(panel()!.querySelector('input[type="file"]')).toBeNull();
    expect(named("Add image")).toBeNull();
    expect(paste([picture()]).defaultPrevented).toBe(false);
    expect(drop([picture()]).defaultPrevented).toBe(false);
    await settle();
    expect(pixels.decoding).toBe(0);
    draft("Hi");
    await submit();
    expect(asked()).toEqual([{ role: "user", text: "Hi" }]);
  });

  it("o servidor que deixa de aceitar imagens não recebe nem as que já estão na conversa", async () => {
    await askWith([picture()], "first");
    const { queryClient } = await import("~/lib/query-client");
    queryClient.setQueryData(["assistant", "status"], { available: true, reason: "ok" });
    await settle();
    draft("second");
    await submit();
    expect(asked().every((message) => !("images" in message))).toBe(true);
    expect(sent()).toHaveLength(1);
  });

  it.each(["images_unavailable", "body_too_large"])(
    "%s numa pergunta só com texto: o aviso orienta, e perguntar de novo já vai sem as imagens",
    async (code) => {
      await askWith([picture()], "first");
      net.status = { available: true, reason: "ok" };
      net.route = (url) => (url.endsWith("/assistant/turn") ? json({ code, error: "engine text" }, 400) : undefined);
      draft("second");
      key(composer(), "Enter");
      await until(() => expect(panel()!.textContent).toMatch(/Ask again to send only the text/));
      await until(() => expect(panel()!.querySelector('input[type="file"]')).toBeNull());
      net.route = undefined;
      draft("third");
      await submit();
      expect(asked().every((message) => !("images" in message))).toBe(true);
    },
  );

  it("o servidor que passa a aceitar menos recebe só as mais novas na pergunta seguinte", async () => {
    await askWith([picture("10x10"), picture("20x20")], "first");
    net.status = { available: true, images: { ...LIMITS, max_count: 1 }, reason: "ok" };
    net.route = (url) =>
      url.endsWith("/assistant/turn") ? json({ code: "images_too_many", error: "engine text" }, 400) : undefined;
    const seen = net.calls.length;
    draft("second");
    key(composer(), "Enter");
    await until(() => expect(panel()!.textContent).toMatch(/now accepts fewer images/));
    await until(() => expect(net.calls.slice(seen).some(({ url }) => url.endsWith("/assistant/status"))).toBe(true));
    await settle();
    net.route = undefined;
    draft("third");
    await submit();
    expect(askedSizes().flatMap((sizes) => sizes ?? [])).toEqual(["20x20"]);
  });

  it("sem imagens no pedido, o corpo grande mantém o texto do engine", async () => {
    net.route = (url) =>
      url.endsWith("/assistant/turn") ? json({ code: "body_too_large", error: "engine text" }, 400) : undefined;
    draft("long");
    key(composer(), "Enter");
    await until(() => expect(panel()!.textContent).toContain("engine text"));
  });
});

describe("avisos", () => {
  it("tipo, corrompida, quinta e grande demais avisam, sem perder texto nem as outras", async () => {
    draft("keep me");
    paste([picture("10x10")]);
    await until(() => expect(ready()).toHaveLength(1));
    pick([picture("GIF", "image/gif", "secret-name.gif")]);
    expect(errors()).toEqual(["This file type is not accepted. Use a PNG, JPEG or WebP image."]);
    pick([picture("<svg/>", "image/svg+xml")]);
    expect(errors()).toHaveLength(1);
    pick([picture("broken")]);
    await until(() => expect(errors()[0]).toMatch(/could not be opened/));
    pixels.size = () => LIMITS.max_bytes + 1;
    pick([picture("20x20")]);
    await until(() => expect(errors()[0]).toMatch(/too large/));
    pixels.size = () => 100;
    pick([1, 2, 3, 4].map((side) => picture(`${side}x${side}`)));
    expect(errors()).toEqual(["A question can have up to 4 images. The others were not added."]);
    await until(() => expect(ready()).toHaveLength(4));
    expect(composer().value).toBe("keep me");
    expect(panel()!.textContent).not.toContain("secret-name");
    await submit();
    expect(askedSizes()).toEqual([["10x10", "1x1", "2x2", "3x3"]]);
    expect(errors()).toEqual([]);
  });

  it("o aviso some ao enviar só texto", async () => {
    pick([picture("GIF", "image/gif")]);
    expect(errors()).toHaveLength(1);
    draft("Hi");
    await submit();
    expect(errors()).toEqual([]);
  });

  it("enviar espera o preparo, com o motivo na tela", async () => {
    let release = () => {};
    pixels.gate = new Promise((resolve) => (release = resolve));
    draft("Hi");
    paste([picture()]);
    await settle();
    expect(waiting()!.textContent).toMatch(/Preparing the image/);
    expect(named("Send")!.getAttribute("aria-disabled")).toBe("true");
    key(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(0);
    release();
    await until(() => expect(waiting()).toBeNull());
    await submit();
    expect(askedSizes()).toEqual([["800x600"]]);
  });
});

describe("depois de enviar", () => {
  it("reenvia da mais nova para a mais antiga até quatro, e as miniaturas ficam", async () => {
    await askWith([picture("11x1"), picture("12x1")], "one");
    await askWith([picture("21x1")], "two");
    await askWith([picture("31x1"), picture("32x1")], "three");
    expect(askedSizes()).toEqual([["12x1"], ["21x1"], ["31x1", "32x1"]]);
    expect(sent()).toHaveLength(5);
    draft("no image here");
    await submit();
    expect(askedSizes()).toEqual([["12x1"], ["21x1"], ["31x1", "32x1"], undefined]);
  });

  it("refazer reenvia; editar traz, tira e soma; cada versão mostra as suas", async () => {
    await askWith([picture("11x1"), picture("12x1")], "one");
    named("Redo answer")!.click();
    await settle();
    expect(net.turns).toHaveLength(2);
    expect(askedSizes()).toEqual([["11x1", "12x1"]]);
    await answer();

    named("Edit question")!.click();
    await settle();
    expect(ready(editor())).toHaveLength(2);
    named("Remove image 1", editor())!.click();
    await settle();
    const field = editor().querySelector("textarea")!;
    expect(paste([picture("13x1")], "", field).defaultPrevented).toBe(true);
    drop([picture("14x1")], field);
    pick([picture("15x1")], editor());
    await until(() => expect(ready(editor())).toHaveLength(4));
    expect(drafts()).toHaveLength(4);
    await submit(field);
    expect(askedSizes()).toEqual([["12x1", "13x1", "14x1", "15x1"]]);
    await answer();
    expect(sent()).toHaveLength(4);
    named("Previous version")!.click();
    await settle();
    expect(sent()).toHaveLength(2);
    // A que foi tirada na edição ainda é da primeira versão.
    for (const image of all<HTMLImageElement>('[data-testid="assistant-sent-images"] img')) {
      expect(pixels.open.has(image.src)).toBe(true);
    }
    expect(pixels.open.size).toBe(5);
  });

  it("editar deixando só a imagem manda o texto padrão", async () => {
    await askWith([picture("11x1")], "one");
    named("Edit question")!.click();
    await settle();
    const field = editor().querySelector("textarea")!;
    field.value = "";
    field.dispatchEvent(new Event("input", { bubbles: true }));
    flush();
    await submit(field);
    expect(asked()[0]).toMatchObject({ images: [expect.anything()], text: "Describe the image." });
  });

  it("cancelar a edição fecha só a imagem nova", async () => {
    await askWith([picture("11x1")], "one");
    named("Edit question")!.click();
    await settle();
    paste([picture("12x1")], "", editor().querySelector("textarea")!);
    await until(() => expect(ready(editor())).toHaveLength(2));
    expect(pixels.open.size).toBe(2);
    button("Cancel")!.click();
    await settle();
    expect(pixels.open.size).toBe(1);
    expect(sent()).toHaveLength(1);
  });
});

describe("apagar", () => {
  const steps: [string, () => Promise<void> | void][] = [
    ["trocar de pessoa", () => applyServerIdentity(bob)],
    ["sair", () => signOut()],
    ["limpar a conversa", () => named("Clear conversation")!.click()],
  ];
  it.each(steps)("%s apaga as enviadas e as anexadas e fecha os blob:", async (_name, step) => {
    await askWith([picture("11x1")], "one");
    paste([picture("12x1")]);
    await until(() => expect(ready()).toHaveLength(1));
    expect(pixels.open.size).toBe(2);
    await step();
    await settle();
    expect(pixels.open.size).toBe(0);
    if (panel()) expect([drafts().length, sent().length]).toEqual([0, 0]);
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/blob:|image\//);
  });

  it("trocar de pessoa antes do primeiro envio também apaga, até no meio do preparo", async () => {
    let release = () => {};
    paste([picture("11x1")]);
    await until(() => expect(ready()).toHaveLength(1));
    pixels.gate = new Promise((resolve) => (release = resolve));
    paste([picture("12x1")]);
    await settle();
    expect(drafts()).toHaveLength(2);
    net.me = bob;
    applyServerIdentity(bob);
    await settle();
    release();
    await settle();
    // A troca fecha o painel: ele volta vazio.
    if (!panel()) await open();
    expect(composer()).not.toBeNull();
    expect(drafts()).toHaveLength(0);
    expect(pixels.open.size).toBe(0);
  });

  it("remover no meio do preparo não devolve a imagem; navegar não a perde", async () => {
    let release = () => {};
    pixels.gate = new Promise((resolve) => (release = resolve));
    paste([picture("11x1"), picture("12x1")]);
    await settle();
    named("Remove image 1")!.click();
    await go(B);
    release();
    await until(() => expect(ready()).toHaveLength(1));
    expect(pixels.open.size).toBe(1);
    draft("Hi");
    await submit();
    expect(askedSizes()).toEqual([["12x1"]]);
  });

  it("desmontar o painel, como ao trocar de pessoa, fecha as prontas e não devolve a em preparo", async () => {
    let release = () => {};
    paste([picture("11x1")]);
    await until(() => expect(ready()).toHaveLength(1));
    pixels.gate = new Promise((resolve) => (release = resolve));
    paste([picture("12x1")]);
    await settle();
    resetAssistantPanel();
    await settle();
    expect(panel()).toBeNull();
    release();
    await settle();
    expect(pixels.open.size).toBe(0);
  });

  it("a conferência de sessão que falha fecha a imagem que não saiu", async () => {
    paste([picture("11x1")]);
    await until(() => expect(ready()).toHaveLength(1));
    draft("Hi");
    net.route = (url) => (url.endsWith("/auth/me") ? Promise.reject(new TypeError("offline")) : undefined);
    key(composer(), "Enter");
    await settle();
    expect(net.turns).toHaveLength(0);
    expect(pixels.open.size).toBe(0);
  });
});

describe("limites", () => {
  const status = (images: unknown) => ({ available: true, images, reason: "ok" }) as AssistantStatus;

  it("reduz pelo lado maior e nunca amplia; PNG que não cabe vira WebP", async () => {
    pixels.size = (type) => (type === "image/png" ? LIMITS.max_bytes + 1 : LIMITS.max_bytes);
    paste([picture("4000x1000"), picture("100x50", "image/jpeg")]);
    await until(() => expect(ready()).toHaveLength(2));
    draft("Hi");
    await submit();
    expect(asked()[0]!.images!.map(decoded)).toEqual(["image/webp 1568x392", "image/webp 100x50"]);
  });

  it("status sem limites que façam sentido vale como ausente", () => {
    expect(imageLimits(status(LIMITS))).toMatchObject({ max_count: 4 });
    for (const broken of [undefined, { ...LIMITS, max_count: 0 }, { ...LIMITS, types: ["image/gif"] }]) {
      expect(imageLimits(status(broken))).toBeNull();
    }
    expect(imageLimits({ ...status(LIMITS), available: false })).toBeNull();
    expect(acceptedFiles(LIMITS)).toContain("image/heic");
  });

  it("arquivo copiado no gerenciador traz o próprio nome como texto, e ainda é o arquivo", () => {
    const file = picture("1x1", "image/png", "shot.png");
    expect(pastedFiles(transfer([file], "shot.png") as unknown as DataTransfer)).toEqual([file]);
    expect(pastedFiles(transfer([file], "shot.png is here") as unknown as DataTransfer)).toEqual([]);
  });
});
