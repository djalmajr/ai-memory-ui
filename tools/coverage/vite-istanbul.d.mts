import type { Plugin } from "vite";

// Declaração do plugin verbatim em `vite-istanbul.mjs` (skill qa-workflow),
// para o `tsc -b` do `vite.config.ts` resolver o import sem editar o
// arquivo da skill. O plugin de cobertura é opcional: só entra quando
// $COVERAGE_DIR está definido.
export function countCoverage(options?: {
  root?: string;
  files?: RegExp;
  ignore?: RegExp;
}): Plugin;
