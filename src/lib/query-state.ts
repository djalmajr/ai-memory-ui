import { createEffect, createSignal } from "solid-js";

import { ApiError } from "~/lib/api";

// O que uma tela pode continuar mostrando quando a consulta dela não responde.
// Módulo à parte de `~/lib/query` para o wrapper, as telas e o aviso do `Shell`
// decidirem pela mesma regra.

/** Respostas que dizem algo sobre o dado em si: a pessoa não pode mais vê-lo
 * (401/403) ou ele não existe mais (404/410). O resto é falha de busca. */
const FINAL_STATUSES = [401, 403, 404, 410];

/** Falhas comuns que vieram depois de uma recusa ainda não desfeita por um
 * sucesso: um 500 depois de um 403 não pode trazer as linhas de volta. */
const afterRefusal = new WeakSet<object>();

export function isRefusal(error: unknown): boolean {
  if (error instanceof ApiError && FINAL_STATUSES.includes(error.status)) return true;
  return typeof error === "object" && error !== null && afterRefusal.has(error);
}

/** Registra em `error` que uma das falhas anteriores da consulta era recusa. */
export function carryRefusal(error: unknown, previous: readonly unknown[]): void {
  if (typeof error === "object" && error !== null && previous.some(isRefusal)) {
    afterRefusal.add(error);
  }
}

/** A atualização falhou, mas o último dado continua valendo na tela. */
export function keepsLastData(state: { data: unknown; error: unknown; status: string }): boolean {
  return state.status === "error" && state.data !== undefined && !isRefusal(state.error);
}

// Geração da identidade: o que uma tela guardou de uma pessoa não serve à
// próxima. Espelho plano além do sinal, porque a escrita do sinal só vale
// depois do flush.
let currentEpoch = 0;
const [identityEpoch, setIdentityEpoch] = createSignal(0);
export { identityEpoch };

export function currentIdentityEpoch(): number {
  return currentEpoch;
}

/** Chamado por `query-client.ts` na troca de identidade. */
export function dropHeldRows(): void {
  currentEpoch += 1;
  setIdentityEpoch(currentEpoch);
}

/**
 * Segura o último dado confirmado enquanto a chave da consulta muda (página,
 * limite, filtro). Em solid-query v6-rc o `placeholderData` na forma de função
 * (`keepPreviousData`) computa do nada; sem isto a grade daria lugar ao
 * esqueleto e perderia busca e ordenação.
 *
 * O dado só vale para a mesma `key` (as linhas têm ações, que cairiam em outro
 * projeto) e para a mesma pessoa, e não sobrevive a uma recusa.
 */
export function createHeldRows<T>(
  key: () => string,
  query: { error: unknown },
  rows: () => T | undefined,
): () => T | undefined {
  const [held, setHeld] = createSignal<{ epoch: number; key: string; rows: T } | undefined>(
    undefined,
  );
  // A chave é lida no `compute` (escopo rastreado); o `apply` só grava.
  createEffect(
    () => ({ key: key(), refused: isRefusal(query.error), rows: rows() }),
    (next) => {
      if (next.refused) setHeld(undefined);
      else if (next.rows !== undefined) {
        const value = { epoch: currentEpoch, key: next.key, rows: next.rows };
        setHeld(() => value);
      }
    },
  );
  return () => {
    const current = held();
    return current !== undefined && current.key === key() && current.epoch === identityEpoch()
      ? current.rows
      : undefined;
  };
}
