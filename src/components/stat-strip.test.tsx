import { render } from "@solidjs/web";
import { afterEach, describe, expect, it } from "vitest";

import { StatCell, StatStrip } from "./stat-strip";

// B-F4 (J4-F4/J4-F8): a legenda longa da célula de estatística ("estimativa
// do que um VACUUM devolveria") era cortada pelo `truncate`; a correção
// trouxe `break-words` (quebra a linha em vez de cortar). O mutante — voltar
// `break-words` para `truncate` — precisa falhar aqui.

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("B-F4: a legenda do StatCell quebra a linha em vez de cortar", () => {
  it("a legenda tem break-words e não tem truncate (nos dois modos)", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    render(
      () => (
        <StatStrip>
          <StatCell label="VACUUM" sub="estimativa do que um VACUUM devolveria" value="12 MB" />
          <StatCell label="VACUUM" mono sub="estimativa do que um VACUUM devolveria" value="12 MB" />
        </StatStrip>
      ),
      host,
    );
    await tick();

    const subs = Array.from(host.querySelectorAll("span")).filter((span) =>
      span.textContent?.includes("devolveria"),
    );
    // As duas células (normal e mono) renderizam a legenda longa.
    expect(subs.length, "as duas legendas estão no DOM").toBe(2);
    for (const sub of subs) {
      expect(sub.classList.contains("break-words"), "quebra a linha (break-words)").toBe(true);
      expect(sub.classList.contains("truncate"), "não corta (truncate)").toBe(false);
    }
  });
});