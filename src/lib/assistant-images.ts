// Imagens da pergunta: preparo no navegador e o que cada campo tem anexado.
// Tudo vive na memória da página. A imagem é sempre redesenhada num canvas: é o
// que a reduz e o que deixa para trás EXIF, localização e nome do arquivo.

import { createSignal, onCleanup } from "solid-js";

import type { AssistantStatus, ImageStatus, ImageType, TurnImage } from "~/lib/assistant-api";

export interface QuestionImage {
  id: string;
  /** `blob:` do que vai no pedido, não do arquivo original. */
  url: string;
  width: number;
  height: number;
  sent: TurnImage;
}

/** `type`: formato não aceito. `broken`: o navegador não abriu. */
export type ImageError = "broken" | "count" | "too_large" | "type";

const SENT_TYPES: readonly ImageType[] = ["image/png", "image/webp", "image/jpeg"];
/** O motor não aceita HEIC; o navegador que o abre entrega outro formato. */
const HEIC = /^image\/hei[cf]$/;
const HEIC_NAME = /\.hei[cf]$/i;

/** Limites do servidor, ou `null` quando ele não aceita imagens. */
export function imageLimits(status: AssistantStatus | undefined): ImageStatus | null {
  const offered = status?.images;
  if (status?.available !== true || !offered) return null;
  const types = SENT_TYPES.filter((type) => offered.types?.includes(type));
  const { max_bytes, max_count, max_side } = offered;
  return max_bytes > 0 && max_count > 0 && max_side > 0 && types.length > 0
    ? { max_bytes, max_count, max_side, types }
    : null;
}

/** Valor de `accept` do seletor de arquivos. */
export function acceptedFiles(limits: ImageStatus): string {
  return [...limits.types, "image/heic", "image/heif"].join(",");
}

function isAccepted(file: File, limits: ImageStatus): boolean {
  if (limits.types.some((type) => type === file.type) || HEIC.test(file.type)) return true;
  // O Windows não dá tipo a um HEIC.
  return file.type === "" && HEIC_NAME.test(file.name);
}

/** Os arquivos colados, ou nenhum quando o que vale é o texto (planilha, página). */
export function pastedFiles(data: DataTransfer | null): File[] {
  const files = [...(data?.files ?? [])];
  const text = data?.getData("text/plain").trim() ?? "";
  if (files.length === 0 || text === "") return files;
  // Copiar um arquivo no gerenciador põe junto, como texto, o nome dele.
  const names = new Set(files.map((file) => file.name));
  return text.split(/[\r\n]+/).every((line) => names.has(line.trim())) ? files : [];
}

class ImageFailure extends Error {
  readonly reason: ImageError;
  constructor(reason: ImageError) {
    super(reason);
    this.reason = reason;
  }
}

/** Abre pelo `<img>`: aplica a rotação da foto e, no Safari, lê HEIC. */
async function decode(file: File): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth === 0 || image.naturalHeight === 0) throw new ImageFailure("broken");
    return image;
  } catch {
    throw new ImageFailure("broken");
  } finally {
    URL.revokeObjectURL(url);
  }
}

function draw(image: HTMLImageElement, side: number, opaque: boolean): HTMLCanvasElement {
  const scale = Math.min(1, side / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext("2d");
  if (!context) throw new ImageFailure("broken");
  if (opaque) {
    // JPEG não tem transparência: sem fundo, ela sairia preta.
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const encode = (canvas: HTMLCanvasElement, type: ImageType, quality?: number) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));

const QUALITIES = [0.9, 0.8, 0.7, 0.6];
const REDUCTIONS = [1, 0.75, 0.5];

interface Prepared {
  blob: Blob;
  height: number;
  type: ImageType;
  width: number;
}

/** A imagem dentro dos limites. PNG continua PNG se couber: texto pequeno de uma
 * tela perde nitidez nos outros dois. */
async function shrink(image: HTMLImageElement, source: string, limits: ImageStatus): Promise<Prepared> {
  const fits = async (canvas: HTMLCanvasElement, type: ImageType, quality?: number): Promise<Prepared | null> => {
    const blob = await encode(canvas, type, quality);
    // Um navegador sem o formato entrega PNG no lugar.
    if (blob?.type !== type || blob.size > limits.max_bytes) return null;
    return { blob, height: canvas.height, type, width: canvas.width };
  };
  if (source === "image/png" && limits.types.includes("image/png")) {
    const kept = await fits(draw(image, limits.max_side, false), "image/png");
    if (kept) return kept;
  }
  for (const reduction of REDUCTIONS) {
    for (const type of ["image/webp", "image/jpeg"] as const) {
      if (!limits.types.includes(type)) continue;
      const canvas = draw(image, limits.max_side * reduction, type === "image/jpeg");
      for (const quality of QUALITIES) {
        const made = await fits(canvas, type, quality);
        if (made) return made;
      }
    }
  }
  throw new ImageFailure("too_large");
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new ImageFailure("broken"));
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(",") + 1));
    };
    reader.readAsDataURL(blob);
  });
}

/** `blob:` que a página mantém abertos. */
const open = new Set<string>();
const resets = new Set<() => void>();

export function closeImage({ url }: QuestionImage): void {
  if (open.delete(url)) URL.revokeObjectURL(url);
}

/** Apaga todas as imagens da página: as enviadas, as anexadas e as em preparo. */
export function dropAllImages(): void {
  for (const reset of resets) reset();
  for (const url of open) URL.revokeObjectURL(url);
  open.clear();
}

/** Uma imagem do campo: sem `image`, ainda em preparo. */
export interface Attachment {
  id: string;
  image?: QuestionImage;
}

export interface FieldImages {
  items: readonly Attachment[];
  errors: readonly ImageError[];
}

const NONE: FieldImages = { errors: [], items: [] };

export interface ImageDrafts {
  /** O que o campo `key` tem anexado. */
  of: (key: string) => FieldImages;
  add: (key: string, files: readonly File[], limits: ImageStatus) => void;
  remove: (key: string, id: string) => void;
  /** Põe no campo imagens que já estão na conversa. */
  put: (key: string, images: readonly QuestionImage[]) => void;
  /** Esvazia o campo. As imagens passam a quem chamou, que as fecha. */
  take: (key: string) => QuestionImage[];
}

export const readyImages = ({ items }: FieldImages): QuestionImage[] =>
  items.flatMap(({ image }) => (image ? [image] : []));

export const isPreparing = ({ items }: FieldImages): boolean => items.some(({ image }) => !image);

let sequence = 0;

/** As imagens de cada campo de pergunta do painel. */
export function createImageDrafts(options: {
  /** Fecha as que não estão na conversa. */
  release: (images: readonly QuestionImage[]) => void;
  /** Quantas prontas um campo passou a ter. Vem do espelho: aqui o sinal ainda
   * guarda o valor anterior. */
  onChange: (ready: number) => void;
}): ImageDrafts {
  // Espelho síncrono: a escrita do sinal só vale no fim do tick, e um preparo que
  // termina precisa saber agora se a imagem ainda é esperada.
  let fields: Readonly<Record<string, FieldImages>> = {};
  const [shown, setShown] = createSignal(fields, { ownedWrite: true });
  const of = (key: string) => fields[key] ?? NONE;
  const write = (key: string, next: FieldImages) => {
    const { [key]: _old, ...others } = fields;
    fields = next.items.length + next.errors.length === 0 ? others : { ...others, [key]: next };
    setShown(fields);
  };
  const fail = (key: string, error: ImageError) => {
    const { errors, items } = of(key);
    if (!errors.includes(error)) write(key, { errors: [...errors, error], items });
  };
  const waits = (key: string, id: string) => of(key).items.some((item) => item.id === id);

  const prepare = async (key: string, id: string, file: File, limits: ImageStatus) => {
    if (!waits(key, id)) return;
    try {
      const { blob, height, type, width } = await shrink(await decode(file), file.type, limits);
      const data = await base64(blob);
      // Removida, apagada ou desmontada no meio: não volta.
      if (!waits(key, id)) return;
      const url = URL.createObjectURL(blob);
      open.add(url);
      const image = { height, id, sent: { data, media_type: type }, url, width };
      const { errors, items } = of(key);
      write(key, { errors, items: items.map((item) => (item.id === id ? { id, image } : item)) });
      options.onChange(readyImages(of(key)).length);
    } catch (error) {
      if (!waits(key, id)) return;
      const { errors, items } = of(key);
      write(key, { errors, items: items.filter((item) => item.id !== id) });
      fail(key, error instanceof ImageFailure ? error.reason : "broken");
    }
  };
  // Uma por vez: quatro fotos abertas juntas pesam demais num celular.
  let queue = Promise.resolve();

  const reset = () => {
    fields = {};
    setShown(fields);
  };
  resets.add(reset);
  onCleanup(() => {
    resets.delete(reset);
    const left = Object.values(fields).flatMap(readyImages);
    fields = {};
    options.release(left);
  });

  return {
    of: (key) => shown()[key] ?? NONE,
    add: (key, files, limits) => {
      write(key, { errors: [], items: of(key).items });
      for (const file of files) {
        if (!isAccepted(file, limits)) {
          fail(key, "type");
          continue;
        }
        const { errors, items } = of(key);
        if (items.length >= limits.max_count) {
          fail(key, "count");
          break;
        }
        const id = `image-${++sequence}`;
        write(key, { errors, items: [...items, { id }] });
        queue = queue.then(() => prepare(key, id, file, limits));
      }
    },
    remove: (key, id) => {
      const { items } = of(key);
      const gone = items.filter((item) => item.id === id);
      write(key, { errors: [], items: items.filter((item) => item.id !== id) });
      options.release(readyImages({ errors: [], items: gone }));
      options.onChange(readyImages(of(key)).length);
    },
    put: (key, images) => write(key, { errors: [], items: images.map((image) => ({ id: image.id, image })) }),
    take: (key) => {
      const images = readyImages(of(key));
      write(key, NONE);
      return images;
    },
  };
}
