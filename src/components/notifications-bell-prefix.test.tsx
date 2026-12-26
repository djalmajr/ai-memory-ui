import { expect, it } from "vitest";

// O prefixo é lido uma vez, ao carregar o módulo: por isso um arquivo só para ele.
it("[F3] two servers at one address, with different prefixes, do not share what was read", async () => {
  document.head.innerHTML = '<meta name="ai-memory-base-path" content="/b">';
  const { A, json, net, setUpApp, start, tearDownApp } = await import("~/components/assistant-app.testkit");
  const { markRead, marks, openBell } = await import("~/components/notifications.testkit");
  const notice = { count: 3, id: "a", kind: "waiting_messages", operation: null, params: { days: 7 }, project: "alpha", severity: "warning", since: null, workspace: "default" };
  setUpApp();
  const others = ["ai-memory-ui.notices-hidden.root", "ai-memory-ui.notices-hidden./a.root"];
  const kept = JSON.stringify([{ count: 3, id: "a", from: Date.now(), severity: "warning" }]);
  for (const key of others) localStorage.setItem(key, kept);
  net.route = (url) => (url === "/b/api/v1/assistant/notices" ? json({ more: 0, notices: [notice] }) : undefined);
  try {
    await start(A);
    await openBell();
    expect(marks()).toEqual(["a"]);
    await markRead("a");
    expect(marks()).toEqual(["(a)"]);
    expect(JSON.parse(localStorage.getItem("ai-memory-ui.notices-hidden./b.root")!)).toMatchObject([{ count: 3, id: "a", severity: "warning" }]);
    for (const key of others) expect(localStorage.getItem(key)).toBe(kept);
  } finally {
    await tearDownApp();
  }
  // O app inteiro é carregado dentro do teste.
}, 20_000);
