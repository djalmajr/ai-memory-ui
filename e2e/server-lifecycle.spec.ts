import { spawn } from "node:child_process";

import { expect, test } from "@playwright/test";

import { stopServer, waitForGroupGone } from "./server-lifecycle";

// Revisão F1: o escalonamento SIGKILL do `stopServer` precisa de prova —
// nenhum fixture da suíte mata um Vite que ignora SIGTERM. Aqui o filho é um
// `node` que captura SIGTERM e nunca morre: o único jeito dele morrer é o
// SIGKILL no grupo após o prazo do SIGTERM. Os prazos curtos (500ms de TERM)
// vêm por parâmetro para o teste não esperar os 15s de produção.
test("stopServer mata filho que ignora SIGTERM com o escalonamento SIGKILL", async () => {
  const proc = spawn(
    process.execPath,
    ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
    { detached: true, stdio: ["ignore", "pipe", "pipe"] },
  );
  const pid = proc.pid;
  expect(pid, "filho não subiu (sem pid)").toBeDefined();
  try {
    // Tempo de o filho registrar o handler de SIGTERM antes do primeiro sinal.
    await new Promise((resolve) => setTimeout(resolve, 300));
    await stopServer(proc, { termTimeoutMs: 500, killTimeoutMs: 5_000 });
    // Morreu de SIGKILL: o SIGTERM sozinho não o mataria (handler vazio),
    // então `signalCode` só vale SIGKILL se o escalonamento de fato rodou.
    expect(proc.signalCode, `signalCode=${String(proc.signalCode)}`).toBe("SIGKILL");
    // E o grupo sumiu de vez (PID sem membro vivo).
    await waitForGroupGone(pid as number);
  } finally {
    // Se o teste falhou no meio, não deixa o filho teimoso órfão: mata o
    // grupo (líder `detached`) e o processo direto, e solta as pipes.
    try {
      process.kill(-(pid as number), "SIGKILL");
    } catch {
      /* já saiu */
    }
    try {
      proc.kill("SIGKILL");
    } catch {
      /* já saiu */
    }
    proc.stdout?.destroy();
    proc.stderr?.destroy();
    proc.unref();
  }
});