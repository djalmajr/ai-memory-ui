import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { HighlightMatch } from "~/components/highlight-match";

const disposers: Array<() => void> = [];

function mount(query: string, text: string): HTMLElement {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const dispose = render(() => <HighlightMatch query={query} text={text} />, host);
  disposers.push(dispose);
  return host;
}

afterEach(() => {
  while (disposers.length > 0) disposers.pop()?.();
  document.body.innerHTML = "";
});

describe("HighlightMatch", () => {
  it("keeps the matched search snippet visible as a mark", () => {
    const host = mount("needle", "notes/NeEdLe.md");
    const marks = Array.from(host.querySelectorAll("mark"));
    expect(marks.map((mark) => mark.textContent)).toEqual(["NeEdLe"]);
    expect(host.textContent).toBe("notes/NeEdLe.md");
  });

  it("renders plain text when the query has no match", () => {
    const host = mount("missing", "notes/a.md");
    expect(host.querySelector("mark")).toBeNull();
    expect(host.textContent).toBe("notes/a.md");
  });
});
