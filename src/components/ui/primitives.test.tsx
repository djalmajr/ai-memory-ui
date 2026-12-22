import { render } from "@solidjs/web";
import { button as buttonPrimitive } from "@ui-sdk/core/button";
import { checkbox as checkboxPrimitive } from "@ui-sdk/core/checkbox";
import { mount as mountPrimitive } from "@ui-sdk/core/testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Badge } from "./badge";
import { Button } from "./button";
import { Checkbox } from "./checkbox";
import { Input } from "./input";
import { Skeleton } from "./skeleton";
import { Textarea } from "./textarea";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const cleanups: Array<() => void> = [];

function mount(ui: () => unknown) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(ui as never, host);
  cleanups.push(dispose);
  return host;
}

afterEach(() => {
  for (const dispose of cleanups.splice(0)) dispose();
  document.body.innerHTML = "";
});

describe("Solid UI primitives", () => {
  it("keeps a disabled Button natively disabled and blocks presses", async () => {
    const onClick = vi.fn();
    const host = mount(() => <Button disabled onClick={onClick}>Save</Button>);
    await tick();
    const button = host.querySelector<HTMLButtonElement>("button")!;
    expect(button.disabled).toBe(true);
    button.click();
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await tick();
    expect(onClick).not.toHaveBeenCalled();
  });

  it("blocks Enter and Space on a disabled Button", async () => {
    let presses = 0;
    const view = mountPrimitive(
      buttonPrimitive,
      {
        disabled: true,
        action: () => {
          presses += 1;
        },
      },
      `<root>Save</root>`,
    );
    cleanups.push(view.unmount);
    view.root.focus();
    await view.keys("Enter", "Space");
    expect((view.root as HTMLButtonElement).disabled).toBe(true);
    expect(presses).toBe(0);
  });

  it("submits only the Button explicitly marked as submit", async () => {
    const onSubmit = vi.fn();
    const host = mount(() => (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <Button type="submit">Send</Button>
        <Button>Other</Button>
      </form>
    ));
    await tick();
    const buttons = host.querySelectorAll<HTMLButtonElement>("button");
    buttons[1]!.click();
    await tick();
    expect(onSubmit).not.toHaveBeenCalled();
    buttons[0]!.click();
    await tick();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("toggles a labelled Checkbox through onCheckedChange", async () => {
    const [checked, setChecked] = createSignal(false);
    const host = mount(() => (
      <label>
        <Checkbox checked={checked()} onCheckedChange={(next) => setChecked(next === true)} />
        Accept terms
      </label>
    ));
    await tick();
    const checkbox = host.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    checkbox.click();
    await tick();
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    checkbox.click();
    await tick();
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
  });

  it("toggles Checkbox with Space", async () => {
    const view = mountPrimitive(checkboxPrimitive, { defaultChecked: false }, `<root>Accept</root>`);
    cleanups.push(view.unmount);
    view.root.focus();
    await view.keys("Space");
    expect(view.state.checked).toBe(true);
  });

  it("blocks a disabled Checkbox", async () => {
    const view = mountPrimitive(checkboxPrimitive, { defaultChecked: false, disabled: true }, `<root>Accept</root>`);
    cleanups.push(view.unmount);
    view.root.focus();
    await view.keys("Space");
    expect((view.root as HTMLButtonElement).disabled).toBe(true);
    expect(view.state.checked).toBe(false);
  });

  it("toggles Checkbox when its label is clicked", async () => {
    const [checked, setChecked] = createSignal(false);
    const host = mount(() => (
      <label>
        <Checkbox checked={checked()} onCheckedChange={(next) => setChecked(next === true)} />
        Accept terms
      </label>
    ));
    await tick();
    host.querySelector("label")!.click();
    await tick();
    expect(host.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
  });

  it("keeps the custom Badge variants and Skeleton busy state", () => {
    const host = mount(() => (
      <>
        <Badge variant="success">Success</Badge>
        <Badge variant="warning">Warning</Badge>
        <Badge variant="error">Error</Badge>
        <Skeleton />
      </>
    ));
    const badges = host.querySelectorAll<HTMLElement>('[data-slot="badge"]');
    expect(badges[0]!.classList.contains("bg-success")).toBe(true);
    expect(badges[1]!.classList.contains("bg-warning")).toBe(true);
    expect(badges[2]!.classList.contains("bg-error")).toBe(true);
    expect(host.querySelector('[data-slot="skeleton"]')?.getAttribute("aria-busy")).toBe("true");
  });

  it("keeps Input and Textarea native values and input events", async () => {
    const [value, setValue] = createSignal("before");
    const host = mount(() => (
      <>
        <Input value={value()} onInput={(event) => setValue(event.currentTarget.value)} />
        <Textarea value={value()} onInput={(event) => setValue(event.currentTarget.value)} />
      </>
    ));
    await tick();
    const input = host.querySelector<HTMLInputElement>("input")!;
    const textarea = host.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(input.type).toBe("text");
    input.value = "after";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await tick();
    expect(value()).toBe("after");
    expect(textarea.value).toBe("after");
  });
});
