import { flush } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import {
  applyServerIdentity,
  authMe,
  beforeIdentityChange,
  canAdminWrite,
  canManageUsers,
  clearLegacyCredential,
  canMutate,
  changePassword,
  csrfHeaders,
  deriveTierFromAuthMe,
  getCsrfToken,
  isAdminTier,
  onIdentityChange,
  recovery,
  setAuthMe,
  shouldRedirectToLogin,
  signIn,
  signOut,
  tier,
  type AuthMe,
} from "~/lib/auth";

function jsonResponse(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? "OK" : status === 401 ? "Unauthorized" : "Error",
    headers: new Headers(headers),
    json: () => Promise.resolve(data),
    text: () => Promise.resolve(JSON.stringify(data)),
  } as unknown as Response;
}

let fetchMock: Mock;
const rootCapabilities = {
  normal_read: true,
  normal_write: true,
  admin: true,
  user_management: true,
};
const userCapabilities = {
  normal_read: true,
  normal_write: true,
  admin: false,
  user_management: false,
};
const anonymousAdminCapabilities = {
  normal_read: true,
  normal_write: true,
  admin: true,
  user_management: false,
};
const anonymousReadCapabilities = {
  normal_read: true,
  normal_write: false,
  admin: false,
  user_management: false,
};


beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  if (typeof document !== "undefined") {
    document.cookie = "ai_memory_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  }
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  if (typeof document !== "undefined") {
    document.cookie = "ai_memory_csrf=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/";
  }
});

describe("CSRF e segurança de cookie", () => {
  it("extrai cookie CSRF legível", () => {
    document.cookie = "ai_memory_csrf=test_csrf_secret_123; path=/";
    expect(getCsrfToken()).toBe("test_csrf_secret_123");
    expect(csrfHeaders()).toEqual({ "X-CSRF-Token": "test_csrf_secret_123" });
  });

  it("retorna objeto vazio quando cookie CSRF está ausente", () => {
    expect(getCsrfToken()).toBeNull();
    expect(csrfHeaders()).toEqual({});
  });

  it("limpa segredo legado ai-memory-ui.token no localStorage", () => {
    localStorage.setItem("ai-memory-ui.token", "amk_antiga");
    clearLegacyCredential();
    expect(localStorage.getItem("ai-memory-ui.token")).toBeNull();
  });
});

describe("derivação de tier a partir de auth/me", () => {
  it("null => unauthenticated", () => {
    expect(deriveTierFromAuthMe(null)).toBe("unauthenticated");
  });

  it("must_change_password => must-change-password", () => {
    const me: AuthMe = {
      username: "root",
      name: "Root",
      role: "root",
      must_change_password: true,
      via: "session",
      capabilities: rootCapabilities,
    };
    expect(deriveTierFromAuthMe(me)).toBe("must-change-password");
  });

  it("root com sessão => root", () => {
    const me: AuthMe = {
      username: "root",
      name: "Root Operator",
      role: "root",
      must_change_password: false,
      via: "session",
      capabilities: rootCapabilities,
    };
    expect(deriveTierFromAuthMe(me)).toBe("root");
  });

  it("user com sessão => user", () => {
    const me: AuthMe = {
      username: "alice",
      name: "Alice",
      role: "user",
      must_change_password: false,
      via: "session",
      capabilities: userCapabilities,
    };
    expect(deriveTierFromAuthMe(me)).toBe("user");
  });

  it("via anônima com Admin => anonymous-admin", () => {
    const me: AuthMe = {
      username: null,
      name: null,
      role: null,
      must_change_password: false,
      via: "anonymous",
      capabilities: anonymousAdminCapabilities,
    };
    expect(deriveTierFromAuthMe(me)).toBe("anonymous-admin");
  });

  it("via anônima somente leitura => anonymous", () => {
    const me: AuthMe = {
      username: null,
      name: null,
      role: null,
      must_change_password: false,
      via: "anonymous",
      capabilities: anonymousReadCapabilities,
    };
    expect(deriveTierFromAuthMe(me)).toBe("anonymous");
  });
});

describe("capacidades por tier", () => {
  it("isAdminTier verdadeiro para root e anonymous-admin", () => {
    expect(isAdminTier("root")).toBe(true);
    expect(isAdminTier("anonymous-admin")).toBe(true);
    expect(isAdminTier("user")).toBe(false);
    expect(isAdminTier("anonymous")).toBe(false);
    expect(isAdminTier("unauthenticated")).toBe(false);
    expect(isAdminTier("unreachable")).toBe(false);
  });

  it("canAdminWrite (gate de /admin/*): root e anonymous-admin sim, user não", () => {
    // Fatia B2, item 6: o engine só recusa o perfil `user` no modo
    // multiusuário ("admin operation is root-only in multi-user mode"); no
    // modo anônimo single-user o anonymous-admin mantém as ações.
    expect(canAdminWrite("root")).toBe(true);
    expect(canAdminWrite("anonymous-admin")).toBe(true);
    expect(canAdminWrite("user")).toBe(false);
    expect(canAdminWrite("anonymous")).toBe(false);
    expect(canAdminWrite("must-change-password")).toBe(false);
    expect(canAdminWrite("unauthenticated")).toBe(false);
    expect(canAdminWrite("unreachable")).toBe(false);
    // Mesmo par de tiers do isAdminTier.
    for (const current of [
      "root",
      "user",
      "anonymous",
      "anonymous-admin",
      "must-change-password",
      "unauthenticated",
      "unreachable",
    ] as const) {
      expect(canAdminWrite(current)).toBe(isAdminTier(current));
    }
  });

  it("canManageUsers é exclusivo do root", () => {
    expect(canManageUsers("root")).toBe(true);
    expect(canManageUsers("anonymous-admin")).toBe(false);
    expect(canManageUsers("user")).toBe(false);
    expect(canManageUsers("anonymous")).toBe(false);
    expect(canManageUsers("unauthenticated")).toBe(false);
  });

  it("canMutate permite sessões com cookie e CSRF", () => {
    expect(canMutate("root")).toBe(true);
    expect(canMutate("user")).toBe(true);
    expect(canMutate("anonymous-admin")).toBe(true);
    expect(canMutate("anonymous")).toBe(false);
    expect(canMutate("unauthenticated")).toBe(false);
  });
});

describe("guard de rota protegida", () => {
  it("manda unauthenticated para o login a partir de rotas protegidas", () => {
    expect(shouldRedirectToLogin("unauthenticated", "/")).toBe(true);
    expect(shouldRedirectToLogin("unauthenticated", "/workspaces")).toBe(true);
    expect(shouldRedirectToLogin("unauthenticated", "/s/default/scratch")).toBe(true);
  });

  it("não entra em loop se já estiver no login", () => {
    expect(shouldRedirectToLogin("unauthenticated", "/login")).toBe(false);
    expect(shouldRedirectToLogin("unauthenticated", "/login/")).toBe(false);
  });

  it("must-change-password redireciona para o login (onde a troca é renderizada)", () => {
    expect(shouldRedirectToLogin("must-change-password", "/")).toBe(true);
    expect(shouldRedirectToLogin("must-change-password", "/login")).toBe(false);
  });

  it("root e user autenticados navegam normalmente", () => {
    expect(shouldRedirectToLogin("root", "/")).toBe(false);
    expect(shouldRedirectToLogin("root", "/users")).toBe(false);
    expect(shouldRedirectToLogin("user", "/")).toBe(false);
    expect(shouldRedirectToLogin("anonymous-admin", "/")).toBe(false);
  });

  it("unreachable preserva a tela para mostrar erro sem expulsar para o login", () => {
    expect(shouldRedirectToLogin("unreachable", "/")).toBe(false);
    expect(shouldRedirectToLogin("unreachable", "/workspaces")).toBe(false);
  });
});

describe("operações de autenticação HTTP", () => {
  it("signIn manda POST /auth/login com credentials=include", async () => {
    const mockMe: AuthMe = {
      username: "root",
      name: "Root Operator",
      role: "root",
      must_change_password: false,
      via: "session",
      capabilities: rootCapabilities,
    };
    fetchMock.mockResolvedValueOnce(jsonResponse(mockMe));

    const result = await signIn("root", "correct_password_123");
    expect(result).toBe("root");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/auth/login");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(JSON.parse(init.body)).toEqual({
      username: "root",
      password: "correct_password_123",
    });
  });

  it("signIn devolve unauthenticated em 401", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: "Invalid credentials" }, 401));

    const result = await signIn("root", "wrong_password");
    expect(result).toBe("unauthenticated");
    expect(tier()).toBe("unauthenticated");
  });

  it("changePassword envia POST /auth/password com CSRF", async () => {
    document.cookie = "ai_memory_csrf=csrf_secret_abc; path=/";
    const mockMe: AuthMe = {
      username: "root",
      name: "Root Operator",
      role: "root",
      must_change_password: false,
      via: "session",
      capabilities: rootCapabilities,
    };
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));
    fetchMock.mockResolvedValueOnce(jsonResponse(mockMe));

    const updated = await changePassword({
      current_password: "old_password_123",
      new_password: "new_secure_password_456",
      new_password_confirmation: "new_secure_password_456",
    });

    expect(updated.must_change_password).toBe(false);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/auth/password");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers["X-CSRF-Token"]).toBe("csrf_secret_abc");
  });

  it("recovery envia POST /auth/recovery sem criar sessão", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));

    await recovery({
      recovery_token: "server_recovery_secret_32_chars",
      new_password: "new_root_password_123",
      new_password_confirmation: "new_root_password_123",
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/auth/recovery");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
  });

  it("signOut envia POST /auth/logout e limpa estado local", async () => {
    document.cookie = "ai_memory_csrf=csrf_val; path=/";
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));

    await signOut();

    expect(tier()).toBe("unauthenticated");
    expect(authMe()).toBeNull();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/auth/logout");
    expect(init.method).toBe("POST");
    expect(init.credentials).toBe("include");
    expect(init.headers["X-CSRF-Token"]).toBe("csrf_val");
  });
});

describe("gancho de troca de identidade (F1)", () => {
  const userA: AuthMe = {
    username: "ana",
    name: "Ana",
    role: "user",
    must_change_password: false,
    via: "session",
    capabilities: userCapabilities,
  };
  const userB: AuthMe = { ...userA, username: "bob", name: "Bob" };

  afterEach(() => {
    setAuthMe(null);
  });

  it("notifica quando a identidade troca ou é apagada; mesma identidade não notifica", () => {
    setAuthMe(null); // estado inicial determinístico (outros testes mexem no sinal)
    const seen: number[] = [];
    const off = onIdentityChange(() => seen.push(1));
    setAuthMe(userA); // null → ana: troca
    setAuthMe(userA); // mesma identidade: não
    setAuthMe(userB); // ana → bob: troca
    setAuthMe(null); // apagada: troca
    off();
    setAuthMe(userA); // inscrito desligado: não
    expect(seen).toHaveLength(3);
    flush();
    expect(authMe()).toBe(userA);
  });

  it("beforeIdentityChange roda antes da troca, só quando a pessoa muda, e um erro nele não a segura", () => {
    setAuthMe(userA);
    flush();
    const reported = vi.fn();
    vi.stubGlobal("reportError", reported);
    const failure = new Error("a tela falhou ao sair");
    const seen: string[] = [];
    const offBefore = beforeIdentityChange(() => {
      seen.push(`antes: ${authMe()?.username}`);
      throw failure;
    });
    const offAfter = onIdentityChange((next) => seen.push(`depois: ${next?.username}`));
    try {
      setAuthMe(userA);
      expect(seen).toEqual([]);
      setAuthMe(userB);
      expect(seen).toEqual([`antes: ${userA.username}`, `depois: ${userB.username}`]);
      expect(reported.mock.calls).toEqual([[failure]]);
      flush();
      expect(authMe()).toBe(userB);
    } finally {
      offBefore();
      offAfter();
    }
    setAuthMe(null);
    expect(seen).toHaveLength(2);
  });

  it("signOut (apaga a identidade) dispara o gancho uma vez", async () => {
    setAuthMe(userA);
    let changes = 0;
    const off = onIdentityChange(() => {
      changes += 1;
    });
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));
    await signOut();
    off();
    flush();
    expect(changes).toBe(1);
    expect(authMe()).toBeNull();
  });

  it("must_change_password ligado conta como troca de identidade", () => {
    setAuthMe(null);
    let changes = 0;
    const off = onIdentityChange(() => {
      changes += 1;
    });
    setAuthMe({ ...userA, must_change_password: false }); // null → ana
    setAuthMe({ ...userA, must_change_password: false }); // mesma identidade
    setAuthMe({ ...userA, must_change_password: true }); // troca (correção 2, F1)
    off();
    expect(changes).toBe(2);
  });

  it("applyServerIdentity: aplica authMe e tier na hora, sem requisição, e dispara o gancho", () => {
    setAuthMe(null);
    fetchMock.mockClear();
    let changes = 0;
    const off = onIdentityChange(() => {
      changes += 1;
    });
    expect(applyServerIdentity(userA)).toBe("user");
    flush();
    expect(authMe()).toBe(userA);
    expect(tier()).toBe("user");
    expect(applyServerIdentity({ ...userA, must_change_password: true })).toBe(
      "must-change-password",
    );
    flush();
    expect(tier()).toBe("must-change-password");
    expect(applyServerIdentity(null)).toBe("unauthenticated");
    flush();
    expect(authMe()).toBeNull();
    expect(tier()).toBe("unauthenticated");
    off();
    expect(changes, "o gancho dispara a cada troca").toBe(3);
    expect(fetchMock, "nenhuma requisição").not.toHaveBeenCalled();
  });

  it("changePassword do mesmo usuário não troca a identidade", async () => {
    setAuthMe(userA);
    fetchMock.mockResolvedValue(
      jsonResponse({
        username: "ana",
        name: "Ana",
        role: "user",
        must_change_password: false,
        via: "session",
        capabilities: userCapabilities,
      }),
    );
    let changes = 0;
    const off = onIdentityChange(() => {
      changes += 1;
    });
    await changePassword({
      current_password: "x",
      new_password: "y",
      new_password_confirmation: "y",
    });
    off();
    flush();
    expect(changes).toBe(0);
    expect(authMe()?.username).toBe("ana");
  });
});

describe("tier resolvido: quem escreve a identidade evita um /auth/me extra em ensureTier", () => {
  // `tierResolved` é estado de módulo (os testes acima já o deixam `true`):
  // cada caso carrega um módulo novo, como a página recém-aberta.
  const me: AuthMe = {
    username: "ana",
    name: "Ana",
    role: "user",
    must_change_password: false,
    via: "session",
    capabilities: userCapabilities,
  };

  async function fresh() {
    vi.resetModules();
    const solid = await import("solid-js");
    const auth = await import("~/lib/auth");
    expect(auth.tierResolved(), "módulo novo: ainda não resolvido").toBe(false);
    return { auth, flush: solid.flush };
  }

  it("applyServerIdentity: ensureTier reutiliza o tier sem requisição", async () => {
    const { auth, flush: flushFresh } = await fresh();
    auth.applyServerIdentity(me);
    flushFresh();
    await expect(auth.ensureTier()).resolves.toBe("user");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("signIn (200): ensureTier reutiliza o tier sem outro /auth/me", async () => {
    const { auth, flush: flushFresh } = await fresh();
    fetchMock.mockResolvedValueOnce(jsonResponse(me));
    await auth.signIn("ana", "senha");
    flushFresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(auth.ensureTier()).resolves.toBe("user");
    expect(fetchMock, "só o POST /auth/login").toHaveBeenCalledTimes(1);
  });

  it("signIn em modo fixtures: ensureTier reutiliza o tier sem rede", async () => {
    vi.stubEnv("VITE_FIXTURES", "1");
    try {
      const { auth, flush: flushFresh } = await fresh();
      await expect(auth.signIn("ana", "senha")).resolves.toBe("user");
      flushFresh();
      await expect(auth.ensureTier()).resolves.toBe("user");
      expect(fetchMock, "fixtures: nenhuma requisição").not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("signOut: ensureTier reutiliza 'unauthenticated' sem /auth/me", async () => {
    const { auth, flush: flushFresh } = await fresh();
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));
    await auth.signOut();
    flushFresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(auth.ensureTier()).resolves.toBe("unauthenticated");
    expect(fetchMock, "só o POST /auth/logout").toHaveBeenCalledTimes(1);
  });

  it("refreshTier com a rede fora: ensureTier reutiliza 'unreachable' sem nova tentativa", async () => {
    const { auth, flush: flushFresh } = await fresh();
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(auth.refreshTier()).resolves.toBe("unreachable");
    flushFresh();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(auth.ensureTier()).resolves.toBe("unreachable");
    expect(fetchMock, "nenhuma segunda tentativa").toHaveBeenCalledTimes(1);
  });
});
