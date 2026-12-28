#!/bin/sh
# Fonte `e2e` da cobertura medida: build medido (nunca o `dist` publicado),
# engine real no harness, só Chromium. O hook escreve os contadores e as
# telas visitadas em $COVERAGE_DIR, que o coverage.mjs define antes de
# chamar este script. O seed fica em .tmp/ (ignorado) e só o run.json sai.
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT_DIR"

# Sem o binário, o motor sobe sem o assistente, as jornadas dele são puladas e o
# relatório sairia baixo sem dizer por quê.
: "${AIMUI_E2E_ENGINE_BIN:?rode antes scripts/engine-from-image.sh e aponte para .tmp/engine/ai-memory}"

npm run i18n >/dev/null
npx tsr generate >/dev/null
npx vite build --outDir .tmp/coverage-dist --emptyOutDir

export AIMUI_E2E_DIST="$ROOT_DIR/.tmp/coverage-dist"
export NODE_OPTIONS="--import=$ROOT_DIR/tools/coverage/browser-hook.mjs"
export COVERAGE_SCREENS=screen
BASE_URL=${AIMUI_E2E_BASE_URL:-http://127.0.0.1:49410/web}
export COVERAGE_ORIGIN=$(printf '%s' "$BASE_URL" | sed -E 's|^(https?://[^/]+).*|\1|')

trap 'npm run e2e:engine -- down >/dev/null 2>&1 || true' EXIT
npm run e2e:engine -- up
npm run e2e:engine -- seed

status=0
npx e2e run --target chromium || status=$?
exit "$status"
