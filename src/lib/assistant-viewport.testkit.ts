import { flush } from "solid-js";

// jsdom não tem layout nem `matchMedia`: esta janela falsa responde às
// consultas `(min|max-width: Npx)` do app e avisa quem escuta quando muda.
const listeners = new Map<string, Set<(event: { matches: boolean }) => void>>();
let current = 1440;

function matches(query: string): boolean {
  const min = /min-width:\s*(\d+)px/.exec(query);
  const max = /max-width:\s*(\d+)px/.exec(query);
  if (!min && !max) return false;
  return (!min || current >= Number(min[1])) && (!max || current <= Number(max[1]));
}

export function setViewport(width: number): void {
  const before = new Map([...listeners.keys()].map((query) => [query, matches(query)]));
  current = width;
  window.innerWidth = width;
  window.dispatchEvent(new Event("resize"));
  for (const [query, group] of listeners) {
    if (before.get(query) === matches(query)) continue;
    for (const listener of [...group]) listener({ matches: matches(query) });
  }
  flush();
}

export function installViewport(width = 1440): void {
  listeners.clear();
  current = width;
  window.innerWidth = width;
  window.matchMedia = ((query: string) => ({
    addEventListener: (_: string, listener: (event: { matches: boolean }) => void) => {
      if (!listeners.has(query)) listeners.set(query, new Set());
      listeners.get(query)!.add(listener);
    },
    get matches() {
      return matches(query);
    },
    media: query,
    removeEventListener: (_: string, listener: (event: { matches: boolean }) => void) => {
      listeners.get(query)?.delete(listener);
    },
  })) as unknown as typeof window.matchMedia;
}
