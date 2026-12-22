import { render } from "@solidjs/web";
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

  // Space and Enter reach both controls through the browser's own <button>;
  // jsdom does not turn those keys into clicks, so the element is the contract.
  it("renders Button and Checkbox as native buttons", async () => {
    const host = mount(() => (
      <>
        <Button>Save</Button>
        <Checkbox checked={false} />
      </>
    ));
    await tick();
    const [button, checkbox] = host.querySelectorAll<HTMLButtonElement>("button");
    expect(button!.type).toBe("button");
    expect(checkbox!.type).toBe("button");
    expect(checkbox!.getAttribute("role")).toBe("checkbox");
    expect(checkbox!.tabIndex).toBe(0);
  });

  it("ignores clicks on a disabled Checkbox and on its label", async () => {
    const onCheckedChange = vi.fn();
    const host = mount(() => (
      <label>
        <Checkbox checked={false} disabled onCheckedChange={onCheckedChange} />
        Accept terms
      </label>
    ));
    await tick();
    const checkbox = host.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    checkbox.click();
    host.querySelector("label")!.click();
    await tick();
    expect(checkbox.disabled).toBe(true);
    expect(onCheckedChange).not.toHaveBeenCalled();
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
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

  // In a browser onInput on a controlled Input loses the typed text; jsdom only
  // shows the caret jump below. The type stops new callers from using it.
  it("refuses onInput on Input at build time", () => {
    // @ts-expect-error use onValueChange
    expect(() => <Input value="" onInput={() => undefined} />).toBeTypeOf("function");
  });

  it("keeps the caret in place when typing in the middle of a controlled field", async () => {
    const [value, setValue] = createSignal("ab");
    const host = mount(() => (
      <>
        <Input value={value()} onValueChange={(next) => setValue(next)} />
        <Textarea value={value()} onInput={(event) => setValue(event.currentTarget.value)} />
      </>
    ));
    await tick();
    for (const [selector, text] of [["input", "aXb"], ["textarea", "aYXb"]] as const) {
      const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
      field.focus();
      field.value = text;
      field.setSelectionRange(2, 2);
      field.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
      await tick();
      expect(value()).toBe(text);
      expect(field.value).toBe(text);
      expect(field.selectionStart).toBe(2);
    }
  });

  it("keeps Input and Textarea values controlled", async () => {
    const [value, setValue] = createSignal("before");
    const host = mount(() => (
      <>
        <Input value={value()} onValueChange={(next) => setValue(next)} />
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
