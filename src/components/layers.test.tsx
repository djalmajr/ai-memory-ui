import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/ui/popover";
import { Select } from "./select";
import { Tooltip } from "./tooltip";

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const settle = async () => {
  flush();
  await tick();
  await tick();
  flush();
};

const OPTIONS = [
  { label: "Asc", value: "asc" },
  { label: "Desc", value: "desc" },
];

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function mountNested(onChange: (value: string) => void) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const [outerOpen, setOuterOpen] = createSignal(false);
  const dispose = render(
    () => (
      <Popover open={outerOpen()} onOpenChange={setOuterOpen}>
        <PopoverTrigger>Outer</PopoverTrigger>
        <PopoverContent>
          <Select options={OPTIONS} value="asc" onChange={onChange} />
        </PopoverContent>
      </Popover>
    ),
    host,
  );
  return { dispose, host };
}

async function openNested(host: HTMLElement) {
  host
    .querySelector<HTMLButtonElement>('[data-slot="popover-trigger"]')!
    .click();
  await settle();
  document
    .querySelector<HTMLButtonElement>('[data-slot="select-trigger"]')!
    .click();
  await settle();
}

describe("nested select and popover layers", () => {
  it("keeps the outer popover open when an option is chosen", async () => {
    const onChange = vi.fn();
    const { dispose, host } = mountNested(onChange);
    await settle();
    await openNested(host);
    const option = Array.from(
      document.querySelectorAll<HTMLElement>('[role="option"]'),
    ).find((item) => item.textContent?.includes("Desc"))!;
    option.click();
    await settle();
    expect(onChange).toHaveBeenCalledWith("desc");
    expect(
      host
        .querySelector('[data-slot="popover-trigger"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      document
        .querySelector('[data-slot="select-content"]')
        ?.hasAttribute("hidden"),
    ).toBe(true);
    dispose();
  });

  it("closes only the select on the first Escape and the outer popover on the second", async () => {
    const { dispose, host } = mountNested(vi.fn());
    await settle();
    await openNested(host);
    const selectContent = document.querySelector<HTMLElement>(
      '[data-slot="select-content"]',
    )!;
    selectContent.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle();
    expect(
      host
        .querySelector('[data-slot="popover-trigger"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("true");
    expect(
      document
        .querySelector('[data-slot="select-content"]')
        ?.hasAttribute("hidden"),
    ).toBe(true);
    const outerContent = document.querySelector<HTMLElement>(
      '[data-slot="popover-content"]',
    )!;
    outerContent.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await settle();
    expect(
      host
        .querySelector('[data-slot="popover-trigger"]')
        ?.getAttribute("aria-expanded"),
    ).toBe("false");
    dispose();
  });
});

describe("popover inside a panel with its own Escape", () => {
  it("closes only the popover on the first Escape", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const onEscape = vi.fn();
    const dispose = render(
      () => (
        <div onKeyDown={(event) => event.key === "Escape" && onEscape()}>
          <Popover>
            <PopoverTrigger>Outer</PopoverTrigger>
            <PopoverContent>
              <button type="button">Inside</button>
            </PopoverContent>
          </Popover>
        </div>
      ),
      host,
    );
    await settle();
    const trigger = host.querySelector<HTMLButtonElement>('[data-slot="popover-trigger"]')!;
    trigger.click();
    await settle();
    document
      .querySelector('[data-slot="popover-content"] button')!
      .dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    await settle();
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(onEscape).not.toHaveBeenCalled();
    dispose();
  });
});

describe("tooltip content contract", () => {
  it("keeps the children and their focus when the content comes and goes", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [text, setText] = createSignal<string | undefined>(undefined);
    const dispose = render(
      () => (
        <Tooltip content={text()}>
          <button type="button">Action</button>
        </Tooltip>
      ),
      host,
    );
    await settle();
    const button = host.querySelector("button")!;
    button.focus();
    for (const next of ["Help", undefined]) {
      setText(next);
      await settle();
      expect(host.querySelector("button")).toBe(button);
      expect(document.activeElement).toBe(button);
    }
    const wrapper = button.parentElement!;
    expect(wrapper.hasAttribute("tabindex")).toBe(false);
    expect(wrapper.hasAttribute("type")).toBe(false);
    expect(wrapper.hasAttribute("aria-label")).toBe(false);
    dispose();
  });

  it("does not open without content, nor when the text arrives after the hover", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const [text, setText] = createSignal<string | undefined>(undefined);
    const dispose = render(
      () => (
        <Tooltip content={text()}>
          <button type="button">Action</button>
        </Tooltip>
      ),
      host,
    );
    await settle();
    host
      .querySelector("button")!
      .dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(document.querySelector('[role="tooltip"]:not([hidden])')).toBeNull();
    setText("Help");
    await settle();
    expect(document.querySelector('[role="tooltip"]:not([hidden])')).toBeNull();
    dispose();
  });

  it.each([
    ["bottom-start", "bottom", "start"],
    ["top-end", "top", "end"],
    ["right", "right", "center"],
  ] as const)("side %s opens at %s, aligned to %s", async (placement, side, align) => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <Tooltip content="Help" side={placement}>
          <button type="button">Action</button>
        </Tooltip>
      ),
      host,
    );
    await settle();
    host
      .querySelector("button")!
      .dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    const tip = document.querySelector('[role="tooltip"]:not([hidden])')!;
    expect(tip.getAttribute("data-side")).toBe(side);
    expect(tip.getAttribute("data-align")).toBe(align);
    dispose();
  });

  it("opens with content after the delay", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <Tooltip content="Help">
          <button type="button">Action</button>
        </Tooltip>
      ),
      host,
    );
    await settle();
    host
      .querySelector("button")!
      .dispatchEvent(new PointerEvent("pointerenter", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 350));
    expect(
      document.querySelector('[role="tooltip"]:not([hidden])')?.textContent,
    ).toContain("Help");
    dispose();
  });
});
