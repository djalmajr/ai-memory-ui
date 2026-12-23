// Ditado do assistente: grava pelo microfone, pede a transcrição e entrega o
// texto para revisão. Nunca envia. A gravação vive só na memória e morre com a
// tentativa: parar, cancelar, erro, fechar o painel, trocar de pessoa e sair da
// página soltam o microfone.

import { createEffect, createSignal, onCleanup } from "solid-js";

import { ApiError } from "~/lib/api";
import { transcribeAudio, type TranscriptionStatus } from "~/lib/assistant-api";
import { checkSession } from "~/lib/assistant-thread";
import { authMe, identityKey } from "~/lib/auth";

/** `requesting`: o navegador ainda pergunta pela permissão. */
export type DictationState = "idle" | "requesting" | "recording" | "transcribing";

export type DictationError =
  | "busy"
  | "denied"
  | "empty"
  | "failed"
  | "no_microphone"
  | "timeout"
  | "too_large"
  | "unavailable"
  | "unsupported";

export type DictationEvent = "started" | "stopped" | "limit" | "inserted" | "cancelled";

export type DictationLimits = Pick<TranscriptionStatus, "max_bytes" | "max_seconds">;

const SLOW_AFTER_MS = 15_000;
/** O engine desiste em 60 s; a folga cobre a rede. */
const TRANSCRIBE_TIMEOUT_MS = 75_000;
const CHUNK_MS = 1_000;
const WAVE_SAMPLE_MS = 80;

const MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/wav",
];

function errorName(error: unknown): string {
  return typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
}

function microphoneError(error: unknown): DictationError {
  switch (errorName(error)) {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "NotReadableError":
    case "OverconstrainedError":
      return "no_microphone";
    default:
      return "failed";
  }
}

function serviceError(error: unknown): DictationError {
  if (!(error instanceof ApiError)) return "failed";
  switch (error.status) {
    case 400:
      return "empty";
    case 413:
      return "too_large";
    case 415:
      return "unsupported";
    case 503:
      return "busy";
    case 504:
      return "timeout";
    default:
      return "failed";
  }
}

export interface Dictation {
  state: () => DictationState;
  active: () => boolean;
  seconds: () => number;
  /** A transcrição passou da espera normal. */
  slow: () => boolean;
  error: () => DictationError | null;
  start: () => void;
  stop: () => void;
  cancel: () => void;
  clearError: () => void;
  /** Trilha das barras: o medidor escreve nelas direto, sem renderizar. */
  setWave: (track: HTMLElement | undefined) => void;
}

/** Cria o ditado no dono reativo atual; desmontar o dono solta tudo. */
export function createDictation(options: {
  limits: () => DictationLimits | null;
  onEvent: (event: DictationEvent) => void;
  onText: (text: string) => void;
}): Dictation {
  const [state, setStateSignal] = createSignal<DictationState>("idle");
  const [seconds, setSeconds] = createSignal(0);
  const [slow, setSlow] = createSignal(false);
  const [error, setError] = createSignal<DictationError | null>(null);

  // Espelho síncrono: dois cliques no mesmo tick leem o estado novo.
  let current: DictationState = "idle";
  /** Toda saída incrementa; a continuação de uma tentativa velha morre aqui. */
  let attempt = 0;
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let upload: AbortController | undefined;
  let clock: ReturnType<typeof setInterval> | undefined;
  let timers: Array<ReturnType<typeof setTimeout>> = [];
  let wave: HTMLElement | undefined;
  let stopMeter: (() => void) | undefined;

  const setState = (next: DictationState) => {
    current = next;
    setStateSignal(next);
  };

  const releaseMicrophone = () => {
    clearInterval(clock);
    clock = undefined;
    stopMeter?.();
    stopMeter = undefined;
    for (const track of stream?.getTracks() ?? []) track.stop();
    stream = undefined;
  };

  /** Solta o microfone e o envio e invalida a tentativa. Sem sinais: também
   * roda na desmontagem, onde escrever num sinal é proibido. */
  const release = () => {
    attempt += 1;
    const live = recorder;
    recorder = undefined;
    if (live && live.state !== "inactive") {
      try {
        live.stop();
      } catch {
        // já parado: as faixas abaixo soltam o microfone de qualquer jeito
      }
    }
    releaseMicrophone();
    upload?.abort();
    upload = undefined;
    for (const timer of timers.splice(0)) clearTimeout(timer);
  };

  /** Encerra a tentativa atual, em qualquer fase, sem entregar nada. */
  const end = () => {
    release();
    setSlow(false);
    setSeconds(0);
    setState("idle");
  };

  const fail = (kind: DictationError) => {
    end();
    setError(kind);
  };

  const cancel = () => {
    if (current === "idle") return;
    end();
    options.onEvent("cancelled");
  };

  /**
   * O servidor deixou de oferecer o ditado no meio de uma tentativa. O microfone
   * é solto já; o aviso só sai depois de conferir a sessão, porque uma sessão
   * expirada também tira a oferta e tem o próprio caminho.
   */
  const lose = async () => {
    end();
    const id = attempt;
    const session = await checkSession(() => id === attempt);
    if (id !== attempt || session.state === "changed") return;
    setError("unavailable");
  };

  const transcribe = async (recording: Blob, owner: string, id: number) => {
    const limits = options.limits();
    if (!limits) return void lose();
    if (recording.size === 0) return fail("empty");
    if (recording.size > limits.max_bytes) return fail("too_large");
    const controller = new AbortController();
    upload = controller;
    let timedOut = false;
    timers.push(
      setTimeout(() => setSlow(true), SLOW_AFTER_MS),
      setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, TRANSCRIBE_TIMEOUT_MS),
    );
    try {
      // Outra aba pode ter trocado a pessoa do cookie: a gravação só sobe para
      // quem a fez. `checkSession` já reflete a troca no app.
      const session = await checkSession(() => id === attempt);
      if (id !== attempt) return;
      if (session.state === "failed") return fail(timedOut ? "timeout" : "failed");
      if (session.state !== "confirmed" || session.owner !== owner) return end();
      const text = (await transcribeAudio(recording, controller.signal)).trim();
      if (id !== attempt) return;
      if (text === "") return fail("empty");
      end();
      options.onText(text);
      options.onEvent("inserted");
    } catch (caught) {
      if (id !== attempt) return;
      if (caught instanceof ApiError && caught.status === 401) {
        await checkSession(() => id === attempt);
        if (id !== attempt) return;
      }
      fail(timedOut ? "timeout" : serviceError(caught));
    }
  };

  const finish = (event: "stopped" | "limit") => {
    if (current !== "recording" || !recorder) return;
    setState("transcribing");
    options.onEvent(event);
    try {
      if (recorder.state !== "inactive") recorder.stop();
    } catch {
      return fail("failed");
    }
    releaseMicrophone();
  };

  const record = (source: MediaStream, owner: string, id: number) => {
    // Antes de qualquer saída: a faixa concedida precisa de quem a solte.
    stream = source;
    const limits = options.limits();
    if (!limits) return void lose();
    const mimeType = MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
    const live = new MediaRecorder(source, mimeType ? { mimeType } : undefined);
    const chunks: Blob[] = [];
    let bytes = 0;
    live.ondataavailable = ({ data }) => {
      if (id !== attempt || data.size === 0) return;
      chunks.push(data);
      bytes += data.size;
      // Para antes de o próximo pedaço passar do tamanho aceito.
      if (bytes + data.size * 2 > limits.max_bytes) finish("limit");
    };
    live.onerror = () => {
      if (id === attempt) fail("failed");
    };
    live.onstop = () => {
      if (id !== attempt) return;
      // O navegador também para sozinho quando o microfone é desligado.
      finish("stopped");
      recorder = undefined;
      const type = (live.mimeType || mimeType || "audio/webm").split(";")[0];
      void transcribe(new Blob(chunks, { type }), owner, id);
    };
    recorder = live;
    live.start(CHUNK_MS);
    const startedAt = Date.now();
    // O relógio vem da hora, não da contagem: uma aba oculta atrasa os timers.
    clock = setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1_000);
      setSeconds(Math.min(elapsed, limits.max_seconds));
      if (elapsed >= limits.max_seconds) finish("limit");
    }, 250);
    setState("recording");
    options.onEvent("started");
    stopMeter = meter(source, () => wave);
  };

  const start = async () => {
    if (current !== "idle" || !options.limits()) return;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("unsupported");
      return;
    }
    const id = ++attempt;
    const owner = identityKey(authMe());
    setState("requesting");
    try {
      const source = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (id !== attempt) {
        // Cancelado enquanto o navegador perguntava: a permissão chegou tarde.
        for (const track of source.getTracks()) track.stop();
        return;
      }
      record(source, owner, id);
    } catch (caught) {
      if (id === attempt) fail(microphoneError(caught));
    }
  };

  // Sem oferta não há o que fazer com a gravação, e o painel inteiro pode sumir
  // da tela (404): o microfone não espera a pessoa parar. Uma transcrição já
  // pedida continua, porque quem responde por ela é o servidor.
  createEffect(
    () => options.limits() === null,
    (gone) => {
      if (gone && (current === "requesting" || current === "recording")) void lose();
    },
  );

  window.addEventListener("pagehide", cancel);
  onCleanup(() => {
    window.removeEventListener("pagehide", cancel);
    current = "idle";
    release();
  });

  return {
    active: () => state() !== "idle",
    cancel,
    clearError: () => setError(null),
    error,
    seconds,
    setWave: (track) => {
      wave = track;
    },
    slow,
    start: () => void start(),
    state,
    stop: () => finish("stopped"),
  };
}

/** Nível 0..1 da amostra (RMS), com piso para o ruído da sala. */
export function voiceLevel(samples: Uint8Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += ((sample - 128) / 128) ** 2;
  return Math.min(1, Math.max(0, (Math.sqrt(sum / samples.length) - 0.02) / 0.18));
}

/** Desenha o volume nas barras. Decorativo: sem Web Audio, ou com movimento
 * reduzido, as barras ficam paradas e a gravação segue. */
function meter(source: MediaStream, track: () => HTMLElement | undefined): () => void {
  if (
    typeof AudioContext === "undefined" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    return () => undefined;
  }
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    analyser.fftSize = 256;
    context.createMediaStreamSource(source).connect(analyser);
    const samples = new Uint8Array(analyser.fftSize);
    const history: number[] = [];
    let level = 0;
    const timer = setInterval(() => {
      const bars = Array.from(track()?.children ?? []) as HTMLElement[];
      analyser.getByteTimeDomainData(samples);
      const measured = voiceLevel(samples);
      level += (measured - level) * (measured > level ? 0.7 : 0.35);
      history.push(level);
      if (history.length > bars.length) history.splice(0, history.length - bars.length);
      bars.forEach((bar, index) => {
        const value = history[index - (bars.length - history.length)] ?? 0;
        bar.style.setProperty("--voice-height", `${3 + 13 * value}px`);
        bar.style.setProperty("--voice-opacity", String(0.3 + 0.7 * value));
      });
    }, WAVE_SAMPLE_MS);
    const live = context;
    return () => {
      clearInterval(timer);
      void live.close().catch(() => undefined);
    };
  } catch {
    void context?.close().catch(() => undefined);
    return () => undefined;
  }
}
