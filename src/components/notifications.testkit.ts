import { vi } from "vitest";

import { button, host, settle } from "~/components/assistant-app.testkit";

// O sino e o painel dele, no app de teste. O painel é desenhado no fim do documento,
// fora do `host`.

export const bell = () => host.querySelector<HTMLButtonElement>('[data-testid="notifications-bell"]');
export const badge = () => host.querySelector('[data-testid="notifications-count"]')?.textContent ?? null;
export const inbox = () => document.querySelector<HTMLElement>('[data-testid="notifications"]');
/** Os avisos da aba aberta, na ordem da tela. */
export const rows = () => [...(inbox()?.querySelectorAll<HTMLElement>("[data-notice-id]") ?? [])].filter((one) => !one.closest("[hidden]"));
export const ids = () => rows().map((one) => one.dataset.noticeId);
/** Os mesmos, com os lidos entre parênteses. */
export const marks = () => rows().map(({ dataset }) => (dataset.read === "true" ? `(${dataset.noticeId})` : dataset.noticeId));
export const row = (id: string) => rows().find((one) => one.dataset.noticeId === id)!;
export const said = () => inbox()?.querySelector('[role="status"].sr-only')?.textContent ?? "";
export const tabs = () => [...(inbox()?.querySelectorAll<HTMLElement>('[role="tab"]') ?? [])];
export const tab = (name: string) => tabs().find((one) => one.textContent!.startsWith(name))!;
export const unreadIn = (name: string) => tab(name).querySelector('[data-testid^="notifications-unread-"]')?.textContent ?? null;
export const markAll = () => inbox()!.querySelector<HTMLButtonElement>('[data-testid="notifications-mark-all"]')!;

export async function openBell(): Promise<void> {
  bell()!.focus();
  bell()!.click();
  await settle();
  if (!inbox()) throw new Error("the panel did not open");
}

export async function closeBell(): Promise<void> {
  bell()!.click();
  await settle();
  await vi.waitFor(() => {
    if (inbox()) throw new Error("the panel did not close");
  });
}

export async function openTab(name: string): Promise<void> {
  tab(name).click();
  await settle();
}

/** Pelo botão, como a pessoa. */
export async function markRead(id: string): Promise<void> {
  button("Mark as read", row(id))!.click();
  await settle();
}

export async function markUnread(id: string): Promise<void> {
  button("Mark as unread", row(id))!.click();
  await settle();
}
