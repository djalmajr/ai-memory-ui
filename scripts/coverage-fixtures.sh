#!/bin/sh
# Fonte `fixtures` da cobertura medida: as duas configs de fixtures da CLI
# e2e, sem engine. Com $COVERAGE_DIR (o coverage.mjs o define antes de chamar
# este script), o `vite.config.ts` instrumenta a página do servidor dev. O hook escreve
# os contadores e as telas visitadas em $COVERAGE_DIR.
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT_DIR"

export NODE_OPTIONS="--import=$ROOT_DIR/tools/coverage/browser-hook.mjs"
export COVERAGE_SCREENS=screen

a=0
npx e2e run --config e2e.fixtures.config.ts || a=$?
b=0
npx e2e run --config e2e.graph.config.ts || b=$?
if [ "$a" -gt "$b" ]; then exit "$a"; fi
exit "$b"
