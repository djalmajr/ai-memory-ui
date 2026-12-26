import { vi } from "vitest";

import { button, host, settle } from "~/components/assistant-app.testkit";

// O sino e o painel dele, no app de teste. O painel e o menu são desenhados no fim do
// documento, fora do `host`.

export const bell = () => host.querySelector<HTMLButtonElement>('[data-testid="notifications-bell"]');
export const badge = () => host.querySelector('[data-testid="notifications-count"]')?.textContent ?? null;
export const inbox = () => document.querySelector<HTMLElement>('[data-testid="notifications"]');
/** Todos os do painel; os adiados ficam na segunda lista. */
const rowsOf = (list: Element | null | undefined) => [...(list?.querySelectorAll<HTMLElement>("[data-notice-id]") ?? [])];
const idsOf = (rows: HTMLElement[]) => rows.map((row) => row.dataset.noticeId);
const snoozedList = () => {
  const id = snoozedButton()?.getAttribute("aria-controls");
  return id ? document.getElementById(id) : null;
};
export const rows = () => rowsOf(inbox()).filter((row) => !snoozedList()?.contains(row));
export const ids = () => idsOf(rows());
export const row = (id: string) => rowsOf(inbox()).find((one) => one.dataset.noticeId === id)!;
export const snoozedButton = () => inbox()?.querySelector<HTMLButtonElement>('[data-testid="notifications-snoozed"]') ?? null;
export const snoozedIds = () => idsOf(rowsOf(snoozedList()));
export const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
export const said = () => inbox()?.querySelector('[role="status"].sr-only')?.textContent ?? "";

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

export async function openMenu(id: string): Promise<void> {
  button("Remind me later", row(id))!.click();
  await settle();
}

/** Pelo menu, como a pessoa. */
export async function snooze(id: string, choice: string): Promise<void> {
  await openMenu(id);
  const item = menuItems().find((one) => one.textContent === choice);
  if (!item) throw new Error(`no choice ${choice}: ${menuItems().map((one) => one.textContent).join()}`);
  item.click();
  await settle();
}

export const calendar = () => document.querySelector<HTMLElement>('[data-testid="notice-calendar"]');
export const day = (date: string) => calendar()!.querySelector<HTMLElement>(`[data-value="${date}"]`)!;
export const month = () => calendar()!.querySelector("h2:not([data-slot='popover-title'])")!.textContent;

/** "Escolher data…", pelo menu. */
export async function openCalendar(id: string): Promise<void> {
  await snooze(id, "Pick a date…");
  if (!calendar()) throw new Error("the calendar did not open");
}
