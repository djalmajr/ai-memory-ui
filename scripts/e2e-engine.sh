#!/bin/sh
# Harness do engine real para a suíte E2E da CLI e2e.
#
#   scripts/e2e-engine.sh up     # sobe o engine (ghcr.io/djalmajr/ai-memory, amd64)
#   scripts/e2e-engine.sh seed   # cria usuários/projetos/página e grava as
#                                # credenciais em .tmp/e2e-engine/credentials.json (600)
#   scripts/e2e-engine.sh down   # derruba o container (mantém o volume de dados)
#
# Porta própria (49410 por padrão, AIMUI_E2E_PORT para trocar) — nunca a
# 49390 do engine local. Segredos gerados ficam só em .tmp/ (ignorado).
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
COMPOSE_FILE="$ROOT_DIR/scripts/e2e-engine/compose.yml"
STATE_DIR="${AIMUI_E2E_STATE_DIR:-$ROOT_DIR/.tmp/e2e-engine}"
export AIMUI_E2E_SECRETS="$STATE_DIR/secrets.env"
export AIMUI_E2E_PORT="${AIMUI_E2E_PORT:-49410}"
BASE_URL="http://127.0.0.1:$AIMUI_E2E_PORT"

compose() {
  AIMUI_E2E_DIST_HOST="${AIMUI_E2E_DIST_HOST:-$ROOT_DIR/.tmp/e2e-dist}" \
    docker compose -p aimui-e2e -f "$COMPOSE_FILE" "$@"
}

ensure_secrets() {
  mkdir -p "$STATE_DIR"
  chmod 700 "$STATE_DIR" || true
  if [ ! -f "$AIMUI_E2E_SECRETS" ]; then
    umask 077
    {
      printf 'AI_MEMORY_AUTH_TOKEN=%s\n' "$(openssl rand -hex 32)"
      printf 'AI_MEMORY_AUTH__TOKEN_PEPPER=%s\n' "$(openssl rand -hex 32)"
    } > "$AIMUI_E2E_SECRETS"
    chmod 600 "$AIMUI_E2E_SECRETS"
  fi
}

wait_ready() {
  i=0
  while [ $i -lt 90 ]; do
    if curl -fsS -o /dev/null "$BASE_URL/web/" 2>/dev/null; then
      return 0
    fi
    i=$((i + 1))
    sleep 2
  done
  echo "e2e-engine: engine não respondeu em $BASE_URL/web/" >&2
  compose logs --tail 50 >&2 || true
  return 1
}

case "${1:-}" in
  up)
    ensure_secrets
    # A SPA vai para um diretório próprio e ignorado (.tmp/e2e-dist): o
    # dist/ do worktree pode estar montado no engine local de outra porta.
    # No CI, AIMUI_E2E_DIST aponta para o dist/ do `npm run build`.
    if [ -n "${AIMUI_E2E_DIST:-}" ]; then
      export AIMUI_E2E_DIST_HOST="$AIMUI_E2E_DIST"
    else
      export AIMUI_E2E_DIST_HOST="$ROOT_DIR/.tmp/e2e-dist"
      if [ ! -f "$AIMUI_E2E_DIST_HOST/index.html" ]; then
        (cd "$ROOT_DIR" && npm run i18n >/dev/null && npx tsr generate >/dev/null && npx tsc -b && npx vite build --outDir .tmp/e2e-dist --emptyOutDir >/dev/null)
      fi
    fi
    compose up -d
    wait_ready
    echo "e2e-engine: pronto em $BASE_URL (SPA em $BASE_URL/web/)"
    ;;
  seed)
    ensure_secrets
    wait_ready
    AIMUI_E2E_PORT="$AIMUI_E2E_PORT" AIMUI_E2E_STATE_DIR="$STATE_DIR" \
      python3 "$ROOT_DIR/scripts/e2e-engine/seed.py"
    ;;
  down)
    compose down
    ;;
  *)
    echo "uso: $0 up|seed|down" >&2
    exit 2
    ;;
esac
