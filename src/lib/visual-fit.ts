import { renderMarkdown } from "~/components/markdown";

/** Contexto do leitor, repassado ao `renderMarkdown` dos dois textos. */
export interface VisualFitEnv {
  basePath?: string;
  pagePath?: string;
  project?: string;
  workspace?: string;
}

// Trecho de código (cercado ou entre crases) | link escapado | outro escape.
// A ordem importa: o que está em código é literal, e uma crase escapada não
// abre código.
const ESCAPED = /(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\\\[\\\[([^\n]+?)\\\]\\\]|\\[\s\S]/g;

/**
 * Devolve `\[\[alvo\]\]` (o que o serializador do TipTap escreve) à forma
 * `[[alvo]]`, que o leitor e o motor entendem como link. Dentro do par saem
 * também os escapes do caminho e do rótulo. Código não muda.
 */
export function restoreWikilinks(markdown: string): string {
  return markdown.replace(ESCAPED, (whole, _ticks, target?: string) =>
    target === undefined ? whole : `[[${unescape(target)}]]`,
  );
}

function unescape(text: string): string {
  return text
    .replace(/\\([!-/:-@[-`{-~])/g, "$1")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

const BLOCK = /^(?:BLOCKQUOTE|BODY|DIV|H[1-6]|HR|LI|OL|P|PRE|TABLE|UL)$/;

/** O HTML do leitor sem o espaço que não aparece: entre blocos ele some, no
 * texto corrido qualquer sequência vale um espaço. Em código ele conta. */
function canonicalHtml(markdown: string, env: VisualFitEnv): string {
  const { body } = new DOMParser().parseFromString(renderMarkdown(markdown, env), "text/html");
  const texts = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const drop: Node[] = [];
  for (let node = texts.nextNode(); node; node = texts.nextNode()) {
    if (node.parentElement!.closest("pre, code")) continue;
    const text = node.textContent!.replace(/\s+/g, " ");
    const beside = [node.previousSibling, node.nextSibling].some((one) => one && BLOCK.test(one.nodeName));
    if (text === " " && (beside || /^(?:BLOCKQUOTE|BODY|OL|UL)$/.test(node.parentNode!.nodeName))) drop.push(node);
    else node.textContent = text;
  }
  for (const node of drop) node.parentNode!.removeChild(node);
  return body.innerHTML;
}

/** O que o leitor não mostra e o editor visual perde: notas de rodapé e
 * definições de link (`[id]: alvo`, também usadas como comentário). */
function hidden(markdown: string): boolean {
  const prose = markdown.replace(/^ *(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ *\1[`~]* *$|$(?![\s\S]))/gm, "").replace(/(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g, "");
  return /\[\^[^\]\n]+\]|^ {0,3}\[[^\]\n]+\]:/m.test(prose);
}

/** O que vem depois das crases: o leitor só usa a linguagem. */
const fences = (markdown: string) =>
  [...markdown.matchAll(/^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(?:`{3,}|~{3,})[ \t]*([^\s`][^`\n]*)$/gm)].map((found) => found[1]!.trim()).join("\n");

/**
 * A página cabe no modo visual quando o leitor da tela faz o mesmo HTML do
 * texto lido e do texto que o editor visual escreveria. Não é lista de
 * sintaxes: o que o TipTap perde muda o HTML e reprova. O que o leitor não
 * mostra é conferido à parte. Na dúvida, não cabe.
 */
export function fitsVisual(source: string, written: string, env: VisualFitEnv = {}): boolean {
  try {
    return (
      !hidden(source) &&
      fences(source) === fences(written) &&
      canonicalHtml(source, env) === canonicalHtml(written, env)
    );
  } catch {
    return false;
  }
}
