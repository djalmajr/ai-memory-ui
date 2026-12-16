import type { ChildProcess } from "node:child_process";

export interface StopServerOptions {
  /** Prazo (ms) aguardando a saída após o SIGTERM no grupo; padrão 15s. */
  termTimeoutMs?: number;
  /** Prazo (ms) aguardando a saída após o SIGKILL no grupo; padrão 5s. */
  killTimeoutMs?: number;
}

// Encerra o grupo de processos do servidor (npm → sh → vite) esperando a
// saída de verdade: SIGTERM no grupo, SIGKILL no grupo se o prazo estourar,
// e só então fecha e destrói as pipes e dá unref. Extraído do graph.spec
// (revisão F1) para o ciclo de vida ser provado em
// e2e/server-lifecycle.spec.ts com prazos curtos e contra qualquer filho
// (não só o Vite); o escalonamento SIGKILL é o que mata um filho que
// ignora SIGTERM.
export async function stopServer(
  proc: ChildProcess | undefined,
  options: StopServerOptions = {},
): Promise<void> {
  if (!proc) return;
  const termTimeoutMs = options.termTimeoutMs ?? 15_000;
  const killTimeoutMs = options.killTimeoutMs ?? 5_000;
  const exited = new Promise<void>((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
    proc.once("exit", () => resolve());
  });
  const killGroup = (signal: NodeJS.Signals) => {
    try {
      process.kill(-(proc.pid as number), signal);
    } catch {
      try {
        proc.kill(signal);
      } catch {
        /* já saiu */
      }
    }
  };
  if (proc.pid !== undefined) killGroup("SIGTERM");
  let deadlineTimer: NodeJS.Timeout | undefined;
  const timedOut = await Promise.race([
    exited.then(() => false),
    new Promise<boolean>((resolve) => {
      deadlineTimer = setTimeout(() => resolve(true), termTimeoutMs);
    }),
  ]);
  clearTimeout(deadlineTimer);
  if (timedOut) {
    if (proc.pid !== undefined) killGroup("SIGKILL");
    let killTimer: NodeJS.Timeout | undefined;
    await Promise.race([
      exited,
      new Promise((resolve) => {
        killTimer = setTimeout(resolve, killTimeoutMs);
      }),
    ]);
    clearTimeout(killTimer);
  }
  proc.stdout?.destroy();
  proc.stderr?.destroy();
  proc.unref();
}

// Aguarda o grupo de processos sumir: `process.kill(-pid, 0)` lança ESRCH
// quando nenhum membro existe mais. Após o SIGKILL os membros podem viver
// como zumbis por alguns ms até serem colhidos (o Node colhe o filho
// direto, o launchd os netos), então sonda em vez de checar uma vez.
export async function waitForGroupGone(pid: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      process.kill(-pid, 0);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ESRCH") return;
      // No macOS, logo depois do SIGKILL no grupo, a sonda pode receber EPERM
      // por ~100 ms antes do ESRCH (membros ainda sendo colhidos). O grupo
      // ainda existe: segue sondando até ESRCH ou o prazo.
      if (code !== "EPERM") throw err;
    }
    if (Date.now() > deadline) {
      throw new Error(`grupo -${pid} ainda existe após ${timeoutMs}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

// Aguarda a porta TCP recusar conexão (o servidor de fato parou de ouvir).
// Uma conexão que é aceita e responde mantém a espera viva até o prazo.
export async function waitForPortClosed(port: number, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const res = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(1_000) });
      res.body?.cancel().catch(() => {});
    } catch {
      return; // recusada/inatingível: a porta está livre
    }
    if (Date.now() > deadline) {
      throw new Error(`porta ${port} ainda aceita conexões após ${timeoutMs}ms`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}