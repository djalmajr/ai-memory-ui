#!/bin/sh
# Harness do engine real para a suíte E2E da CLI e2e.
#
#   scripts/e2e-engine.sh up     # sobe o engine (ghcr.io/djalmajr/ai-memory, amd64)
#   scripts/e2e-engine.sh seed   # cria usuários/projetos/página e grava as
#                                # credenciais em .tmp/e2e-engine/credentials.json (600)
#   scripts/e2e-engine.sh down   # derruba o container (mantém o volume de dados)
#   scripts/e2e-engine.sh down -v | reset
#                                # reset total: derruba e remove o volume
#                                # (apaga usuários, sessões e chaves semeadas
#                                # desta árvore; os segredos em .tmp/ ficam e
#                                # são reutilizados no próximo `up`)
#
# Porta própria (49410 por padrão, AIMUI_E2E_PORT para trocar) — nunca a
# 49390 do engine local. Segredos gerados ficam só em .tmp/ (ignorado).
#
# Isolamento por árvore: o projeto compose (e portanto o volume `data`)
# deriva de um hash curto do diretório raiz desta árvore, para duas
# worktrees não dividirem o volume com segredos (token_pepper) distintos.
# AIMUI_E2E_PROJECT força outro nome; o `seed.py` recebe o mesmo valor.
set -eu

ROOT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
COMPOSE_FILE="$ROOT_DIR/scripts/e2e-engine/compose.yml"
STATE_DIR="${AIMUI_E2E_STATE_DIR:-$ROOT_DIR/.tmp/e2e-engine}"
export AIMUI_E2E_SECRETS="$STATE_DIR/secrets.env"
export AIMUI_E2E_PORT="${AIMUI_E2E_PORT:-49410}"
BASE_URL="http://127.0.0.1:$AIMUI_E2E_PORT"
if [ -z "${AIMUI_E2E_PROJECT:-}" ]; then
  AIMUI_E2E_PROJECT="aimui-e2e-$(printf %s "$ROOT_DIR" | python3 -c 'import hashlib, sys; print(hashlib.sha256(sys.stdin.buffer.read()).hexdigest()[:12])')"
fi
export AIMUI_E2E_PROJECT

compose() {
  AIMUI_E2E_DIST_HOST="${AIMUI_E2E_DIST_HOST:-$ROOT_DIR/.tmp/e2e-dist}" \
    docker compose -p "$AIMUI_E2E_PROJECT" -f "$COMPOSE_FILE" "$@"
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
    # AIMUI_E2E_DIST aponta para um dist já construído (por exemplo o dist/ do
    # `npm run build`), sem rebuild.
    if [ -n "${AIMUI_E2E_DIST:-}" ]; then
      export AIMUI_E2E_DIST_HOST="$AIMUI_E2E_DIST"
    else
      export AIMUI_E2E_DIST_HOST="$ROOT_DIR/.tmp/e2e-dist"
      # Reconstrói quando o dist não existe ou qualquer fonte é mais nova
      # que ele — reusar uma SPA velha testa código que não está na árvore.
      needs_build=0
      if [ ! -f "$AIMUI_E2E_DIST_HOST/index.html" ]; then
        needs_build=1
      elif [ -n "$(find "$ROOT_DIR/src" "$ROOT_DIR/messages" "$ROOT_DIR/index.html" -newer "$AIMUI_E2E_DIST_HOST/index.html" -print 2>/dev/null | head -n 1)" ]; then
        needs_build=1
      fi
      if [ "$needs_build" = 1 ]; then
        (cd "$ROOT_DIR" && npm run i18n >/dev/null && npx tsr generate >/dev/null && npx tsc -b && npx vite build --outDir .tmp/e2e-dist --emptyOutDir >/dev/null)
      fi
    fi
    compose up -d
    wait_ready
    # O engine lê o shell da SPA uma vez, na subida: com o container já no ar,
    # um dist reconstruído deixa o index servido apontando para assets que o
    # build apagou. Se o bundle servido não for o do dist, reinicia o engine.
    want=$(grep -oE 'index-[A-Za-z0-9_-]+\.js' "$AIMUI_E2E_DIST_HOST/index.html" | head -n 1)
    served=$(curl -fsS "$BASE_URL/web/" 2>/dev/null | grep -oE 'index-[A-Za-z0-9_-]+\.js' | head -n 1)
    if [ -n "$want" ] && [ "$served" != "$want" ]; then
      echo "e2e-engine: SPA servida ($served) difere do dist ($want); reiniciando o engine" >&2
      compose restart
      wait_ready
      served=$(curl -fsS "$BASE_URL/web/" 2>/dev/null | grep -oE 'index-[A-Za-z0-9_-]+\.js' | head -n 1)
      if [ "$served" != "$want" ]; then
        echo "e2e-engine: o engine ainda serve $served em vez de $want" >&2
        exit 1
      fi
    fi
    echo "e2e-engine: pronto em $BASE_URL (SPA em $BASE_URL/web/)"
    ;;
  seed)
    ensure_secrets
    wait_ready
    AIMUI_E2E_PORT="$AIMUI_E2E_PORT" AIMUI_E2E_STATE_DIR="$STATE_DIR" \
      AIMUI_E2E_PROJECT="$AIMUI_E2E_PROJECT" \
      python3 "$ROOT_DIR/scripts/e2e-engine/seed.py"
    ;;
  down)
    case "${2:-}" in
      -v | --volumes) compose down -v ;;
      "") compose down ;;
      *) echo "uso: $0 down [-v|--volumes]" >&2; exit 2 ;;
    esac
    ;;
  reset)
    compose down -v
    ;;
  *)
    echo "uso: $0 up|seed|down" >&2
    exit 2
    ;;
esac
