#!/bin/sh
# Tira o binário do motor da imagem fixada em scripts/e2e-engine/compose.yml e o
# deixa em .tmp/engine/ai-memory. O harness o usa com AIMUI_E2E_ENGINE_BIN: só
# assim o assistente sobe, com o modelo de mentira.
set -eu

cd "$(dirname -- "$0")/.."
image=$(sed -nE 's/^ +image: (ghcr\.io\/djalmajr\/ai-memory@sha256:[0-9a-f]{64})$/\1/p' scripts/e2e-engine/compose.yml)
test -n "$image"
mkdir -p .tmp/engine
container=$(docker create "$image")
docker cp "$container:/usr/local/bin/ai-memory" .tmp/engine/ai-memory
docker rm "$container" > /dev/null
.tmp/engine/ai-memory --version
