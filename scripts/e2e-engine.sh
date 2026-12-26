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
# Binário local (AIMUI_E2E_ENGINE_BIN=<caminho do ai-memory>): em vez do
# container, o `up` sobe esse binário com o assistente e o ditado ligados,
# respondidos pelo serviço determinístico scripts/e2e-engine/stub.py (sem
# modelo e sem rede), e um segundo engine sem provedor, para a jornada do
# assistente indisponível. Portas: a do engine, +1 (stub) e +2 (sem provedor).
# Com AIMUI_E2E_LLM_BASE_URL, AIMUI_E2E_LLM_MODEL e AIMUI_E2E_LLM_API_KEY_FILE,
# quem responde é esse modelo, para a exploração (scripts/e2e-explore.mjs).
# `seed`, `down` e `reset` seguem o modo do último `up`. Os dados ficam em
# $STATE_DIR/bin/data-*; `down -v` apaga só essas pastas.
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

STUB_PORT=$((AIMUI_E2E_PORT + 1))
PLAIN_PORT=$((AIMUI_E2E_PORT + 2))
BIN_DIR="$STATE_DIR/bin"
# O modo do último `up` vale para os comandos seguintes.
if [ -z "${AIMUI_E2E_ENGINE_BIN:-}" ] && [ "${1:-}" != up ] && [ -f "$BIN_DIR/engine-bin" ]; then
  AIMUI_E2E_ENGINE_BIN=$(cat "$BIN_DIR/engine-bin")
fi
export AIMUI_E2E_ENGINE_BIN="${AIMUI_E2E_ENGINE_BIN:-}"

# Identidade de um processo: o PID pode ser reusado por outro programa. Idioma e
# fuso fixos: a data que o `ps` escreve muda com os do terminal.
identity() {
  LC_ALL=C TZ=UTC ps -p "$1" -o lstart=,comm= 2>/dev/null || true
}

# start_local <nome> <comando...>: sobe em segundo plano e grava PID e identidade.
start_local() {
  name=$1
  shift
  nohup "$@" >"$BIN_DIR/$name.log" 2>&1 &
  pid=$!
  sleep 1
  { echo "$pid"; identity "$pid"; } >"$BIN_DIR/$name.pid"
}

# Para só o que este script subiu, e só se o PID ainda for o mesmo processo.
stop_local() {
  for name in engine plain stub; do
    file="$BIN_DIR/$name.pid"
    [ -f "$file" ] || continue
    pid=$(sed -n 1p "$file")
    recorded=$(sed -n 2p "$file")
    if [ -n "$recorded" ] && [ "$(identity "$pid")" = "$recorded" ]; then
      kill "$pid"
      i=0
      while [ $i -lt 50 ] && [ "$(identity "$pid")" = "$recorded" ]; do
        i=$((i + 1))
        sleep 0.2
      done
      if [ "$(identity "$pid")" = "$recorded" ]; then
        echo "e2e-engine: $name ($pid) não parou" >&2
        exit 1
      fi
    elif [ -n "$(identity "$pid")" ]; then
      echo "e2e-engine: o PID $pid de $name agora é de outro processo; não encerrado" >&2
    fi
    rm -f "$file"
  done
}

# serve_local <nome> <porta> <com|sem assistente>. A SPA fica na raiz, como na
# imagem do container: é onde os caminhos dos testes (`/login`) a procuram.
serve_local() (
  # Apontam para o servidor real de quem trabalha aqui.
  unset AI_MEMORY_SERVER_URL AI_MEMORY_AUTH_TOKEN AI_MEMORY_CODEX_TOKEN
  unset AI_MEMORY_LLM_PROVIDER AI_MEMORY_LLM_MODEL AI_MEMORY_LLM_BASE_URL AI_MEMORY_LLM_API_KEY AI_MEMORY_LLM_API_KEY_FILE
  unset AI_MEMORY_TRANSCRIPTION_BASE_URL AI_MEMORY_TRANSCRIPTION_MODEL AI_MEMORY_TRANSCRIPTION_API_KEY
  set -a
  . "$AIMUI_E2E_SECRETS"
  AI_MEMORY_DATA_DIR="$BIN_DIR/data-$1"
  AI_MEMORY_ALLOWED_HOSTS="localhost,127.0.0.1,::1"
  AI_MEMORY_AUTH__ROOT_USERNAME=admin
  AI_MEMORY_AUTH__SECURE_COOKIE=false
  AI_MEMORY_ENABLE_SELF_SERVICE_KEYS=true
  AI_MEMORY_ENABLE_SESSION_MANAGEMENT=true
  AI_MEMORY_AUTO_SCOPE__MODE=per_actor
  AI_MEMORY_AUTO_IMPROVE__SCHEDULER__ENABLED=false
  AI_MEMORY_EMBEDDING_PROVIDER=none
  # O lint agendado grava `_lint/report.md` em todo projeto pouco depois da
  # subida: uma jornada não saberia se o relatório é dela.
  AI_MEMORY_MAINTENANCE__ENABLED=false
  # Um engine sem os casos do assistente ignora as duas. O limite do dia é do
  # servidor inteiro, e as jornadas erram de propósito mais de 50 vezes.
  AI_MEMORY_ASSISTANT_CASES__ENABLED=true
  AI_MEMORY_ASSISTANT_CASES__MAX_PER_DAY=1000
  if [ "$3" = com ]; then
    AI_MEMORY_LLM_PROVIDER=openai-compat
    AI_MEMORY_LLM_MODEL=stub
    AI_MEMORY_LLM_BASE_URL="http://127.0.0.1:$STUB_PORT/v1"
    AI_MEMORY_LLM_API_KEY=stub
    AI_MEMORY_LLM_REASONING_EFFORT=none
    # Uma resposta presa por um teste não pode deixar a pergunta seguinte na fila.
    AI_MEMORY_LLM_INTERACTIVE_MAX_IN_FLIGHT=8
    AI_MEMORY_TRANSCRIPTION_BASE_URL="http://127.0.0.1:$STUB_PORT/v1"
    AI_MEMORY_TRANSCRIPTION_MODEL=stub
    AI_MEMORY_TRANSCRIPTION_API_KEY=stub
    AI_MEMORY_TRANSCRIPTION_LANGUAGE=pt
    # Exploração com um modelo de verdade no lugar do stub.
    if [ -n "${AIMUI_E2E_LLM_BASE_URL:-}" ]; then
      unset AI_MEMORY_LLM_API_KEY
      AI_MEMORY_LLM_BASE_URL="$AIMUI_E2E_LLM_BASE_URL"
      AI_MEMORY_LLM_MODEL="$AIMUI_E2E_LLM_MODEL"
      AI_MEMORY_LLM_API_KEY_FILE="$AIMUI_E2E_LLM_API_KEY_FILE"
      AI_MEMORY_LLM_INTERACTIVE_MAX_IN_FLIGHT=1
    fi
  fi
  set +a
  mkdir -p "$AI_MEMORY_DATA_DIR"
  start_local "$1" "$AIMUI_E2E_ENGINE_BIN" serve --transport http --bind "127.0.0.1:$2" \
    --workspace e2e-ws --project e2e-proj --enable-web --web-ui-dir "$AIMUI_E2E_DIST_HOST" \
    --web-slug / --allow-insecure-human-auth
)

# O engine lê o shell da SPA na subida, então o `up` sempre o reinicia.
up_local() {
  [ -x "$AIMUI_E2E_ENGINE_BIN" ] || { echo "e2e-engine: $AIMUI_E2E_ENGINE_BIN não é executável" >&2; exit 1; }
  mkdir -p "$BIN_DIR"
  chmod 700 "$BIN_DIR"
  stop_local
  for port in "$AIMUI_E2E_PORT" "$STUB_PORT" "$PLAIN_PORT"; do
    if curl -s -o /dev/null "http://127.0.0.1:$port/"; then
      echo "e2e-engine: a porta $port já está em uso" >&2
      exit 1
    fi
  done
  printf '%s\n' "$AIMUI_E2E_ENGINE_BIN" >"$BIN_DIR/engine-bin"
  start_local stub python3 "$ROOT_DIR/scripts/e2e-engine/stub.py" "$STUB_PORT"
  serve_local engine "$AIMUI_E2E_PORT" com
  serve_local plain "$PLAIN_PORT" sem
  wait_ready "http://127.0.0.1:$PLAIN_PORT" plain
  wait_ready "$BASE_URL" engine
  curl -fsS -o /dev/null "http://127.0.0.1:$STUB_PORT/health"
}

# Apaga só a pasta de dados que o `up` criou.
wipe_local() {
  rm -rf "${BIN_DIR:?}/data-engine" "${BIN_DIR:?}/data-plain"
  rm -f "$BIN_DIR/engine-bin"
}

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
  url="${1:-$BASE_URL}"
  i=0
  while [ $i -lt 90 ]; do
    if curl -fsS -o /dev/null "$url/web/" 2>/dev/null; then
      return 0
    fi
    # Um processo local que caiu na subida não vai responder: mostra o motivo já.
    if [ -n "${2:-}" ] && [ -z "$(identity "$(sed -n 1p "$BIN_DIR/$2.pid")")" ]; then
      echo "e2e-engine: $2 parou na subida" >&2
      tail -n 5 "$BIN_DIR/$2.log" >&2
      return 1
    fi
    i=$((i + 1))
    sleep 2
  done
  echo "e2e-engine: engine não respondeu em $url/web/" >&2
  if [ -n "$AIMUI_E2E_ENGINE_BIN" ]; then
    tail -n 50 "$BIN_DIR"/*.log >&2 || true
  else
    compose logs --tail 50 >&2 || true
  fi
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
    if [ -n "$AIMUI_E2E_ENGINE_BIN" ]; then
      up_local
      echo "e2e-engine: pronto em $BASE_URL (binário local, assistente respondido pelo stub)"
      exit 0
    fi
    # De volta ao container: o binário local de um `up` anterior sai da porta.
    stop_local
    rm -f "$BIN_DIR/engine-bin"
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
      AIMUI_E2E_STUB_PORT="$STUB_PORT" AIMUI_E2E_PLAIN_PORT="$PLAIN_PORT" \
      python3 "$ROOT_DIR/scripts/e2e-engine/seed.py"
    ;;
  down)
    if [ -n "$AIMUI_E2E_ENGINE_BIN" ]; then
      stop_local
      case "${2:-}" in
        -v | --volumes) wipe_local ;;
        "") ;;
        *) echo "uso: $0 down [-v|--volumes]" >&2; exit 2 ;;
      esac
      exit 0
    fi
    case "${2:-}" in
      -v | --volumes) compose down -v ;;
      "") compose down ;;
      *) echo "uso: $0 down [-v|--volumes]" >&2; exit 2 ;;
    esac
    ;;
  reset)
    if [ -n "$AIMUI_E2E_ENGINE_BIN" ]; then
      stop_local
      wipe_local
      exit 0
    fi
    compose down -v
    ;;
  *)
    echo "uso: $0 up|seed|down" >&2
    exit 2
    ;;
esac
