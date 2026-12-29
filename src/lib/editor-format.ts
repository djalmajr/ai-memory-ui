import { getMarkRange, type Editor } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";

import { renderMarkdown } from "~/components/markdown";

/** Formatos da barra de seleção do modo visual. */
export type SelectionFormat = "bold" | "italic" | "strike" | "code" | "link";

export interface FormatState {
  active: boolean;
  disabled: boolean;
}

/** O intervalo da seleção atual, sem depender do DOM. */
export function selectionRange(editor: Editor): { from: number; to: number } {
  return { from: editor.state.selection.from, to: editor.state.selection.to };
}

/** As marcas de texto sobre o intervalo da seleção, na ordem do documento. */
function marksInRange(editor: Editor): Array<{ from: number; to: number; names: string[] }> {
  const found: Array<{ from: number; to: number; names: string[] }> = [];
  editor.state.doc.nodesBetween(editor.state.selection.from, editor.state.selection.to, (node, pos) => {
    if (node.isText && node.text) {
      found.push({ from: pos, to: pos + node.text.length, names: node.marks.map((mark) => mark.type.name) });
    }
    return true;
  });
  return found;
}

function hasMark(editor: Editor, name: string): boolean {
  return marksInRange(editor).some((one) => one.names.includes(name)) || editor.state.selection.$from.marks().some((mark) => mark.type.name === name);
}

/** A barra só aparece com seleção de texto não vazia, editável e fora dos
 * casos da decisão 2: bloco de código, várias células, wikilink sozinho e
 * composição de acento. O arraste do mouse é filtrado pelo componente, que
 * só chama isto ao soltar. */
export function isSelectionBarVisible(
  editor: Editor,
  opts: { composing?: boolean } = {},
): boolean {
  if (!editor.isEditable || opts.composing) return false;
  const { selection } = editor.state;
  if (selection.empty) return false;
  if (selection instanceof CellSelection) return false;
  const { $from, $to } = selection;
  if ($from.parent.type.name === "codeBlock" || $to.parent.type.name === "codeBlock") return false;
  if (selection instanceof NodeSelection && selection.node.type.name === "wikilink") return false;
  // Seleção que cobre um wikilink e nada mais: o nó atômico já é um link.
  const holder: { only: { node: ProseNode; pos: number } | null } = { only: null };
  let count = 0;
  editor.state.doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    count += 1;
    if (node.type.name === "wikilink") holder.only = { node, pos };
    return true;
  });
  const only = holder.only;
  if (only && count === 1 && selection.from === only.pos && selection.to === only.pos + only.node.nodeSize) return false;
  return true;
}

/** Estado de cada botão: ligado, e desabilitado quando a combinação não
 * volta igual pelo Markdown. Código não convive com os outros formatos no
 * texto que o leitor mostra: com código na seleção, os demais desligam; com
 * outro formato na seleção, o código desliga. */
export function selectionFormats(editor: Editor): Record<SelectionFormat, FormatState> {
  const code = hasMark(editor, "code");
  const other = hasMark(editor, "bold") || hasMark(editor, "italic") || hasMark(editor, "strike") || existingLinkHref(editor) !== null;
  const state = (name: string): FormatState => ({
    active: editor.isActive(name),
    disabled: name === "code" ? other && !code : code,
  });
  return {
    bold: state("bold"),
    code: state("code"),
    italic: state("italic"),
    link: { active: existingLinkHref(editor) !== null || editor.isActive("link"), disabled: code },
    strike: state("strike"),
  };
}

export function toggleFormat(editor: Editor, format: Exclude<SelectionFormat, "link">): void {
  switch (format) {
    case "bold":
      editor.chain().toggleBold().run();
      break;
    case "italic":
      editor.chain().toggleItalic().run();
      break;
    case "strike":
      editor.chain().toggleStrike().run();
      break;
    case "code":
      editor.chain().toggleCode().run();
      break;
  }
}

interface LinkRange {
  from: number;
  href: string;
  to: number;
}

/** O link que a seleção toca, no intervalo inteiro dele, também com negrito
 * em parte do texto; `null` quando não toca nenhum. Tocando mais de um, vai do
 * começo da seleção ou do primeiro link ao fim da seleção ou do último. */
export function linkRangeUnderSelection(editor: Editor): LinkRange | null {
  const { doc, schema, selection } = editor.state;
  const links: LinkRange[] = [];
  doc.nodesBetween(selection.from, selection.to, (node, pos) => {
    const mark = node.marks.find((one) => one.type === schema.marks.link);
    if (!mark || pos < (links.at(-1)?.to ?? 0)) return;
    const range = getMarkRange(doc.resolve(pos), mark.type, mark.attrs);
    if (range) links.push({ ...range, href: String(mark.attrs.href ?? "") });
  });
  const [first] = links;
  if (!first) return null;
  if (links.length === 1) return first;
  return { from: Math.min(first.from, selection.from), href: first.href, to: Math.max(links.at(-1)!.to, selection.to) };
}

export function existingLinkHref(editor: Editor): string | null {
  return linkRangeUnderSelection(editor)?.href ?? null;
}

/** O leitor da tela mostra `[x](href)` como link, e nada além dele? */
function readsAsLink(href: string): boolean {
  const { body } = new DOMParser().parseFromString(renderMarkdown(`[x](${href})`, {}), "text/html");
  return body.textContent!.trim() === "x" && !!body.querySelector("a[href]");
}

/** Aceita `http`, `https`, `mailto` e relativo. Endereço sem protocolo com
 * cara de site ganha `https://`. Quem decide se vale é o próprio leitor: o que
 * ele não mostra como link, como `javascript:`, é recusado, escrito como for. */
export function normalizeLinkHref(raw: string): string | null {
  const typed = raw.trim();
  if (!typed || /\s/.test(typed)) return null;
  // `exemplo.com:8080/caminho` não é esquema: é endereço com porta.
  const scheme = /^[A-Za-z0-9.-]+:\d+([/?#]|$)/.test(typed) ? null : /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(typed);
  if (scheme && !["http", "https", "mailto"].includes(scheme[1]!.toLowerCase())) return null;
  const host = typed.split(/[/?#]/)[0]!;
  const site = !scheme && (/:\d+$/.test(host) || (/\.[A-Za-z]{2,}$/.test(host) && !/\.md$/i.test(host)));
  const href = site ? `https://${typed}` : typed;
  return readsAsLink(href) ? href : null;
}

export function applyLink(editor: Editor, raw: string, range?: { from: number; to: number }): { href: string; ok: true } | { ok: false } {
  const href = normalizeLinkHref(raw);
  if (!href) return { ok: false };
  const target = range ?? linkRangeUnderSelection(editor) ?? selectionRange(editor);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, target.from, target.to)));
  editor.chain().setLink({ href }).run();
  return { href, ok: true };
}

export function removeLink(editor: Editor, range?: { from: number; to: number }): void {
  const target = range ?? linkRangeUnderSelection(editor) ?? selectionRange(editor);
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, target.from, target.to)));
  editor.chain().unsetLink().run();
}

export interface BarRect {
  bottom: number;
  height: number;
  left: number;
  right: number;
  top: number;
  width: number;
}

export interface SelectionBarPosition {
  below: boolean;
  left: number;
  top: number;
}

/** A conta da posição, pura porque o jsdom não mede: acima da seleção,
 * centrada, ou abaixo quando não há espaço em cima. `view` é a parte do painel
 * que está à vista, e a barra nunca sai dela; `wrap` é a página inteira, de
 * onde se contam `left` e `top`. `null` quando a seleção está fora da vista. */
export function computeSelectionBarPosition(opts: {
  barHeight: number;
  barWidth: number;
  gap?: number;
  selection: BarRect;
  view: BarRect;
  wrap: BarRect;
}): SelectionBarPosition | null {
  const { barHeight, barWidth, gap = 8, selection, view, wrap } = opts;
  if (selection.bottom <= view.top || selection.top >= view.bottom) return null;
  const within = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  const above = selection.top - barHeight - gap;
  const below = above < view.top;
  const top = within(below ? selection.bottom + gap : above, view.top, view.bottom - barHeight);
  const left = within((selection.left + selection.right - barWidth) / 2, view.left, view.right - barWidth);
  return { below, left: left - wrap.left, top: top - wrap.top };
}
