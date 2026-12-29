// Menção a páginas com `@` no modo visual: o nó `[[link]]` do TipTap, o
// adaptador de campo que o TriggerMenu lê e escreve, e as regras do alvo.
// A busca continua sendo `findMentions` (assistant-mentions.ts); aqui só
// entra quem o `resolveWikilink` do leitor alcança.

import type { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { Node } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, TextSelection } from "@tiptap/pm/state";
import type {
  EditorChange,
  TextEditorAdapter,
  TextRange,
} from "@ui-sdk/solid/trigger-menu";

import { resolveWikilink } from "~/components/markdown";
import type { MentionChoice } from "~/lib/assistant-mentions";

/** Escopo da página aberta, como o leitor recebe. */
export interface MentionEnv {
  pagePath?: string;
  project?: string;
  workspace?: string;
}

export interface MentionTarget {
  path: string;
  project: string;
  workspace: string;
}

/**
 * O alvo do `[[link]]` que grava `mention`: sem escopo no mesmo projeto,
 * `projeto:` no mesmo workspace, `workspace/projeto:` em outro workspace —
 * ou quando o nome do projeto tem `/`, que o `projeto:` sozinho não carrega.
 */
export function buildWikilinkTarget(mention: MentionTarget, current: MentionEnv): string {
  if (mention.workspace === current.workspace && mention.project === current.project) {
    return mention.path;
  }
  if (mention.workspace === current.workspace && !mention.project.includes("/")) {
    return `${mention.project}:${mention.path}`;
  }
  return `${mention.workspace}/${mention.project}:${mention.path}`;
}

/** Título que não vira rótulo: separador, colchete, quebra ou o próprio caminho. */
function isUsableLabel(label: string, path: string): boolean {
  return label.trim() !== "" && label === label.trim() && !/[|[\]\n\r]/.test(label) && label !== path;
}

/**
 * O texto interno do `[[link]]` a gravar para `mention`: com o título como
 * rótulo, ou sem rótulo quando o título não cabe na sintaxe.
 */
export function wikilinkRawForMention(mention: MentionTarget & { label: string }, current: MentionEnv): string {
  const target = buildWikilinkTarget(mention, current);
  return isUsableLabel(mention.label, mention.path) ? `${target}|${mention.label}` : target;
}

/** O `[[link]]` a gravar para `mention`. */
export function wikilinkForMention(mention: MentionTarget & { label: string }, current: MentionEnv): string {
  return `[[${wikilinkRawForMention(mention, current)}]]`;
}

export interface WikilinkAttrs {
  /** O texto entre os colchetes, como está no arquivo. */
  raw: string;
  label: string;
  href: string;
  workspace: string;
  project: string;
  path: string;
}

/** Os atributos do nó para o texto interno de um `[[…]]`, ou `null` se o
 * leitor não resolve. */
export function wikilinkAttrsFor(raw: string, env: MentionEnv): WikilinkAttrs | null {
  const resolved = resolveWikilink(raw, env);
  return resolved && { ...resolved, raw };
}

/** A página só entra na lista se o alvo montado resolver para ela mesma. */
export function isReachableMention(mention: Omit<MentionTarget, "path"> & { path?: string }, current: MentionEnv): boolean {
  if (!mention.path || !current.workspace || !current.project) return false;
  const { path, project, workspace } = mention;
  const resolved = resolveWikilink(buildWikilinkTarget({ path, project, workspace }, current), current);
  return resolved?.workspace === mention.workspace && resolved.project === mention.project && resolved.path === mention.path;
}

/** As opções da busca que o link alcança, sem a própria página aberta. */
export function filterMentionPages(pages: readonly MentionChoice[], current: MentionEnv): MentionChoice[] {
  return pages.filter(
    ({ mention }) =>
      !(mention.path !== undefined && mention.workspace === current.workspace && mention.project === current.project && mention.path === current.pagePath) &&
      isReachableMention(mention, current),
  );
}

/**
 * O documento com cada link de volta ao texto `[[…]]`, para gravar. O Markdown
 * é lido e gravado sem saber do nó: o gravador do TipTap não leva negrito nem
 * itálico em volta de um nó, e no texto eles se mantêm.
 */
export function linksAsText(node: JSONContent): JSONContent {
  if (node.type === "wikilink") {
    return { type: "text", text: `[[${node.attrs?.raw}]]`, ...(node.marks && { marks: node.marks }) };
  }
  return node.content ? { ...node, content: node.content.map(linksAsText) } : node;
}

/** O nó `[[link]]`: inline e atômico. Nasce do texto `[[…]]` que o leitor
 * resolve, venha ele do arquivo, de uma colagem ou da digitação. */
export function wikilinkExtension(env: MentionEnv) {
  return Node.create({
    name: "wikilink",
    group: "inline",
    inline: true,
    atom: true,
    selectable: true,
    draggable: false,
    addAttributes() {
      return {
        raw: { default: "" },
        label: { default: "" },
        href: { default: "" },
        workspace: { default: null },
        project: { default: null },
        path: { default: null },
      };
    },
    parseHTML() {
      return [
        {
          tag: "a.wikilink",
          // Colado de outro lugar: vale o texto do link, nunca o endereço que
          // veio no HTML.
          getAttrs: (element) => wikilinkAttrsFor((element as HTMLElement).dataset.raw ?? "", env) ?? false,
        },
      ];
    },
    renderHTML({ node }) {
      return [
        "a",
        {
          class: "wikilink",
          "data-path": node.attrs.path,
          "data-proj": node.attrs.project,
          "data-raw": node.attrs.raw,
          "data-ws": node.attrs.workspace,
          href: node.attrs.href,
          title: node.attrs.path,
        },
        node.attrs.label,
      ];
    },
    renderText({ node }) {
      return node.attrs.label;
    },
    addProseMirrorPlugins() {
      return [
        new Plugin({
          appendTransaction(_transactions, _before, state) {
            const { tr } = state;
            state.doc.descendants((node, pos, parent) => {
              if (!node.isText) return node.type.spec.code !== true;
              // Dentro de código é texto; dentro de outro link, um link não cabe.
              if (parent?.type.spec.code || node.marks.some(({ type }) => type.name === "code" || type.name === "link")) return false;
              for (const found of node.text!.matchAll(/\[\[([^\n]+?)\]\]/g)) {
                const attrs = wikilinkAttrsFor(found[1]!, env);
                if (!attrs) continue;
                const from = tr.mapping.map(pos + found.index);
                const to = tr.mapping.map(pos + found.index + found[0].length);
                tr.replaceWith(from, to, state.schema.nodes.wikilink!.create(attrs, null, node.marks));
              }
              return false;
            });
            return tr.docChanged ? tr : null;
          },
        }),
      ];
    },
    addNodeView() {
      return ({ node, getPos, editor, HTMLAttributes }) => {
        const element = document.createElement("a");
        element.className = "wikilink";
        element.setAttribute("href", node.attrs.href);
        element.setAttribute("title", node.attrs.path ?? "");
        element.dataset.ws = node.attrs.workspace ?? "";
        element.dataset.proj = node.attrs.project ?? "";
        element.dataset.path = node.attrs.path ?? "";
        element.dataset.raw = node.attrs.raw;
        element.textContent = node.attrs.label;
        for (const [name, value] of Object.entries(HTMLAttributes)) {
          if (value !== undefined && value !== null && value !== false) element.setAttribute(name, String(value));
        }
        element.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (event.metaKey || event.ctrlKey) {
            window.open(node.attrs.href, "_blank", "noopener");
            return;
          }
          const pos = getPos();
          if (typeof pos !== "number") return;
          editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
          editor.view.focus();
        });
        return {
          dom: element,
          stopEvent: () => true,
          update(updated: ProseNode) {
            if (updated.type.name !== "wikilink" || updated.attrs.raw !== node.attrs.raw) return false;
            element.textContent = updated.attrs.label;
            return true;
          },
        };
      };
    },
    addKeyboardShortcuts() {
      return {
        Backspace: () => {
          const { selection } = this.editor.state;
          if (!(selection instanceof TextSelection) || selection.from !== selection.to) return false;
          const before = selection.$from.nodeBefore;
          if (!before || before.type.name !== "wikilink") return false;
          return this.editor.commands.deleteRange({ from: selection.from - 1, to: selection.from });
        },
        Delete: () => {
          const { selection } = this.editor.state;
          if (!(selection instanceof TextSelection) || selection.from !== selection.to) return false;
          const after = selection.$from.nodeAfter;
          if (!after || after.type.name !== "wikilink") return false;
          return this.editor.commands.deleteRange({ from: selection.from, to: selection.from + 1 });
        },
      };
    },
  });
}

// --- Adaptador de campo para o TriggerMenu ---------------------------------

/** Um trecho do texto do documento: texto, nó atômico (um caractere) ou a
 * quebra entre blocos. O offset é a posição nesse texto linear. */
interface Segment {
  kind: "atom" | "break" | "text";
  /** Posição do ProseMirror do trecho. */
  docPos: number;
  length: number;
  offset: number;
}

function buildDocText(doc: ProseNode): { segments: Segment[]; text: string } {
  const segments: Segment[] = [];
  let text = "";
  const walk = (node: ProseNode, pos: number, root: boolean) => {
    if (node.isText) {
      segments.push({ docPos: pos, kind: "text", length: node.text!.length, offset: text.length });
      text += node.text!;
      return;
    }
    if (node.type.name === "wikilink") {
      segments.push({ docPos: pos, kind: "atom", length: 1, offset: text.length });
      text += "\uFFFC";
      return;
    }
    node.forEach((child, childOffset) => walk(child, pos + (root ? 0 : 1) + childOffset, false));
    if (node.isBlock && !root) {
      segments.push({ docPos: pos + node.nodeSize, kind: "break", length: 1, offset: text.length });
      text += "\n";
    }
  };
  walk(doc, 0, true);
  return { segments, text };
}

function offsetForPos(segments: readonly Segment[], pos: number): number | null {
  for (const segment of segments) {
    if (segment.kind === "text" && pos >= segment.docPos && pos <= segment.docPos + segment.length) {
      return segment.offset + (pos - segment.docPos);
    }
    if (segment.kind === "atom" && (pos === segment.docPos || pos === segment.docPos + 1)) {
      return segment.offset + (pos - segment.docPos);
    }
    if (segment.kind === "break" && pos === segment.docPos) {
      return segment.offset + 1;
    }
  }
  return null;
}

function posForOffset(segments: readonly Segment[], offset: number): number | null {
  for (const segment of segments) {
    if (offset < segment.offset || offset > segment.offset + segment.length) continue;
    if (segment.kind === "text") return segment.docPos + (offset - segment.offset);
    if (segment.kind === "atom") return segment.docPos + (offset - segment.offset);
    return offset === segment.offset ? segment.docPos - 1 : segment.docPos;
  }
  return null;
}

const programmatic = new WeakSet<Editor>();

/** Insere o nó escolhido no lugar de `@consulta`, com um espaço depois. */
export function insertWikilinkPick(editor: Editor, range: TextRange, attrs: WikilinkAttrs): void {
  const { segments } = buildDocText(editor.state.doc);
  const from = posForOffset(segments, range.start);
  const to = posForOffset(segments, range.end);
  const nodeType = editor.schema.nodes.wikilink;
  if (from === null || to === null || !nodeType) return;
  programmatic.add(editor);
  try {
    const tr = editor.state.tr.replaceWith(from, to, nodeType.create(attrs, null, editor.state.doc.resolve(from).marks()));
    tr.insertText(" ", from + 1);
    tr.setSelection(TextSelection.create(tr.doc, from + 2));
    editor.view.dispatch(tr);
  } finally {
    programmatic.delete(editor);
  }
}

/** O campo do TriggerMenu: o texto do TipTap como offsets lineares. */
export function tiptapMentionAdapter(getEditor: () => Editor | undefined): TextEditorAdapter {
  return {
    get element() {
      return getEditor()?.view.dom;
    },
    textBefore(length: number) {
      const editor = getEditor();
      if (!editor || !editor.isFocused) return null;
      const { selection } = editor.state;
      if (!(selection instanceof TextSelection) || selection.from !== selection.to) return null;
      const { $from } = selection;
      if ($from.parent.type.name === "codeBlock" || $from.marks().some((mark) => mark.type.name === "code")) return null;
      const { segments, text } = buildDocText(editor.state.doc);
      const caret = offsetForPos(segments, selection.from);
      if (caret === null) return null;
      const offset = Math.max(0, caret - length);
      return { offset, text: text.slice(offset, caret) };
    },
    selection() {
      const editor = getEditor();
      if (!editor || !editor.isFocused) return null;
      const { segments } = buildDocText(editor.state.doc);
      const { selection } = editor.state;
      if (selection instanceof TextSelection) {
        const start = offsetForPos(segments, selection.from);
        const end = offsetForPos(segments, selection.to);
        return start === null || end === null ? null : { end, start };
      }
      if (selection instanceof NodeSelection) {
        const start = offsetForPos(segments, selection.from);
        return start === null ? null : { end: start + 1, start };
      }
      return null;
    },
    rectAt(offset: number) {
      const editor = getEditor();
      if (!editor) return null;
      const { segments } = buildDocText(editor.state.doc);
      const pos = posForOffset(segments, offset);
      if (pos === null) return null;
      try {
        const rect = editor.view.coordsAtPos(pos);
        return { height: rect.bottom - rect.top, width: rect.right - rect.left, x: rect.left, y: rect.top };
      } catch {
        return null;
      }
    },
    replace(range: TextRange, content: string | { label: string }) {
      const editor = getEditor();
      if (!editor) return;
      const { segments } = buildDocText(editor.state.doc);
      const from = posForOffset(segments, range.start);
      const to = posForOffset(segments, range.end);
      if (from === null || to === null) return;
      programmatic.add(editor);
      try {
        editor.view.dispatch(editor.state.tr.insertText(typeof content === "string" ? content : content.label, from, to));
      } finally {
        programmatic.delete(editor);
      }
    },
    subscribe(listener: (change: EditorChange) => void) {
      const editor = getEditor();
      if (!editor) return () => {};
      let previous = buildDocText(editor.state.doc).text;
      const onTransaction = ({ transaction }: { transaction: { docChanged: boolean; selectionSet: boolean } }) => {
        const current = buildDocText(editor.state.doc).text;
        if (transaction.docChanged) {
          // Sem o diff, o menu não sabe o que mudou: comum prefixo e sufixo.
          const shortest = Math.min(previous.length, current.length);
          let head = 0;
          while (head < shortest && previous[head] === current[head]) head += 1;
          let tail = 0;
          while (tail < shortest - head && previous[previous.length - 1 - tail] === current[current.length - 1 - tail]) tail += 1;
          const range: TextRange = { end: previous.length - tail, start: head };
          const inserted = current.slice(head, current.length - tail);
          const user = !programmatic.has(editor);
          previous = current;
          listener({ inserted, range, type: "input", user });
          return;
        }
        previous = current;
        listener({ type: "selection" });
      };
      editor.on("transaction", onTransaction);
      return () => {
        editor.off("transaction", onTransaction);
      };
    },
    composing: () => false,
  };
}
