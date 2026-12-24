// Imagens da pergunta na tela: anexar num campo, rever antes de enviar e abrir
// as que já foram. O preparo está em `~/lib/assistant-images`.

import { For, Show, createSignal } from "solid-js";

import { IconAction } from "~/components/assistant-icon-action";
import { ImagePlus, Loader2, X } from "~/components/icons";
import { Modal } from "~/components/modal";
import { Button } from "~/components/ui/button";
import type { ImageStatus } from "~/lib/assistant-api";
import {
  acceptedFiles,
  pastedFiles,
  type Attachment,
  type ImageError,
  type QuestionImage,
} from "~/lib/assistant-images";
import { t } from "~/lib/i18n";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

/** As imagens de um campo de pergunta. */
export interface ImageSource {
  items: readonly Attachment[];
  errors: readonly ImageError[];
  limits: ImageStatus;
  /** Uma imagem ainda não está pronta: enviar espera. */
  preparing: boolean;
  add: (files: readonly File[]) => void;
  remove: (id: string) => void;
}

/** Colar: a imagem entra no campo; o texto segue o caminho do navegador. */
export function pasteImages(event: ClipboardEvent, source: ImageSource | null): void {
  if (source === null) return;
  const files = pastedFiles(event.clipboardData);
  if (files.length === 0) return;
  event.preventDefault();
  source.add(files);
}

/** Arrastar arquivos até um campo. Texto arrastado continua com o navegador. */
export function createImageDrop(source: () => ImageSource | null) {
  const [over, setOver] = createSignal(false);
  const carriesFiles = (event: DragEvent) =>
    source() !== null && event.dataTransfer?.types.includes("Files") === true;
  const allow = (event: DragEvent) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = "copy";
    setOver(true);
  };
  return {
    handlers: {
      onDragEnter: allow,
      onDragLeave: (event: DragEvent & { currentTarget: HTMLElement }) => {
        // Passar de um filho a outro não é sair.
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      },
      onDragOver: allow,
      onDrop: (event: DragEvent) => {
        setOver(false);
        if (!carriesFiles(event)) return;
        event.preventDefault();
        source()?.add([...event.dataTransfer!.files]);
      },
    },
    over,
  };
}

/** Arquivo solto no painel fora de um campo, ou num campo ocupado: sem isto o
 * navegador o abriria. O cursor mostra que ali não entra. */
export function holdStrayFiles(accepts: () => boolean) {
  const hold = (event: DragEvent) => {
    if (event.defaultPrevented || !accepts() || !event.dataTransfer?.types.includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "none";
  };
  return { onDragEnter: hold, onDragOver: hold, onDrop: hold };
}

/** Botão que abre o seletor do sistema; no celular, galeria ou câmera. */
export function ImagePicker(props: {
  class?: string;
  disabled?: boolean;
  quiet?: boolean;
  source: ImageSource;
}) {
  let input: HTMLInputElement | undefined;
  return (
    <>
      <IconAction
        class={cn("rounded-full text-muted-foreground", props.class)}
        disabled={props.disabled}
        label={t(() => m.assistant_image_add())}
        onClick={() => input?.click()}
        quiet={props.quiet}
      >
        <ImagePlus size={16} />
      </IconAction>
      <input
        accept={acceptedFiles(props.source.limits)}
        data-testid="assistant-image-input"
        hidden
        multiple
        onChange={(event) => {
          const files = [...(event.currentTarget.files ?? [])];
          // Escolher de novo o mesmo arquivo também é uma escolha.
          event.currentTarget.value = "";
          if (files.length > 0) props.source.add(files);
        }}
        ref={(element) => {
          input = element;
        }}
        type="file"
      />
    </>
  );
}

/** Miniaturas do campo, acima do texto. */
export function DraftImages(props: {
  class?: string;
  disabled?: boolean;
  /** Para onde vai o foco quando a última miniatura sai. */
  field: () => HTMLTextAreaElement | undefined;
  source: ImageSource | null;
}) {
  let list: HTMLUListElement | undefined;
  const remove = (id: string, index: number) => {
    props.source?.remove(id);
    // O botão que tinha o foco sumiu com a imagem.
    queueMicrotask(() => {
      const left = list?.isConnected ? list.querySelectorAll("button") : undefined;
      (left?.[Math.min(index, left.length - 1)] ?? props.field())?.focus();
    });
  };
  return (
    <Show when={(props.source?.items.length ?? 0) > 0}>
      <ul
        aria-label={t(() => m.assistant_images())}
        class={cn("flex flex-wrap gap-2", props.class)}
        data-testid="assistant-draft-images"
        ref={(element) => {
          list = element;
        }}
      >
        <For each={props.source?.items ?? []} keyed={(item) => item.id}>
          {(item, index) => (
            <li class="relative size-14 rounded-md border border-hairline bg-content-bg" data-ready={item().image ? "true" : "false"}>
              <Show
                fallback={
                  <span class="flex size-full items-center justify-center text-muted-foreground">
                    <Loader2 class="animate-spin motion-reduce:animate-none" size={16} />
                  </span>
                }
                when={item().image}
              >
                {(image) => (
                  <img
                    alt={t(() => m.assistant_image_name({ index: index() + 1 }))}
                    class="size-full rounded-md object-cover"
                    draggable={false}
                    src={image().url}
                  />
                )}
              </Show>
              <Button
                aria-label={t(() => m.assistant_image_remove({ index: index() + 1 }))}
                class="absolute -top-2 -right-2 rounded-full bg-popover shadow-sm hover:bg-muted dark:bg-popover dark:hover:bg-muted"
                disabled={props.disabled}
                focusableWhenDisabled
                onClick={() => remove(item().id, index())}
                size="icon-xs"
                type="button"
                variant="outline"
              >
                <X />
              </Button>
            </li>
          )}
        </For>
      </ul>
    </Show>
  );
}

function errorText(error: ImageError, max: number): string {
  return t(() => {
    switch (error) {
      case "broken":
        return m.assistant_image_error_broken();
      case "count":
        return m.assistant_image_error_count({ max });
      case "too_large":
        return m.assistant_image_error_too_large();
      case "type":
        return m.assistant_image_error_type();
    }
  });
}

/** Por que uma imagem não entrou e por que o envio ainda espera. */
export function ImageNotices(props: { source: ImageSource | null }) {
  return (
    <>
      <For each={props.source?.errors ?? []}>
        {(error) => (
          <p class="px-1 text-xs text-destructive" data-testid="assistant-image-error" role="alert">
            {errorText(error, props.source?.limits.max_count ?? 0)}
          </p>
        )}
      </For>
      <Show when={props.source?.preparing}>
        <p class="px-1 text-xs text-foreground/70" data-testid="assistant-image-preparing" role="status">
          {t(() => m.assistant_image_preparing())}
        </p>
      </Show>
    </>
  );
}

/** As imagens da pergunta enviada; cada uma abre grande num diálogo. */
export function SentImages(props: { images: readonly QuestionImage[] }) {
  const [opened, setOpened] = createSignal<string | null>(null);
  let trigger: HTMLElement | null = null;
  const at = () => props.images.findIndex((image) => image.id === opened());
  const title = () =>
    t(() => m.assistant_image_position({ index: at() + 1, total: props.images.length }));
  return (
    <Show when={props.images.length > 0}>
      <ul aria-label={t(() => m.assistant_images())} class="flex flex-wrap gap-2 py-1" data-testid="assistant-sent-images">
        <For each={props.images} keyed={(image) => image.id}>
          {(image, index) => (
            <li class="flex">
              <button
                aria-haspopup="dialog"
                aria-label={t(() => m.assistant_image_open({ index: index() + 1 }))}
                class="size-20 cursor-zoom-in overflow-hidden rounded-md bg-content-bg outline-none focus-visible:ring-3 focus-visible:ring-current"
                onClick={(event) => {
                  trigger = event.currentTarget;
                  setOpened(image().id);
                }}
                type="button"
              >
                <img alt="" class="size-full object-cover" draggable={false} src={image().url} />
              </button>
            </li>
          )}
        </For>
      </ul>
      <Show when={props.images[at()]}>
        {(image) => (
          <Modal
            class="w-max min-w-48 max-w-[calc(100%-2rem)] sm:max-w-[calc(100%-2rem)]"
            onClose={() => setOpened(null)}
            returnFocusTo={trigger}
            title={title()}
            titleClass="pr-8"
          >
            <img
              alt={title()}
              class="h-auto max-h-[calc(100dvh-7rem)] w-auto max-w-full self-center rounded-md"
              height={image().height}
              src={image().url}
              width={image().width}
            />
            <div class="absolute top-2 right-2">
              <IconAction label={t(() => m.assistant_image_close())} onClick={() => setOpened(null)}>
                <X size={16} />
              </IconAction>
            </div>
          </Modal>
        )}
      </Show>
    </Show>
  );
}
