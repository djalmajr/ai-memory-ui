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

describe("tooltip content contract", () => {
  it("does not open without content", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const dispose = render(
      () => (
        <Tooltip>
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
