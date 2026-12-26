#!/usr/bin/env python3
"""Serviço determinístico no lugar do modelo e da transcrição (só E2E).

Fala o que o engine espera de um provedor compatível com a OpenAI:

- `POST /v1/chat/completions` sem `stream`: o planejamento. O engine pede um
  JSON (`TurnStep`): uma ferramenta a chamar ou `kind: "answer"` com as
  citações. Com `stream`: o texto final. As duas respostas saem do roteiro
  registrado para a pergunta; sem roteiro, 404 com a pergunta na mensagem.
  Nunca inventa texto.
- `POST /v1/audio/transcriptions`: o que `/control/voice` registrou.

O teste comanda pela porta de controle, no mesmo endereço:

- `POST /control/script` `{question, turns: [...]}`. Cada item de `turns` é uma
  resposta à mesma pergunta (a segunda é a de "Refazer"); o último se repete.
  Campos: `plan: [{tool, args}]` (as ferramentas, em ordem), `citations`
  (caminhos), `text`, e opcionais:
  `holdPlan: "<nome>"` segura o fim do planejamento (depois das ferramentas);
  `hold: "<nome>"` manda `text`, segura, e só então manda `rest`;
  `fail: <status>` recusa o planejamento com esse HTTP;
  `cut: "<pedaço>"` para o primeiro passo nesse pedaço, no limite de tokens; o
  engine pede de novo, e o roteiro segue com `plan`;
  `missing: ["<o que falta>"]` responde dizendo que não achou tudo.
- `POST /control/voice` `{text}` ou `{status}`, com `hold` opcional.
- `POST /control/release` `{name}` solta uma espera (antes ou depois dela).
- `GET /control/calls?question=` devolve as chamadas recebidas.

Uma espera é um estado, não um tempo: a resposta fica "em andamento" até o
teste soltar. Só há um teto (`HOLD_LIMIT_S`) para um teste morto não prender o
engine. O registro das chamadas fica em memória e não sai da máquina.
"""

import json
import os
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

# Teto de uma resposta presa: um teste que morreu no meio não prende o engine.
HOLD_LIMIT_S = 60

lock = threading.Lock()
scripts: dict[str, dict] = {}
voice: dict = {}
gates: dict[str, threading.Event] = {}
calls: list[dict] = []


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(str(p.get("text", "")) for p in content if isinstance(p, dict))
    return ""


def is_result(message: dict) -> bool:
    """O engine devolve o resultado de cada ferramenta como mensagem de pessoa."""
    return text_of(message.get("content")).lstrip().startswith("<dados")


def question_of(messages: list) -> str:
    for message in reversed(messages):
        if message.get("role") == "user" and not is_result(message):
            return text_of(message.get("content"))
    return ""


def cut_script(messages: list) -> dict | None:
    """O roteiro com `cut` da pergunta mais recente que tem um."""
    for message in reversed(messages):
        if message.get("role") != "user" or is_result(message):
            continue
        text = text_of(message.get("content")).rstrip()
        for key, script in scripts.items():
            if text.endswith(key) and any(turn.get("cut") for turn in script["turns"]):
                return script
    return None


def gate(name: str) -> threading.Event:
    with lock:
        return gates.setdefault(name, threading.Event())


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *_args) -> None:
        pass

    # ---- infraestrutura ----
    def body(self) -> bytes:
        if self.headers.get("Transfer-Encoding", "").lower() == "chunked":
            data = b""
            while size := int(self.rfile.readline().split(b";")[0], 16):
                data += self.rfile.read(size)
                self.rfile.readline()
            self.rfile.readline()
            return data
        return self.rfile.read(int(self.headers.get("Content-Length") or 0))

    def reply(self, status: int, payload) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def event(self, payload) -> None:
        data = payload if isinstance(payload, str) else json.dumps(payload, ensure_ascii=False)
        raw = f"data: {data}\n\n".encode()
        self.wfile.write(f"{len(raw):x}\r\n".encode() + raw + b"\r\n")
        self.wfile.flush()

    # ---- rotas ----
    def do_GET(self) -> None:
        url = urlparse(self.path)
        if url.path == "/health":
            return self.reply(200, {"ok": True})
        if url.path == "/control/calls":
            wanted = parse_qs(url.query).get("question", [""])[0]
            with lock:
                found = [c for c in calls if wanted in c["question"]]
            return self.reply(200, {"calls": found})
        self.reply(404, {"error": "rota desconhecida"})

    def do_POST(self) -> None:
        raw = self.body()
        path = urlparse(self.path).path
        try:
            if path == "/v1/chat/completions":
                self.chat(json.loads(raw))
            elif path == "/v1/audio/transcriptions":
                self.transcribe(raw)
            elif path.startswith("/control/"):
                self.control(path.removeprefix("/control/"), json.loads(raw or b"{}"))
            else:
                self.reply(404, {"error": "rota desconhecida"})
        except (BrokenPipeError, ConnectionResetError):
            # O engine desligou (a pessoa parou a resposta): nada a entregar.
            self.close_connection = True

    def control(self, action: str, body: dict) -> None:
        if action == "script":
            with lock:
                scripts[body["question"]] = {"turns": body["turns"], "turn": -1, "planned": 0}
        elif action == "voice":
            with lock:
                voice.clear()
                voice.update(body)
        elif action == "release":
            gate(body["name"]).set()
        else:
            return self.reply(404, {"error": "controle desconhecido"})
        self.reply(200, {"ok": True})

    def chat(self, body: dict) -> None:
        messages = body.get("messages", [])
        question = question_of(messages)
        # Antes do cartão de uma união, o engine pergunta qual projeto a pessoa disse que
        # fica. Não é um passo do roteiro.
        who_stays = bool(messages) and "you say which one the person said is to stay" in text_of(messages[0].get("content"))
        stream = bool(body.get("stream"))
        with lock:
            calls.append({"question": question, "stream": stream, "messages": messages})
            # Casa pelo fim: antes da pergunta vêm as notas do painel e, no texto
            # final, a instrução do engine. A mais longa ganha.
            known = [key for key in scripts if question.rstrip().endswith(key)]
            script = scripts[max(known, key=len)] if known else None
            # Depois de um corte, a última mensagem é a do engine, que pede o passo de novo.
            retried = None if script else cut_script(messages)
            script = script or retried
            if script is None:
                turn = None
            else:
                if not stream and not who_stays and not retried and not (messages and is_result(messages[-1])):
                    script["turn"] += 1
                    script["planned"] = 0
                turn = script["turns"][min(max(script["turn"], 0), len(script["turns"]) - 1)]
                planned = script["planned"]
                if not stream and not who_stays:
                    script["planned"] += 1
        if turn is None:
            return self.reply(404, {"error": {"message": f"stub sem roteiro para: {question[-200:]}"}})
        if stream:
            return self.write_answer(body, turn)
        if "fail" in turn:
            return self.reply(turn["fail"], {"error": {"message": "falha do roteiro"}})
        cut = turn.get("cut") if not who_stays and planned == 0 else None
        if turn.get("cut"):
            planned -= 1
        plan = turn.get("plan", [])
        if who_stays:
            step = {"stays": turn.get("stays", "first")}
        elif not cut and planned < len(plan):
            step = {"missing": [], "kind": "tool", **plan[planned]}
        else:
            if turn.get("holdPlan"):
                gate(turn["holdPlan"]).wait(HOLD_LIMIT_S)
            step = {"missing": turn.get("missing", []), "kind": "answer", "citations": turn.get("citations", [])}
        message = {"role": "assistant", "content": cut or json.dumps(step, ensure_ascii=False)}
        self.reply(200, {
            "id": "stub", "object": "chat.completion", "created": 0, "model": body.get("model"),
            "choices": [{"index": 0, "message": message, "finish_reason": "length" if cut else "stop"}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        })

    def write_answer(self, body: dict, turn: dict) -> None:
        def chunk(delta: dict, reason=None) -> None:
            self.event({
                "id": "stub", "object": "chat.completion.chunk", "created": 0, "model": body.get("model"),
                "choices": [{"index": 0, "delta": delta, "finish_reason": reason}],
            })

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Transfer-Encoding", "chunked")
        self.end_headers()
        chunk({"role": "assistant", "content": turn.get("text", "")})
        if turn.get("hold"):
            gate(turn["hold"]).wait(HOLD_LIMIT_S)
        if turn.get("rest"):
            chunk({"content": turn["rest"]})
        chunk({}, "stop")
        self.event("[DONE]")
        self.wfile.write(b"0\r\n\r\n")

    def transcribe(self, raw: bytes) -> None:
        with lock:
            plan = dict(voice)
            calls.append({"question": "", "audio_bytes": len(raw)})
        if plan.get("hold"):
            gate(plan["hold"]).wait(HOLD_LIMIT_S)
        if "text" in plan:
            return self.reply(200, {"text": plan["text"]})
        self.reply(plan.get("status", 404), {"error": {"message": "stub sem transcrição registrada"}})


if __name__ == "__main__":
    server = ThreadingHTTPServer(
        (os.environ.get("AIMUI_E2E_STUB_BIND", "127.0.0.1"), int(sys.argv[1])), Handler
    )
    server.daemon_threads = True
    server.serve_forever()
