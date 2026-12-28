#!/bin/sh
# Fonte `tear` da cobertura medida: build medido na pasta que o Tear
# espera (`.tmp/tear/spa-dist`, não o `dist` publicado) e as corridas
# curtas de `npm run test:tear:short`. O hook é carregado por NODE_OPTIONS
# e por BUN_OPTIONS (preload), como manda o template da skill; ele escreve
# os contadores e as telas visitadas em $COVERAGE_DIR, que o coverage.mjs
# define antes de chamar este script.
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT_DIR"

export NODE_OPTIONS="--import=$ROOT_DIR/tools/coverage/browser-hook.mjs"
export BUN_OPTIONS='"--preload='"$ROOT_DIR"'/tools/coverage/browser-hook.mjs"'
export COVERAGE_SCREENS=screen
# O Tear troca parte do ambiente dos processos que abre; estas passam como estão.
export TEAR_PASSTHROUGH_ENV=BUN_OPTIONS,NODE_OPTIONS,COVERAGE_DIR,COVERAGE_SCREENS

TEAR_NO_BUILD_CACHE=1 NODE_ENV=development VITE_FIXTURES=1 \
  npx vite build --mode development \
  --outDir .tmp/tear/spa-dist --emptyOutDir

TEAR_NO_BUILD_CACHE=1 NODE_ENV=development VITE_FIXTURES=1 TEAR_CALL_TIMEOUT_MS=60000 \
  npx tear test src/screens/compact-job.tear.tsx src/screens/access.tear.tsx \
  src/screens/my-sessions.tear.tsx src/components/assistant.tear.tsx \
  src/components/data-grid.system.ts --runs 20 --jobs 2

TEAR_CALL_TIMEOUT_MS=60000 \
  npx tear test src/lib/assistant-thread.tear.ts src/lib/assistant-feedback.tear.ts \
  --conditions browser --runs 20 --jobs 2
