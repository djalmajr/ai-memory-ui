import { renderMarkdown } from "~/components/markdown";

/** Contexto do leitor, repassado ao `renderMarkdown` dos dois textos. */
export interface VisualFitEnv {
  basePath?: string;
  pagePath?: string;
  project?: string;
  workspace?: string;
}

/** O texto fora e dentro de código entre crases, na ordem. Uma crase escapada
 * não abre código. Anda uma vez só pelo texto: crases sem par não o fazem reler. */
function splitCode(markdown: string): Array<{ code: boolean; text: string }> {
  const runs = new Map<number, number[]>();
  for (const { 0: run, index } of markdown.matchAll(/`+/g)) {
    const known = runs.get(run.length);
    if (known) known.push(index);
    else runs.set(run.length, [index]);
  }
  const parts: Array<{ code: boolean; text: string }> = [];
  const next = new Map<number, number>();
  const opener = /\\[\s\S]|`+/g;
  let from = 0;
  for (let found = opener.exec(markdown); found; found = opener.exec(markdown)) {
    const size = found[0].length;
    if (found[0][0] !== "`") continue;
    const closers = runs.get(size) ?? [];
    let at = next.get(size) ?? 0;
    while (at < closers.length && closers[at]! < opener.lastIndex) at += 1;
    next.set(size, at);
    if (at === closers.length) continue;
    const end = closers[at]! + size;
    parts.push({ code: false, text: markdown.slice(from, found.index) }, { code: true, text: markdown.slice(found.index, end) });
    from = opener.lastIndex = end;
  }
  parts.push({ code: false, text: markdown.slice(from) });
  return parts;
}

/**
 * Devolve `\[\[alvo\]\]` (o que o serializador do TipTap escreve) à forma
 * `[[alvo]]`, que o leitor e o motor entendem como link. Dentro do par saem
 * também os escapes do caminho e do rótulo. Código não muda.
 */
export function restoreWikilinks(markdown: string): string {
  return splitCode(markdown)
    .map(({ code, text }) =>
      code
        ? text
        : text.replace(/\\\[\\\[([^\n]{1,1000}?)\\\]\\\]|\\[\s\S]/g, (whole, target?: string) =>
            target === undefined ? whole : `[[${unescape(target)}]]`,
          ),
    )
    .join("");
}

function unescape(text: string): string {
  // Dentro do link, `\|` fica: ele separa o caminho do rótulo, e a barra
  // pertence à sintaxe que o leitor e o motor entendem.
  return text
    .replace(/\\([!-/:-@[-`{-~])/g, (whole, char: string) => (char === "|" ? whole : char))
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
}

const BLOCK = /^(?:BLOCKQUOTE|BODY|DIV|H[1-6]|HR|LI|OL|P|PRE|TABLE|UL)$/;

/** O HTML do leitor sem o espaço que não aparece: entre blocos ele some, no
 * texto corrido qualquer sequência vale um espaço. Em código ele conta. */
function canonicalHtml(markdown: string, env: VisualFitEnv): string {
  const { body } = new DOMParser().parseFromString(renderMarkdown(markdown, env), "text/html");
  // Lista com e sem linha em branco entre os itens valem o mesmo: o parágrafo
  // que abre o item equivale ao texto solto. Um segundo parágrafo conta.
  for (const first of body.querySelectorAll("li > p:first-child")) {
    for (const beside of [first.previousSibling, first.nextSibling]) {
      if (beside?.nodeType === Node.TEXT_NODE && !beside.textContent!.trim()) beside.remove();
    }
    if (!first.previousSibling) first.replaceWith(...first.childNodes);
  }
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

/** O texto fora dos blocos cercados, e o que cada cerca traz depois das crases:
 * o leitor só usa a linguagem. */
function outsideFences(markdown: string): { infos: string; prose: string } {
  const infos: string[] = [];
  const prose: string[] = [];
  let fence = "";
  for (const line of markdown.split(/\r?\n/)) {
    const [, marker, info] = /^[ \t>]*(?:(?:[-*+]|\d+[.)])[ \t]+)*(`{3,}|~{3,})(.*)$/.exec(line) ?? [];
    if (fence) {
      if (marker && !info!.trim() && marker[0] === fence[0] && marker.length >= fence.length) fence = "";
    } else if (marker && !(marker[0] === "`" && info!.includes("`"))) {
      fence = marker;
      infos.push(info!.trim());
    } else prose.push(line);
  }
  return { infos: infos.join("\n"), prose: prose.join("\n") };
}

/** O que o leitor não mostra e o editor visual perde: notas de rodapé e
 * definições de link (`[id]: alvo`, também usadas como comentário). */
function hidden(prose: string): boolean {
  // Colchete escapado é texto comum: `\[^1]` não é nota.
  const text = splitCode(prose)
    .map((part) => (part.code ? "" : part.text.replace(/\\[^\n]/g, "")))
    .join("");
  return /\[\^[^\]\n]{1,1000}\]|^ {0,3}\[[^\]\n]{1,1000}\]:/m.test(text);
}

/**
 * A página cabe no modo visual quando o leitor da tela faz o mesmo HTML do
 * texto lido e do texto que o editor visual escreveria. Não é lista de
 * sintaxes: o que o TipTap perde muda o HTML e reprova. O que o leitor não
 * mostra é conferido à parte. Na dúvida, não cabe.
 */
export function fitsVisual(source: string, written: string, env: VisualFitEnv = {}): boolean {
  try {
    const read = outsideFences(source);
    return (
      !hidden(read.prose) &&
      read.infos === outsideFences(written).infos &&
      canonicalHtml(source, env) === canonicalHtml(written, env)
    );
  } catch {
    return false;
  }
}
