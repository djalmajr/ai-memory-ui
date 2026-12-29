// Menção a páginas com `@` no modo visual: o nó `[[link]]` do TipTap, o
// adaptador de campo que o TriggerMenu lê e escreve, e as regras do alvo.
// A busca continua sendo `findMentions` (assistant-mentions.ts); aqui só
// entra quem o `resolveWikilink` do leitor alcança.

import type { Editor } from "@tiptap/core";
import type { JSONContent } from "@tiptap/core";
import { Node } from "@tiptap/core";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { NodeSelection, Plugin, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { TextEditorAdapter, TextRange } from "@ui-sdk/solid/trigger-menu";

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
    // Só o texto do link: o endereço e o rótulo saem dele, e nada que venha em
    // HTML colado os troca.
    addAttributes() {
      return { raw: { default: "", parseHTML: (element: HTMLElement) => element.dataset.raw } };
    },
    parseHTML() {
      return [
        {
          tag: "a.wikilink",
          getAttrs: (element) => wikilinkAttrsFor(element.dataset.raw ?? "", env) !== null && null,
        },
      ];
    },
    renderHTML({ node }) {
      const link = wikilinkAttrsFor(node.attrs.raw, env);
      return ["a", { class: "wikilink", "data-raw": node.attrs.raw, href: link?.href, title: link?.path }, link?.label ?? node.attrs.raw];
    },
    renderText({ node }) {
      return wikilinkAttrsFor(node.attrs.raw, env)?.label ?? node.attrs.raw;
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
                tr.replaceWith(from, to, state.schema.nodes.wikilink!.create({ raw: attrs.raw }, null, node.marks));
              }
              return false;
            });
            return tr.docChanged ? tr : null;
          },
        }),
      ];
    },
    addNodeView() {
      return ({ node, getPos, editor }) => {
        const link = wikilinkAttrsFor(node.attrs.raw, env);
        const element = document.createElement("a");
        element.className = "wikilink";
        element.dataset.raw = node.attrs.raw;
        element.textContent = link?.label ?? node.attrs.raw;
        if (link) {
          element.href = link.href;
          element.title = link.path;
        }
        element.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          if (event.metaKey || event.ctrlKey) {
            if (link) window.open(link.href, "_blank", "noopener");
            return;
          }
          const pos = getPos();
          if (typeof pos !== "number") return;
          editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, pos)));
          editor.view.focus();
        });
        return { dom: element, stopEvent: () => true };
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
// Os offsets são as posições do próprio ProseMirror: nada é convertido, então
// escolher substitui exatamente o que foi digitado, em qualquer bloco.

const programmatic = new WeakSet<Editor>();

function dispatchOwn(editor: Editor, tr: Transaction): void {
  programmatic.add(editor);
  try {
    editor.view.dispatch(tr);
  } finally {
    programmatic.delete(editor);
  }
}

/** Insere o nó escolhido no lugar de `@consulta`, com um espaço depois, a não
 * ser que já haja um. O cursor fica depois do espaço. */
export function insertWikilinkPick(editor: Editor, { end, start }: TextRange, attrs: WikilinkAttrs): void {
  const { doc, schema, tr } = editor.state;
  const $end = doc.resolve(end);
  const spaced = /^\s/.test($end.nodeAfter?.text ?? "");
  tr.replaceWith(start, end, schema.nodes.wikilink!.create({ raw: attrs.raw }, null, doc.resolve(start).marks()));
  if (!spaced) tr.insertText(" ", start + 1);
  dispatchOwn(editor, tr.setSelection(TextSelection.create(tr.doc, start + 2)));
}

/** O que mudou entre dois documentos, ou `null`. O TriggerMenu só usa o
 * tamanho de `inserted`, que aqui tem de valer em posições. */
function changeBetween(before: ProseNode, after: ProseNode): { inserted: string; range: TextRange } | null {
  const start = before.content.findDiffStart(after.content);
  const ends = before.content.findDiffEnd(after.content);
  if (start === null || !ends) return null;
  const overlap = Math.max(0, start - Math.min(ends.a, ends.b));
  const size = ends.b + overlap - start;
  const inserted = after.textBetween(start, start + size, "\n", "\uFFFC").padEnd(size, "\n").slice(0, size);
  return { inserted, range: { end: ends.a + overlap, start } };
}

/** O campo do TriggerMenu sobre o TipTap. `takesBlocks` diz se o bloco do
 * cursor pode virar outro pelo `/`; em código, nenhum gatilho vale. */
export function tiptapMentionAdapter(
  getEditor: () => Editor | undefined,
  takesBlocks: (state: EditorState) => boolean = () => false,
): TextEditorAdapter {
  let composing = false;
  return {
    get element() {
      return getEditor()?.view.dom;
    },
    textBefore(length) {
      const editor = getEditor();
      if (!editor?.isFocused || !(editor.state.selection instanceof TextSelection)) return null;
      const { $from, empty } = editor.state.selection;
      if (!empty || $from.parent.type.spec.code || $from.marks().some((mark) => mark.type.name === "code")) return null;
      // Só o bloco do cursor. A abertura dele, que ocupa uma posição, lê como
      // quebra: o `@` no começo do bloco também abre a lista.
      const read = `\n${$from.parent.textBetween(0, $from.parentOffset, null, (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "\uFFFC"))}`;
      // O `/` só vale no começo de um bloco que pode virar outro. Os demais
      // começos de linha leem como outro caractere, do mesmo tamanho.
      const text = read.replace(/\n\//g, (found, at: number) => (at === 0 && takesBlocks(editor.state) ? found : "\n\uFFFC"));
      const cut = Math.max(0, text.length - length);
      return { offset: $from.start() - 1 + cut, text: text.slice(cut) };
    },
    selection() {
      const editor = getEditor();
      if (!editor?.isFocused) return null;
      const { from, to } = editor.state.selection;
      return { end: to, start: from };
    },
    rectAt(offset) {
      const editor = getEditor();
      if (!editor || offset > editor.state.doc.content.size) return null;
      const rect = editor.view.coordsAtPos(offset);
      return { height: rect.bottom - rect.top, width: rect.right - rect.left, x: rect.left, y: rect.top };
    },
    replace({ end, start }, content) {
      const editor = getEditor();
      if (editor) dispatchOwn(editor, editor.state.tr.insertText(typeof content === "string" ? content : content.label, start, end));
    },
    subscribe(listener) {
      const editor = getEditor();
      if (!editor) return () => {};
      const { dom } = editor.view;
      let seen = editor.state.doc;
      const follow = () => {
        // Durante a composição (acento, IME) espera o texto final.
        if (composing) return;
        const change = changeBetween(seen, editor.state.doc);
        seen = editor.state.doc;
        listener(change ? { ...change, type: "input", user: !programmatic.has(editor) } : { type: "selection" });
      };
      const onCompositionStart = () => {
        composing = true;
        listener({ type: "compositionstart" });
      };
      const onCompositionEnd = () => {
        composing = false;
        listener({ type: "compositionend" });
        follow();
      };
      editor.on("transaction", follow);
      dom.addEventListener("compositionstart", onCompositionStart);
      dom.addEventListener("compositionend", onCompositionEnd);
      return () => {
        composing = false;
        editor.off("transaction", follow);
        dom.removeEventListener("compositionstart", onCompositionStart);
        dom.removeEventListener("compositionend", onCompositionEnd);
      };
    },
    composing: () => composing,
  };
}
