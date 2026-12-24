import { vi } from "vitest";

// O jsdom não decodifica nem desenha: aqui o arquivo diz o próprio tamanho
// ("800x600") e `pixels.size` diz quantos bytes cada formato daria. O resultado
// real do canvas é medido em `e2e-fixtures/assistant-dock.e2e.ts`.

export const pixels = {
  /** Endereços `blob:` abertos agora. */
  open: new Set<string>(),
  /** Bytes do arquivo gerado, por formato. */
  size: (_type: string, _width: number, _quality?: number): number => 100,
  /** Segura cada abertura até o teste soltar. */
  gate: undefined as Promise<void> | undefined,
  decoding: 0,
};

export function picture(size = "800x600", type = "image/png", name = "x.png"): File {
  return new File([size], name, { type });
}

export function fakePixels(): void {
  let next = 0;
  const files = new Map<string, Blob>();
  Object.assign(pixels, { decoding: 0, gate: undefined, size: () => 100 });
  pixels.open.clear();
  URL.createObjectURL = (blob) => {
    const url = `blob:test/${(next += 1)}`;
    files.set(url, blob as Blob);
    pixels.open.add(url);
    return url;
  };
  URL.revokeObjectURL = (url) => void pixels.open.delete(url);
  vi.stubGlobal(
    "Image",
    class {
      naturalHeight = 0;
      naturalWidth = 0;
      src = "";
      async decode() {
        pixels.decoding += 1;
        const file = files.get(this.src)!;
        await pixels.gate;
        const size = /^(\d+)x(\d+)$/.exec(await file.text());
        if (!size) throw new DOMException("cannot decode", "EncodingError");
        this.naturalWidth = Number(size[1]);
        this.naturalHeight = Number(size[2]);
      }
    },
  );
  HTMLCanvasElement.prototype.getContext = (() => ({ drawImage() {}, fillRect() {} })) as never;
  HTMLCanvasElement.prototype.toBlob = function (done, type = "image/png", quality) {
    const text = `${type} ${this.width}x${this.height} `;
    done(new Blob([text.padEnd(pixels.size(type, this.width, quality as number), ".")], { type }));
  };
}

/** O que o pedido levou, no formato que o canvas falso escreve. */
export const decoded = (image: { data: string }): string => atob(image.data).replace(/[. ]+$/, "");
