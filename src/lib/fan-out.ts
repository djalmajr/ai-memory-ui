/** Requisições simultâneas de uma consulta que faz uma ida por projeto. */
const LIMIT = 6;

/**
 * Uma requisição por item, no máximo seis por vez. O engine não agrega estes
 * dados, então uma tela custa uma ida por projeto: quando o `signal` da
 * consulta cancela (uma rodada mais nova, a tela saiu) ou um item falha, as
 * idas em voo são abortadas e as que faltam nunca saem.
 */
export async function fanOut<T, R>(
  items: readonly T[],
  signal: AbortSignal,
  fn: (item: T, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const run = new AbortController();
  const stop = () => run.abort(signal.reason);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop, { once: true });

  const out = new Array<R>(items.length);
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      if (run.signal.aborted) throw run.signal.reason;
      const index = cursor;
      cursor += 1;
      out[index] = await fn(items[index]!, run.signal);
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(LIMIT, items.length) }, worker));
    return out;
  } catch (error) {
    run.abort(error);
    throw error;
  } finally {
    signal.removeEventListener("abort", stop);
  }
}
