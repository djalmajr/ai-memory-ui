/**
 * Trava síncrona de execução única para ações assíncronas de tela.
 *
 * `exclusive(fn)` devolve uma função que, enquanto a chamada anterior não
 * terminou (promise pendente), ignora as novas chamadas e devolve
 * `undefined`. A trava é uma variável local síncrona — ligada antes do
 * primeiro `await` e liberada quando a promise de `fn` settle (sucesso ou
 * rejeição, que chega ao chamador da primeira chamada).
 *
 * Por que não basta o sinal de pendente das telas: a escrita de um sinal
 * (`setPending(true)`) só é visível depois do flush do Solid 2, então um
 * segundo clique no MESMO tick passava pela guarda do sinal e disparava a
 * escrita duas vezes (duplo revoke e duplo purge — corridas confirmadas pelo
 * Tear, cartão C4; `src/screens/access.tear.tsx` e
 * `src/screens/my-sessions.tear.tsx`). O sinal continua existindo para
 * desabilitar o botão; a trava fecha a janela do mesmo tick.
 *
 * Uso — a ação vira uma função única no escopo do componente (criar a
 * trava por render receria a trava a cada render e a zeraria):
 *
 * ```ts
 * const runBackup = exclusive(async () => {
 *   setBackupPending(true);
 *   try { … } finally { setBackupPending(false); }
 * });
 * // chamadores não mudam: `onClick={() => void runBackup()}`
 * ```
 *
 * Onde o chamador encadeia `.then` no resultado, embrulhe com
 * `Promise.resolve(run())`: a chamada ignorada devolve `undefined`.
 */
export function exclusive<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
): (...args: A) => Promise<R> | undefined {
  let running = false;
  return (...args: A): Promise<R> | undefined => {
    if (running) return undefined;
    running = true;
    return fn(...args).finally(() => {
      running = false;
    });
  };
}

/**
 * Variante de `exclusive` com trava POR CHAVE: a trava é um `Set` de chaves.
 * Chamadas com chaves diferentes rodam em paralelo; uma chamada com a mesma
 * chave em voo é ignorada e devolve `undefined`. A trava solta por chave
 * quando a promise de `fn` settle (sucesso ou rejeição).
 *
 * Quando usar: ações disparadas por linha de grade em que a UI só desabilita
 * os botões da própria linha — uma trava única para a tela inteira descartaria
 * em silêncio a ação de outra linha enquanto a primeira está em voo (revisão
 * F1). Onde há um só alvo (diálogo modal, botão único), o `exclusive` global
 * serve.
 *
 * ```ts
 * const runRevive = exclusiveBy(
 *   async (username: string) => { … },
 *   (username) => username,
 * );
 * ```
 */
export function exclusiveBy<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyOf: (...args: A) => string,
): (...args: A) => Promise<R> | undefined {
  const running = new Set<string>();
  return (...args: A): Promise<R> | undefined => {
    const key = keyOf(...args);
    if (running.has(key)) return undefined;
    running.add(key);
    return fn(...args).finally(() => {
      running.delete(key);
    });
  };
}