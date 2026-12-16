#!/usr/bin/env python3
"""Sanitiza os relatórios de E2E antes do upload do artefato do CI.

Um teste que falha com o modal do segredo aberto grava a chave completa
(`aim_…`) nos textos de falha, e uma captura de tela do modal a mostraria
em imagem. Este passo, rodado antes do `upload-artifact`:

- redige `aim_[A-Za-z0-9_-]+` e as senhas/chaves literais do seed
  (`.tmp/e2e-engine/credentials.json`) nos arquivos de texto;
- remove capturas de tela e traces (zip) — imagem de texto nenhum
  redige com segurança;
- remove qualquer diretório `sessions/` (sessões salvas da CLI e2e).

Só imprime contagens, nunca um segredo. Sai com erro se o padrão
`aim_[A-Za-z0-9_-]{8,}` ainda aparecer num texto depois da redação.
Uso: sanitize-artifact.py [dir ...]   (default: .e2e test-results playwright-report)
"""

import json
import os
import re
import sys

TOKEN_RE = re.compile(r"aim_[A-Za-z0-9_-]+")
TOKEN_RE_LONG = re.compile(r"aim_[A-Za-z0-9_-]{8,}")
IMAGE_SUFFIXES = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"}
TEXT_SUFFIXES = {".txt", ".md", ".json", ".html", ".xml", ".log", ".yml", ".yaml", ""}


def seed_secrets(root: str) -> list[str]:
    """Senhas e chaves literais do seed, para redação por valor exato."""
    path = os.path.join(root, ".tmp/e2e-engine/credentials.json")
    values: list[str] = []
    try:
        with open(path, encoding="utf-8") as fh:
            payload = json.load(fh)
    except (OSError, ValueError):
        return values

    def walk(node):
        if isinstance(node, dict):
            for key, val in node.items():
                if key in ("password", "apiKey") and isinstance(val, str) and val:
                    values.append(val)
                walk(val)
        elif isinstance(node, list):
            for item in node:
                walk(item)

    walk(payload)
    return values


def main(argv: list[str]) -> int:
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    dirs = argv[1:] or [".e2e", "test-results", "playwright-report"]
    secrets = sorted(seed_secrets(root), key=len, reverse=True)

    redacted_files = 0
    removed_files = 0
    removed_dirs = 0
    remaining = 0

    for rel in dirs:
        base = rel if os.path.isabs(rel) else os.path.join(root, rel)
        if not os.path.isdir(base):
            continue
        for dirpath, dirnames, filenames in os.walk(base):
            if "sessions" in dirnames:
                sessions_dir = os.path.join(dirpath, "sessions")
                # Sessões salvas da CLI e2e: nunca sobem, nem vazias.
                import shutil

                shutil.rmtree(sessions_dir, ignore_errors=True)
                removed_dirs += 1
                dirnames.remove("sessions")
            for name in filenames:
                path = os.path.join(dirpath, name)
                suffix = os.path.splitext(name)[1].lower()
                if suffix in IMAGE_SUFFIXES or suffix == ".zip":
                    os.remove(path)
                    removed_files += 1
                    continue
                if suffix not in TEXT_SUFFIXES:
                    continue
                try:
                    with open(path, encoding="utf-8") as fh:
                        text = fh.read()
                except (UnicodeDecodeError, OSError):
                    continue
                new = TOKEN_RE.sub("aim_[redacted]", text)
                for secret in secrets:
                    if secret in new:
                        new = new.replace(secret, "[redacted]")
                if new != text:
                    redacted_files += 1
                    with open(path, "w", encoding="utf-8") as fh:
                        fh.write(new)
                remaining += len(TOKEN_RE_LONG.findall(new))

    print(
        f"sanitize-artifact: {redacted_files} textos redigidos, "
        f"{removed_files} imagens/traces removidos, "
        f"{removed_dirs} diretórios sessions/ removidos, "
        f"{remaining} ocorrências longas restantes"
    )
    return 1 if remaining else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
