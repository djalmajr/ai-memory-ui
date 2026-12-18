import { describe, expect, it } from "vitest";

// Fatia B2, grupo textos (r1-F6, r1-F14, r2-F2, r3-F1, r3-F10, r5-F11, r6b-F13,
// r8-F5, r12-F9, J11-F11, J11-F12, J3-F3, J3-F4, J6-F7, J6-F8): os catálogos
// carregam o copy decidido — nenhuma chave citada fica em inglês no pt-BR, o
// ES fica como decidido e os textos de restore/agendamento/unix-coharam.
// Mesma leitura dos catálogos-fonte do `i18n-parity.test.ts` (o Paraglide
// compila fallback silencioso para o inglês, então a comparação é no JSON).

const catalogs = import.meta.glob("../../messages/*.json", {
  eager: true,
  import: "default",
}) as Record<string, Record<string, string>>;

function catalog(file: string): Record<string, string> {
  const path = Object.keys(catalogs).find((key) => key.endsWith(`/${file}`));
  if (!path) throw new Error(`catálogo não encontrado: ${file}`);
  return catalogs[path]!;
}

const pt = catalog("pt-BR.json");
const en = catalog("en.json");
const es = catalog("es.json");

describe("scope-handoffs-empty-filter: as chaves citadas não ficam em inglês no pt-BR e no ES ficam como decidido", () => {
  it("pt-BR: nav/ops do r1-F6, r3-F1, r6b-F13 e J11-F11 não ficam em inglês", () => {
    expect(pt.nav_pending).not.toBe("Pending writes");
    expect(pt.nav_pending).toBe("Escritas pendentes");
    expect(pt.ops_sweep).not.toBe("Forget sweep");
    expect(pt.ops_sweep).toBe("Varredura de esquecimento");
    expect(pt.ops_improve).not.toBe("Auto-improve");
    expect(pt.ops_improve).toBe("Melhoria automática");
  });

  it("pt-BR/en/es: 'status' vira 'Status' capitalizado; o ES decide 'Estado' (r1-F3, r5-F11, J11-F12; brief C)", () => {
    expect(pt.pending_filter).toBe("Status");
    expect(en.pending_filter).toBe("Status");
    expect(es.pending_filter).toBe("Estado");
  });

  it("es: 'Aceptado por/en' e 'Workspace de destino' (r1-F14, r2-F2)", () => {
    expect(es.handoffs_col_accepted).toBe("Aceptado por/en");
    expect(es.messages_to_workspace).toBe("Workspace de destino");
  });

  it("404 neutro nos 3 idiomas: sem 'área administrativa' (r8-F5)", () => {
    for (const [locale, catalog_] of [
      ["pt-BR", pt],
      ["en", en],
      ["es", es],
    ] as const) {
      expect(catalog_.notfound_body, locale).not.toMatch(/administrativ|admin area/i);
    }
    expect(pt.notfound_body).toBe("Esta página não existe.");
    expect(en.notfound_body).toBe("This page does not exist.");
    expect(es.notfound_body).toBe("Esta página no existe.");
  });

  it("Ajuda: 'Minhas sessões' lista as sessões de agente com as suas chaves (r12-F9)", () => {
    // O código lista sessões de agente (`MySessionSummary.agent_kind` via
    // `/management/v1`), não a sessão do usuário logado — a promessa antiga
    // sai e o texto passa a dizer o que a tela faz.
    for (const [locale, catalog_] of [
      ["pt-BR", pt],
      ["en", en],
      ["es", es],
    ] as const) {
      expect(catalog_.help_step5_body, locale).not.toMatch(
        /aparece com o seu usuário|appears under your username|aparece con tu usuario/,
      );
    }
    expect(pt.help_step5_body).toContain("sessões dos seus agentes");
    expect(pt.help_step5_body).toContain("suas chaves");
  });

  it("restore coerente entre /backups, /ops e leitor (J3-F4, J6-F7)", () => {
    // O botão do /backups não restaura nada: explica os caminhos. O restore
    // do servidor inteiro é pela CLI; página de checkpoint é no leitor.
    expect(pt.backups_restore).not.toBe("Restaurar");
    expect(pt.backups_restore).toBe("Como restaurar");
    expect(en.backups_restore).toBe("How to restore");
    expect(es.backups_restore).toBe("Cómo restaurar");
    expect(pt.backups_restore_title).not.toBe("Não há rota de restore");
    expect(pt.backups_restore_body).toContain("ai-memory restore");
    expect(pt.backups_restore_body).toContain("leitor da página");
    // /ops continua dizendo que o restore de página vive no leitor.
    expect(pt.ops_absent_restore).toContain("leitor da página");
  });

  it("tooltip de /backups: agendamento e retenção ficam no deploy (J3-F3)", () => {
    expect(pt.backups_lifecycle).not.toContain("layer de ops");
    expect(pt.backups_lifecycle).toContain("deploy");
    expect(pt.backups_lifecycle).toContain("fora da UI");
  });

  it("a nota 'segundos Unix' sai do cartão de checkpoints (J6-F8)", () => {
    for (const [locale, catalog_] of [
      ["pt-BR", pt],
      ["en", en],
      ["es", es],
    ] as const) {
      expect(catalog_.ops_checkpoints_desc, locale).not.toMatch(/segundos unix|unix seconds|segundos unix/i);
    }
  });

  it("a dica do restore não promete mais a mensagem literal do engine", () => {
    // Com o mapeamento de erros do engine, o motivo vira texto do catálogo e
    // o original vai para o detalhe — a dica antiga dizia "literalmente".
    expect(pt.page_restore_hint).not.toContain("literalmente");
    expect(pt.page_restore_hint).toContain("detalhe");
  });

  it("F9 (rodada 2): audit_col_check é o substantivo 'Verificação' em pt-BR", () => {
    // A coluna lista o NOME da verificação (substantivo); "Verificar" é o
    // verbo e lê como botão. Fonte canônica: o uso em `src/screens/audit.tsx`
    // (a coluna `row.check`).
    expect(pt.audit_col_check).not.toBe("Verificar");
    expect(pt.audit_col_check).toBe("Verificação");
  });
});