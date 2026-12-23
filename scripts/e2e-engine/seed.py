#!/usr/bin/env python3
"""Semeia o engine de E2E recém-subido pelo harness.

Cria um root e usuárias comuns com `ai-memory user add-human --json` (dentro
do container do engine, com o bearer de root), troca as senhas pela API
(`POST /auth/login`, `POST /auth/password` com CSRF `ai_memory_csrf` +
`X-CSRF-Token`), cria o projeto/página com `ai-memory write-page` e grava as
credenciais geradas num arquivo ignorado (modo 600) que os testes leem.

Idempotente: rodar de novo reseta as senhas temporárias (via
`user reset-password`) e troca de novo, apaga as sessões semeadas
anteriores da usuária comum (`cwd` `/tmp/e2e-sess-*`,
`/tmp/e2e-scope-sess-*` e `/tmp/e2e-handoff-sess-*`, via
`/management/v1/sessions` + purge) e revoga as chaves de hook antigas,
então cada suíte pode partir de um seed fresco sem acumular sessões.
Com `AIMUI_E2E_ENGINE_BIN` (binário local) usa a CLI desse binário e cria também
o membro somente leitura e a conta comum do engine sem provedor.
Nenhuma credencial é impressa; só contagens e nomes de usuário.
"""

import hashlib
import http.cookiejar
import json
import os
import secrets
import subprocess
import time
import uuid
import sys
import urllib.request
import urllib.error

PORT = os.environ.get("AIMUI_E2E_PORT", "49410")
STATE_DIR = os.environ.get("AIMUI_E2E_STATE_DIR", "")
BASE = f"http://127.0.0.1:{PORT}"
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
COMPOSE_FILE = os.path.join(ROOT_DIR, "scripts/e2e-engine/compose.yml")
WORKSPACE = "e2e-ws"
PROJECT = "e2e-proj"
OTHER_PROJECT = "e2e-other"
READONLY_PROJECT = "e2e-readonly"
READER = "e2e-reader"


def compose_project() -> str:
    """Projeto compose desta árvore: hash curto do ROOT_DIR, igual ao
    `scripts/e2e-engine.sh` (que passa AIMUI_E2E_PROJECT explicitamente)."""
    explicit = os.environ.get("AIMUI_E2E_PROJECT")
    if explicit:
        return explicit
    digest = hashlib.sha256(ROOT_DIR.encode()).hexdigest()[:12]
    return f"aimui-e2e-{digest}"


def load_root_token() -> str:
    path = os.path.join(STATE_DIR, "secrets.env")
    with open(path, encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if line.startswith("AI_MEMORY_AUTH_TOKEN="):
                return line.split("=", 1)[1].strip()
    raise SystemExit(f"AI_MEMORY_AUTH_TOKEN não encontrado em {path}")


ROOT_TOKEN = load_root_token()


# Binário local do engine (AIMUI_E2E_ENGINE_BIN); vazio = container Docker.
ENGINE_BIN = os.environ.get("AIMUI_E2E_ENGINE_BIN", "")


def engine_cli(args, stdin_text=None, base=BASE):
    """Roda a CLI do engine contra o próprio engine: a do container, ou a do
    binário local quando AIMUI_E2E_ENGINE_BIN está definido."""
    env = dict(os.environ)
    env["AI_MEMORY_AUTH_TOKEN"] = ROOT_TOKEN
    if ENGINE_BIN:
        env["AI_MEMORY_SERVER_URL"] = base
        env["AI_MEMORY_DATA_DIR"] = os.path.join(STATE_DIR, "cli")
        # cwd fora da árvore do projeto: o `.ai-memory.toml` dela aponta outro escopo.
        return subprocess.run(
            [ENGINE_BIN, *args], input=stdin_text, capture_output=True, text=True,
            env=env, timeout=120, cwd=STATE_DIR,
        )
    env["AI_MEMORY_SERVER_URL"] = "http://127.0.0.1:49374"
    cmd = [
        "docker", "compose", "-p", compose_project(), "-f", COMPOSE_FILE,
        "exec", "-T", "engine", "ai-memory", *args,
    ]
    return subprocess.run(
        cmd, input=stdin_text, capture_output=True, text=True, env=env, timeout=120,
    )


def extract_temp_password(stdout: str) -> str:
    start = stdout.find("{")
    end = stdout.rfind("}")
    if start < 0 or end < start:
        raise ValueError("sem JSON na saída da CLI")
    payload = json.loads(stdout[start : end + 1])
    pw = payload.get("temporary_password")
    if not pw:
        raise ValueError("temporary_password ausente na saída da CLI")
    return pw


def ensure_user(username: str, role: str, base: str = BASE) -> str:
    """Cria o usuário (ou reseta a senha temporária se já existir)."""
    created = engine_cli(
        ["user", "add-human", "--username", username, "--role", role, "--json"],
        base=base,
    )
    if created.returncode == 0:
        return extract_temp_password(created.stdout)
    reset = engine_cli(
        ["user", "reset-password", username, "--yes", "--json"],
        base=base,
    )
    if reset.returncode == 0:
        return extract_temp_password(reset.stdout)
    # Último recurso: mesmo endpoint que a CLI usa, com o bearer de root.
    req = urllib.request.Request(
        f"{base}/admin/human-users",
        data=json.dumps({"username": username, "role": role}).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {ROOT_TOKEN}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return json.loads(resp.read())["temporary_password"]
    except urllib.error.HTTPError as exc:
        body = exc.read().decode(errors="replace")
        raise SystemExit(
            f"seed: não consegui criar/reseta {username} (CLI e API falharam): {exc.code} {body[:200]}"
        ) from exc


class Session:
    def __init__(self, base=BASE):
        self.base = base
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar)
        )

    def request(self, method, path, body=None, extra_headers=None):
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if method != "GET":
            csrf = self.cookie("ai_memory_csrf")
            if csrf:
                headers["X-CSRF-Token"] = csrf
        if extra_headers:
            headers.update(extra_headers)
        req = urllib.request.Request(
            f"{self.base}{path}",
            data=json.dumps(body).encode() if body is not None else None,
            headers=headers,
            method=method,
        )
        with self.opener.open(req, timeout=30) as resp:
            raw = resp.read().decode()
            return json.loads(raw) if raw.strip() else {}

    def cookie(self, name):
        for c in self.jar:
            if c.name == name:
                return c.value
        return None


def login(username: str, password: str, base: str = BASE) -> Session:
    s = Session(base)
    s.request("POST", "/auth/login", {"username": username, "password": password})
    return s


def change_password(session: Session, current: str, new: str) -> None:
    session.request(
        "POST",
        "/auth/password",
        {
            "current_password": current,
            "new_password": new,
            "new_password_confirmation": new,
        },
    )


def new_password() -> str:
    return secrets.token_urlsafe(24) + "Aa1!"


def purge_seeded_sessions(session: Session) -> int:
    """Apaga as sessões de seeds anteriores da usuária comum nos dois
    projetos semeados (cwd `/tmp/e2e-sess-*`, `/tmp/e2e-scope-sess-*` e
    `/tmp/e2e-handoff-sess-*`, via API de management). Devolve quantas foram
    apagadas; nenhuma credencial é impressa."""
    removed = 0
    for project in (PROJECT, OTHER_PROJECT):
        ids = []
        offset = 0
        try:
            while True:
                page = session.request(
                    "GET",
                    f"/management/v1/sessions?workspace={WORKSPACE}&project={project}&offset={offset}",
                )
                rows = page.get("sessions", [])
                if not rows:
                    break
                ids.extend(
                    s["session_id"]
                    for s in rows
                    if str(s.get("cwd") or "").startswith(
                        (
                            "/tmp/e2e-sess-",
                            "/tmp/e2e-scope-sess-",
                            "/tmp/e2e-handoff-sess-",
                        )
                    )
                )
                offset += len(rows)
                if len(rows) < page.get("page_size", len(rows)):
                    break
        except urllib.error.HTTPError as exc:
            # Projeto ainda inexistente neste volume (404 de escopo): nada
            # semeado para apagar nele.
            if exc.code != 404:
                raise
            continue
        for session_id in ids:
            session.request(
                "POST",
                f"/management/v1/sessions/{urllib.request.quote(session_id, safe='')}/purge",
                {"workspace": WORKSPACE, "project": project, "confirm": True},
            )
            removed += 1
    return removed


def find_hook_session(token: str, project: str, session_id: str) -> dict | None:
    """Linha da sessão na lista paginada `GET /api/v1/.../sessions
    ?include_open=true` (mesmo endpoint que a UI usa; campos confirmados por
    sonda: `session_id`, `cwd`, `ended_at`, `observation_count`, …), ou
    `None` quando a sessão ainda não existe na lista."""
    limit = 100
    offset = 0
    while True:
        req = urllib.request.Request(
            f"{BASE}/api/v1/workspaces/{WORKSPACE}/projects/{urllib.request.quote(project)}"
            f"/sessions?include_open=true&limit={limit}&offset={offset}",
            headers={"Authorization": f"Bearer {token}"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                rows = json.loads(resp.read() or b"{}").get("sessions", [])
        except (urllib.error.URLError, ValueError) as exc:
            raise SystemExit(f"seed: consulta de sessões falhou: {exc}") from exc
        for row in rows:
            if row.get("session_id") == session_id:
                return row
        if len(rows) < limit:
            return None
        offset += limit


def post_hook(token: str, project: str, cwd: str, event: str, payload: dict) -> None:
    qs = (
        f"agent=claude-code&cwd={urllib.request.quote(cwd)}"
        f"&workspace={WORKSPACE}&project={urllib.request.quote(project)}"
    )
    req = urllib.request.Request(
        f"{BASE}/hook?event={event}&{qs}",
        data=json.dumps(payload).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
            "X-AI-Memory-Client": "hook-sh",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()


def create_hook_session(
    token: str,
    project: str,
    cwd: str,
    prompt: str,
    timeout: float = 60.0,
    interval: float = 0.5,
) -> dict:
    """Cria uma sessão encerrada via hook com a chave da usuária comum.

    Determinística apesar da fila assíncrona de hooks do engine (`POST
    /hook` responde `202 queued` e um `session-end` processado antes da
    sessão existir é ignorado — `ignoring missing SessionEnd`): antes do
    `session-end` espera a sessão aparecer na lista (`include_open=true`,
    mesmo endpoint da UI — `src/lib/scope-api.ts:46-52,212`); depois espera
    o `ended_at` ser preenchido e reenvia o `session-end` se ela continuar
    aberta. Só retorna com a sessão existente e encerrada; timeout gera erro
    claro.
    """
    session_id = str(uuid.uuid4())
    post_hook(token, project, cwd, "session-start", {
        "session_id": session_id, "cwd": cwd, "source": "startup", "transcript_path": "",
    })
    post_hook(token, project, cwd, "user-prompt", {
        "session_id": session_id, "cwd": cwd, "prompt": prompt, "transcript_path": "",
    })

    deadline = time.monotonic() + timeout
    while True:
        if find_hook_session(token, project, session_id) is not None:
            break
        if time.monotonic() >= deadline:
            raise SystemExit(
                f"seed: a sessão {session_id} ({cwd}) não apareceu na lista de "
                f"sessões em {timeout:.0f}s (fila de hooks do engine)"
            )
        time.sleep(interval)

    post_hook(token, project, cwd, "session-end", {
        "session_id": session_id, "cwd": cwd, "reason": "clear", "transcript_path": "",
    })

    deadline = time.monotonic() + timeout
    last_sent = time.monotonic()
    while True:
        row = find_hook_session(token, project, session_id)
        if row is not None and row.get("ended_at"):
            return {"id": session_id, "cwd": cwd, "prompt": prompt}
        now = time.monotonic()
        if now >= deadline:
            raise SystemExit(
                f"seed: a sessão {session_id} ({cwd}) não encerrou em "
                f"{timeout:.0f}s (ended_at vazio; a fila de hooks do engine "
                f"pode ter ignorado o session-end)"
            )
        if row is not None and now - last_sent >= 3.0:
            post_hook(token, project, cwd, "session-end", {
                "session_id": session_id, "cwd": cwd, "reason": "clear", "transcript_path": "",
            })
            last_sent = now
        time.sleep(interval)


def wait_seeded_handoff(run_id: str, timeout: float = 60.0, interval: float = 2.0) -> dict:
    """Aguarda o motor criar o handoff aberto da sessão EXCLUSIVA do fixture
    de handoffs (`/tmp/e2e-handoff-sess-<run_id>`).

    O engine cria um handoff aberto quando uma sessão com prompt encerra
    (efeito assíncrono do session-end). A jornada `scope-handoffs-empty-filter`
    afirma esse handoff como pré-condição, e ele precisa ser de uma sessão que
    nenhum outro teste apaga — o teste antigo `my-sessions-filter-and-delete`
    apaga uma das sessões semeadas `/tmp/e2e-sess-*` (e o purge junto),
    levando o handoff dela. Por isso o seed cria uma sessão dedicada a este
    fixture e espera pelo handoff DAQUELA sessão, não de qualquer uma; falha
    com mensagem clara se o handoff não vier.
    """
    expected_cwd = f"/tmp/e2e-handoff-sess-{run_id}"
    deadline = time.monotonic() + timeout
    while True:
        req = urllib.request.Request(
            f"{BASE}/api/v1/workspaces/{WORKSPACE}/projects/{PROJECT}"
            "/handoffs?all_owners=true&state=open&limit=50",
            headers={"Authorization": f"Bearer {ROOT_TOKEN}"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                handoffs = json.loads(resp.read()).get("handoffs", [])
        except (urllib.error.URLError, ValueError) as exc:
            raise SystemExit(f"seed: consulta de handoffs falhou: {exc}") from exc
        for handoff in handoffs:
            if handoff.get("cwd") == expected_cwd:
                print(
                    "seed: handoff aberto da sessão exclusiva do fixture "
                    f"de handoffs garantido ({handoff.get('id', '')[:8]}…)"
                )
                return handoff
        if time.monotonic() >= deadline:
            raise SystemExit(
                f"seed: o motor não criou handoff aberto da sessão exclusiva "
                f"do fixture de handoffs ({expected_cwd}) em {timeout:.0f}s"
            )
        time.sleep(interval)


def write_page(workspace: str, project: str, path: str, body: str) -> None:
    """Escreve (ou sobrescreve) uma página via CLI do container; cai para o
    POST /admin/write-page com o bearer de root. Idempotente."""
    written = engine_cli(
        [
            "write-page", "--workspace", workspace, "--project", project,
            "--path", path, "--body", "-",
        ],
        stdin_text=body,
    )
    if written.returncode == 0:
        return
    req = urllib.request.Request(
        f"{BASE}/admin/write-page",
        data=json.dumps(
            {
                "workspace": workspace,
                "project": project,
                "path": path,
                "body": body,
                "tier": "semantic",
                "tags": [],
                "pinned": False,
            }
        ).encode(),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {ROOT_TOKEN}",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        resp.read()


def seed_reader() -> str:
    """Membro somente leitura: `e2e-reader` lê o projeto restrito
    READONLY_PROJECT e não escreve nele (`project access` + `user grant` da CLI
    do engine)."""
    write_page(
        WORKSPACE,
        READONLY_PROJECT,
        "decisions/limite-de-desconto.md",
        "# Limite de desconto\n\nO desconto máximo sem aprovação é de 7%.\n",
    )
    temp = ensure_user(READER, "user")
    final = new_password()
    change_password(login(READER, temp), temp, final)
    scope = ["--workspace", WORKSPACE, "--project", READONLY_PROJECT]
    for args in (
        ["project", "access", *scope, "--mode", "restricted"],
        ["user", "grant", *scope, "--user", READER, "--level", "read"],
    ):
        done = engine_cli(args)
        if done.returncode != 0:
            raise SystemExit(f"seed: `{' '.join(args[:2])}` falhou: {done.stderr[-300:]}")
    return final


def seed_plain(common_password: str) -> str:
    """A usuária comum, com a mesma senha, no engine sem provedor de modelo."""
    base = f"http://127.0.0.1:{os.environ['AIMUI_E2E_PLAIN_PORT']}"
    # Com contas e sem root, o engine se recusa a subir de novo.
    ensure_user("e2e-root", "root", base)
    temp = ensure_user("e2e-common", "user", base)
    change_password(login("e2e-common", temp, base), temp, common_password)
    return f"{base}/web"


def main() -> None:
    creds = {
        "baseUrl": f"{BASE}/web",
        "workspace": WORKSPACE,
        "project": PROJECT,
        "otherProject": OTHER_PROJECT,
        "users": {},
    }

    # Raiz + comuns: senha temporária da CLI, trocada pela API (exceto a
    # usuária de primeiro login, que fica com a temporária para a jornada 3).
    plan = [
        ("root", "e2e-root", "root", True),
        ("common", "e2e-common", "user", True),
        ("pwchange", "e2e-pwchange", "user", True),
        ("firstlogin", "e2e-firstlogin", "user", False),
    ]
    finals = {}
    for key, username, role, change in plan:
        temp = ensure_user(username, role)
        if change:
            final = new_password()
            session = login(username, temp)
            change_password(session, temp, final)
        else:
            final = temp
        finals[key] = final
        creds["users"][key] = {"username": username, "password": final}
        print(f"seed: usuário {key} ({username}) pronto")

    # Chave de API da usuária comum, para a fixture de sessões criar sessões
    # via hook atribuídas a ela (a chave usada nos hooks atribui a sessão).
    session = login(creds["users"]["common"]["username"], finals["common"])
    # Limpa chaves ativas de seeds/testes anteriores (limite de 20 ativas por
    # usuário): sem isto, re-rodar a suíte no mesmo volume quebra na criação.
    existing = session.request("GET", "/management/v1/credentials").get("credentials", [])
    for cred in existing:
        if cred.get("revoked_at") is None:
            session.request("POST", f"/management/v1/credentials/{cred['id']}/revoke", {})
    created = session.request(
        "POST", "/management/v1/credentials", {"label": "e2e-seed-hook"}
    )
    creds["users"]["common"]["apiKey"] = created["token"]
    print("seed: chave de hook da usuária comum criada")

    # Limpa as sessões semeadas por corridas anteriores antes de criar as
    # novas: sem isto cada seed acumulava duas sessões a mais no projeto.
    removed = purge_seeded_sessions(session)
    print(f"seed: {removed} sessões semeadas anteriores apagadas")

    # Duas sessões da usuária comum no projeto semeado, via hook com a chave
    # dela: a posse da sessão vem da chave usada nos hooks (per_actor).
    run_id = secrets.token_hex(4)
    creds["sessions"] = []
    for suffix in ("a", "b"):
        cwd = f"/tmp/e2e-sess-{suffix}-{run_id}"
        prompt = f"Observação semeada sessão {suffix} {run_id}"
        creds["sessions"].append(
            create_hook_session(created["token"], PROJECT, cwd, prompt)
        )
    # Uma sessão num segundo projeto, para o teste do filtro por projeto
    # poder afirmar ausência (não só presença) fora do filtro escolhido.
    other_cwd = f"/tmp/e2e-sess-other-{run_id}"
    creds["otherSession"] = create_hook_session(
        created["token"],
        OTHER_PROJECT,
        other_cwd,
        f"Observação semeada outro projeto {run_id}",
    )
    # Sessão EXCLUSIVA do fixture de handoffs: a jornada
    # scope-handoffs-empty-filter precisa de um handoff aberto que nenhum
    # outro teste apaga (my-sessions apaga uma das sessões /tmp/e2e-sess-*).
    # O cwd não casa com o filtro de apagamento de my-sessions e é purgado
    # pelo próximo seed junto das outras sessões semeadas.
    handoff_cwd = f"/tmp/e2e-handoff-sess-{run_id}"
    creds["handoffSession"] = create_hook_session(
        created["token"],
        PROJECT,
        handoff_cwd,
        f"Observação semeada handoff {run_id}",
    )
    print("seed: sessões de hook da usuária comum criadas (a/b/other + exclusiva do handoff)")

    # Garante a pré-condição da jornada scope-handoffs-empty-filter: o motor
    # cria o handoff aberto ao encerrar a sessão exclusiva do fixture; sem a
    # espera, o fixture chega na suíte por timing (intermitente).
    wait_seeded_handoff(run_id)

    # Projeto e página semeados com a CLI (POST /admin/write-page no server).
    body = (
        "# Página semeada do E2E\n\n"
        "Página criada pelo seed da suíte determinística.\n"
    )
    written = engine_cli(
        [
            "write-page", "--workspace", WORKSPACE, "--project", PROJECT,
            "--path", "notes/e2e-seed.md", "--body", "-",
        ],
        stdin_text=body,
    )
    if written.returncode != 0:
        req = urllib.request.Request(
            f"{BASE}/admin/write-page",
            data=json.dumps(
                {
                    "workspace": WORKSPACE,
                    "project": PROJECT,
                    "path": "notes/e2e-seed.md",
                    "body": body,
                    "tier": "semantic",
                    "tags": [],
                    "pinned": False,
                }
            ).encode(),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {ROOT_TOKEN}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=30) as resp:
            resp.read()
    print(f"seed: projeto {WORKSPACE}/{PROJECT} e página notes/e2e-seed.md prontos")

    # Ligação entre projetos para o Grafo: a página-fonte (em PROJECT) aponta
    # para uma página em OTHER_PROJECT via [[project:path.md]]. O seed é
    # idempotente: write-page sobrescreve, sem acumular commits de ligação.
    write_page(
        WORKSPACE,
        OTHER_PROJECT,
        "notes/e2e-link-target.md",
        "# Alvo da ligação\n\nAlvo semeado da ligação entre projetos.\n",
    )
    write_page(
        WORKSPACE,
        PROJECT,
        "notes/e2e-link.md",
        "# Ligação entre projetos\n\n"
        f"Página de ligação do seed: [[{OTHER_PROJECT}:notes/e2e-link-target.md]].\n",
    )
    print("seed: páginas de ligação entre projetos prontas (grafo)")

    # Só com o binário local: a imagem publicada não tem o assistente atual nem
    # as concessões por projeto, e o seed do container fica como era.
    if ENGINE_BIN:
        creds["readonlyProject"] = READONLY_PROJECT
        creds["users"]["reader"] = {"username": READER, "password": seed_reader()}
        creds["assistant"] = {
            "stubUrl": f"http://127.0.0.1:{os.environ['AIMUI_E2E_STUB_PORT']}",
            "plainUrl": seed_plain(finals["common"]),
        }
        print("seed: membro somente leitura e engine sem provedor prontos")

    out = os.path.join(STATE_DIR, "credentials.json")
    os.makedirs(STATE_DIR, exist_ok=True)
    fd = os.open(out, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as fh:
        json.dump(creds, fh, indent=2)
    os.chmod(out, 0o600)
    print(f"seed: credenciais em {out} (modo 600)")


if __name__ == "__main__":
    main()
