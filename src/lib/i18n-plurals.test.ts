import { afterEach, describe, expect, it } from "vitest";

import { paletteResultsText, pagesText, sessionsTotalText, switchLocale } from "~/lib/i18n";
import * as m from "~/paraglide/messages";
import type { Locale } from "~/paraglide/runtime";

afterEach(() => {
  switchLocale("en");
});

describe("plurais: singular quando a contagem é 1 (helpers)", () => {
  it("pagesText: 1 página, 2 páginas", () => {
    expect(pagesText(1)).toBe("1 page");
    expect(pagesText(0)).toBe("0 pages");
    expect(pagesText(2)).toBe("2 pages");
  });

  it("sessionsTotalText: 1 observação, 2 observações", () => {
    expect(sessionsTotalText(1)).toBe("1 observation");
    expect(sessionsTotalText(2)).toBe("2 observations");
  });

  it("paletteResultsText: 1 resultado, 2 resultados", () => {
    expect(paletteResultsText(1)).toBe("1 result · FTS5 + vector (RRF)");
    expect(paletteResultsText(2)).toBe("2 results · FTS5 + vector (RRF)");
  });

  it("helpers seguem o locale ativo (pt-BR)", () => {
    switchLocale("pt-BR");
    expect(pagesText(1)).toBe("1 página");
    expect(pagesText(3)).toBe("3 páginas");
    expect(sessionsTotalText(1)).toBe("1 observação");
    expect(paletteResultsText(1)).toBe("1 resultado · FTS5 + vetor (RRF)");
  });
});

describe("plurais: catálogos nos três idiomas", () => {
  const cases: Array<{
    locale: Locale;
    one: string;
    other: string;
    renderOne: () => string;
    renderOther: () => string;
  }> = [
    {
      locale: "en",
      one: "1 page",
      other: "2 pages",
      renderOne: () => m.count_page({ count: 1 }, { locale: "en" }),
      renderOther: () => m.count_pages({ count: 2 }, { locale: "en" }),
    },
    {
      locale: "pt-BR",
      one: "1 página",
      other: "2 páginas",
      renderOne: () => m.count_page({ count: 1 }, { locale: "pt-BR" }),
      renderOther: () => m.count_pages({ count: 2 }, { locale: "pt-BR" }),
    },
    {
      locale: "es",
      one: "1 página",
      other: "2 páginas",
      renderOne: () => m.count_page({ count: 1 }, { locale: "es" }),
      renderOther: () => m.count_pages({ count: 2 }, { locale: "es" }),
    },
  ];

  for (const c of cases) {
    it(`count_page(s) em ${c.locale}`, () => {
      expect(c.renderOne()).toBe(c.one);
      expect(c.renderOther()).toBe(c.other);
    });
  }

  it("singulares simples nos três idiomas", () => {
    expect(m.overview_sub_session({ count: 1 }, { locale: "pt-BR" })).toBe("1 sessão");
    expect(m.overview_sub_version({ count: 1 }, { locale: "pt-BR" })).toBe("1 versão no histórico");
    expect(m.overview_activity_read_one({ count: 1 }, { locale: "pt-BR" })).toBe("1 leitura");
    expect(m.overview_activity_write_one({ count: 1 }, { locale: "pt-BR" })).toBe("1 escrita");
    expect(m.overview_attention_row_one({ count: 1 }, { locale: "en" })).toBe(
      "1 pending write awaiting review",
    );
    expect(m.sessions_elided_one({ n: 1 }, { locale: "pt-BR" })).toBe(
      "1 linha desta sessão está em outro escopo.",
    );
    expect(m.sessions_elided_one({ n: 1 }, { locale: "es" })).toBe(
      "1 línea de esta sesión está en otro alcance.",
    );
    expect(m.messages_cancelled_one({ n: 1 }, { locale: "es" })).toBe("1 cancelado");
    expect(m.palette_result_one({ count: 1 }, { locale: "es" })).toBe(
      "1 resultado · FTS5 + vector (RRF)",
    );
  });

  it("graph_popover_pages concorda em número nos três idiomas", () => {
    expect(m.graph_popover_pages_one({ count: 1 }, { locale: "pt-BR" })).toBe("1 página");
    expect(m.graph_popover_pages({ count: 3 }, { locale: "pt-BR" })).toBe("3 páginas");
    expect(m.graph_popover_pages_one({ count: 1 }, { locale: "en" })).toBe("1 page");
    expect(m.graph_popover_pages({ count: 3 }, { locale: "en" })).toBe("3 pages");
    expect(m.graph_popover_pages_one({ count: 1 }, { locale: "es" })).toBe("1 página");
    expect(m.graph_popover_pages({ count: 3 }, { locale: "es" })).toBe("3 páginas");
  });

  it("graph_stats concorda os dois substantivos nos três idiomas", () => {
    const stats = [
      { locale: "en" as Locale, oneOne: "1 project · 1 link", oneProject: "1 project · 2 links", oneLink: "2 projects · 1 link", other: "2 projects · 3 links" },
      { locale: "pt-BR" as Locale, oneOne: "1 projeto · 1 ligação", oneProject: "1 projeto · 2 ligações", oneLink: "2 projetos · 1 ligação", other: "2 projetos · 3 ligações" },
      { locale: "es" as Locale, oneOne: "1 proyecto · 1 enlace", oneProject: "1 proyecto · 2 enlaces", oneLink: "2 proyectos · 1 enlace", other: "2 proyectos · 3 enlaces" },
    ];
    for (const c of stats) {
      expect(m.graph_stats_one({ projects: 1, links: 1 }, { locale: c.locale })).toBe(c.oneOne);
      expect(m.graph_stats_one_project({ projects: 1, links: 2 }, { locale: c.locale })).toBe(c.oneProject);
      expect(m.graph_stats_one_link({ projects: 2, links: 1 }, { locale: c.locale })).toBe(c.oneLink);
      expect(m.graph_stats({ projects: 2, links: 3 }, { locale: c.locale })).toBe(c.other);
    }
  });

  it("graph_list_truncated_one (total = 1) nos três idiomas", () => {
    expect(m.graph_list_truncated_one({ shown: 1, total: 1 }, { locale: "en" })).toBe(
      "Showing 1 of 1 link — refine the filter to see the rest.",
    );
    expect(m.graph_list_truncated_one({ shown: 1, total: 1 }, { locale: "pt-BR" })).toBe(
      "Mostrando 1 de 1 ligação — refine o filtro para ver o resto.",
    );
    expect(m.graph_list_truncated_one({ shown: 1, total: 1 }, { locale: "es" })).toBe(
      "Mostrando 1 de 1 enlace — refina el filtro para ver el resto.",
    );
    expect(m.graph_list_truncated({ shown: 1, total: 2 }, { locale: "en" })).toBe(
      "Showing 1 of 2 links — refine the filter to see the rest.",
    );
  });

  it("mensagens com várias contagens usam rótulo:valor (sem concordância)", () => {
    expect(m.home_ws_meta({ projects: 1, docs: 1 }, { locale: "pt-BR" })).toBe(
      "projetos: 1 · docs: 1",
    );
    expect(
      m.my_sessions_purge_body(
        { observations: 1, handoffs: 0, pages: 1 },
        { locale: "pt-BR" },
      ),
    ).toBe("Isto apaga — observações: 1 · handoffs: 0 · páginas derivadas: 1. Não dá para desfazer.");
  });

  it("sessions_page capitalizada nos três idiomas", () => {
    expect(m.sessions_page({ n: 1 }, { locale: "en" })).toBe("Page 1");
    expect(m.sessions_page({ n: 1 }, { locale: "pt-BR" })).toBe("Página 1");
    expect(m.sessions_page({ n: 1 }, { locale: "es" })).toBe("Página 1");
  });

  it("Ajuda chama a tela pelo nome do menu (Minhas sessões / My sessions)", () => {
    expect(m.help_web_sessions_title(undefined, { locale: "pt-BR" })).toBe("Minhas sessões");
    expect(m.help_web_sessions_title(undefined, { locale: "en" })).toBe("My sessions");
    expect(m.help_web_sessions_title(undefined, { locale: "es" })).toBe("Mis sesiones");
    expect(m.help_step5_body(undefined, { locale: "pt-BR" })).toContain("em Minhas sessões");
    expect(m.help_step5_body(undefined, { locale: "en" })).toContain("in My sessions");
  });
});
