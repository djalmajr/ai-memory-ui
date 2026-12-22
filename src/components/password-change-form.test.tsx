import { render, type JSX } from "@solidjs/web";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/lib/auth", () => ({
  changePassword: vi.fn(),
}));

import { changePassword } from "~/lib/auth";
import { ApiError } from "~/lib/api";

import { EngineError } from "~/components/engine-error";
import { PasswordChangeForm } from "~/components/password-change-form";

const disposers: Array<() => void> = [];
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function settle(times = 8) {
  for (let index = 0; index < times; index += 1) await tick();
}

function mount(element: () => JSX.Element) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(element, host);
  disposers.push(dispose);
  return host;
}

function fill(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function submitForm() {
  const form = document.querySelector("form")!;
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  vi.mocked(changePassword).mockReset();
  vi.mocked(changePassword).mockResolvedValue(undefined as never);
});

afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose();
  document.body.innerHTML = "";
  vi.clearAllMocks();
});

describe("password form and collapsed error details", () => {
  it("keeps password visibility tied to the toggle", async () => {
    const host = mount(() => <PasswordChangeForm onSuccess={() => {}} />);
    await settle();
    const input = host.querySelector<HTMLInputElement>("#password-change-current")!;
    const toggle = input.parentElement!.querySelector("button")!;
    fill(input, "current-password");
    input.setSelectionRange(2, 6);
    await settle();
    expect(input.type).toBe("password");
    toggle.click();
    await settle();
    expect(input.type).toBe("text");
    expect(input.value).toBe("current-password");
    expect(input.selectionStart).toBe(2);
    expect(input.selectionEnd).toBe(6);
    toggle.click();
    await settle();
    expect(input.type).toBe("password");
    expect(input.value).toBe("current-password");
  });

  it("rejects a short password without calling the auth API", async () => {
    const host = mount(() => <PasswordChangeForm onSuccess={() => {}} />);
    await settle();
    fill(host.querySelector<HTMLInputElement>("#password-change-current")!, "current-password");
    fill(host.querySelector<HTMLInputElement>("#password-change-new")!, "short");
    fill(host.querySelector<HTMLInputElement>("#password-change-confirm")!, "short");
    await settle();
    submitForm();
    await settle();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation without calling the auth API", async () => {
    const host = mount(() => <PasswordChangeForm onSuccess={() => {}} />);
    await settle();
    fill(host.querySelector<HTMLInputElement>("#password-change-current")!, "current-password");
    fill(host.querySelector<HTMLInputElement>("#password-change-new")!, "new-password-123");
    fill(host.querySelector<HTMLInputElement>("#password-change-confirm")!, "different-password-123");
    await settle();
    submitForm();
    await settle();
    expect(changePassword).not.toHaveBeenCalled();
  });

  it("does not duplicate an in-flight password submission", async () => {
    let resolveRequest!: () => void;
    const pending = new Promise<never>((resolve) => {
      resolveRequest = () => resolve(undefined as never);
    });
    vi.mocked(changePassword).mockReturnValue(pending);
    const host = mount(() => <PasswordChangeForm onSuccess={() => {}} />);
    await settle();
    fill(host.querySelector<HTMLInputElement>("#password-change-current")!, "current-password");
    fill(host.querySelector<HTMLInputElement>("#password-change-new")!, "new-password-123");
    fill(host.querySelector<HTMLInputElement>("#password-change-confirm")!, "new-password-123");
    await settle();
    submitForm();
    submitForm();
    await settle();
    expect(changePassword).toHaveBeenCalledTimes(1);
    resolveRequest();
    await settle();
  });

  it("keeps raw engine error details hidden until found", async () => {
    const host = mount(() => <EngineError error={new ApiError(500, "raw-mutant-marker")} />);
    await settle();
    const pre = host.querySelector("pre")!;
    expect(pre.textContent).toContain("raw-mutant-marker");
    expect(pre.parentElement?.getAttribute("hidden")).toBe("until-found");
    const trigger = Array.from(host.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("Original server message"),
    )!;
    trigger.click();
    await settle();
    expect(pre.parentElement?.hasAttribute("hidden")).toBe(false);
  });
});
