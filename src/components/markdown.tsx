import hljs from "highlight.js/lib/core";
import bash from "highlight.js/lib/languages/bash";
import css from "highlight.js/lib/languages/css";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import diff from "highlight.js/lib/languages/diff";
import go from "highlight.js/lib/languages/go";
import json from "highlight.js/lib/languages/json";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import rust from "highlight.js/lib/languages/rust";
import sql from "highlight.js/lib/languages/sql";
import toml from "highlight.js/lib/languages/ini";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import yaml from "highlight.js/lib/languages/yaml";
import MarkdownIt from "markdown-it";
import { createEffect, createMemo, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";

import { bindProseScrollAreas } from "~/components/scroll-area";
import { cn } from "~/lib/utils";
import * as m from "~/paraglide/messages";

// Linguagens curadas (corta o bundle vs. o highlight.js completo).
for (const [name, lang] of Object.entries({
  bash,
  css,
  diff,
  dockerfile,
  go,
  html: xml,
  javascript: typescript,
  json,
  markdown,
  python,
  rust,
  shell: bash,
  sql,
  toml,
  ts: typescript,
  typescript,
  yaml,
  yml: yaml,
})) {
  hljs.registerLanguage(name, lang);
}

function escapeHtml(value: string): string {
  return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

/** Valor de atributo: além do `escapeHtml`, as aspas que fechariam o valor. */
function escapeAttr(value: string): string {
  return escapeHtml(value).replaceAll('"', "&quot;");
}

// Syntax highlight via highlight.js. Standalone (não referencia `md`) para o TS
// inferir o tipo de `md` sem ciclo.
function highlight(code: string, lang: string): string {
  if (lang && hljs.getLanguage(lang)) {
    try {
      const out = hljs.highlight(code, { language: lang }).value;
      return `<pre class="hljs"><code class="language-${lang}">${out}</code></pre>`;
    } catch {
      // cai no escape abaixo
    }
  }
  return `<pre class="hljs"><code>${escapeHtml(code)}</code></pre>`;
}

// `html: false` neutraliza HTML embutido (XSS-safe p/ conteúdo de wiki).
const md: MarkdownIt = new MarkdownIt({
  breaks: false,
  highlight,
  html: false,
  linkify: true,
  typographer: true,
});

// Só linkifica URLs com esquema explícito (http/https/mailto/…). Sem isto, o
// "fuzzy link" do linkify-it transforma qualquer token tipo-domínio em link
// externo — ex.: um título "…Funcionais.md" virava `http://funcionais.md/`
// (`.md` é TLD da Moldávia) e `foo.com` no texto idem. Wikis têm `.md`/nomes de
// arquivo no corpo o tempo todo, então o fuzzy gera links externos falsos.
md.linkify.set({ fuzzyLink: false });

/** Contexto passado via `md.render(src, env)` para resolver wikilinks. */
interface WikiEnv {
  workspace?: string;
  project?: string;
  /** Path da página sendo renderizada (ex.: `business/analise-escopo-rfs.md`).
   *  Resolve links Markdown relativos `[texto](./outra.md)` contra o dir dela. */
  pagePath?: string;
  /** Basepath do router (ex.: `/wiki/web`), derivado do `<base href>`. */
  basePath?: string;
}

interface ResolvedWikilink {
  href: string;
  label: string;
  workspace: string;
  project: string;
  path: string;
}

/**
 * Resolve um alvo `[[…]]` (texto interno, sem colchetes) em href de rota +
 * label. Espelha o extrator de links da engine: aceita `[[path]]`,
 * `[[path|label]]`, `[[project:path]]` e `[[workspace/project:path]]`.
 * Retorna `null` p/ alvos vazios, externos, com traversal, ou sem contexto.
 */
export function resolveWikilink(raw: string, env: WikiEnv): ResolvedWikilink | null {
  const bar = raw.indexOf("|");
  const target = (bar >= 0 ? raw.slice(0, bar) : raw).trim();
  const explicitLabel = bar >= 0 ? raw.slice(bar + 1).trim() : "";
  if (!target) return null;

  const lower = target.toLowerCase();
  if (
    target.includes("://") ||
    target.startsWith("#") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:") ||
    lower.startsWith("data:") ||
    lower.startsWith("javascript:")
  ) {
    return null;
  }

  // Qualificador de escopo opcional `[workspace/]project:`.
  let workspace = env.workspace;
  let project = env.project;
  let pathPart = target;
  const colon = target.indexOf(":");
  if (colon > 0) {
    const scope = target.slice(0, colon).trim();
    if (scope && /^[A-Za-z0-9._/-]+$/.test(scope)) {
      const slash = scope.indexOf("/");
      if (slash >= 0) {
        const w = scope.slice(0, slash).trim();
        const p = scope.slice(slash + 1).trim();
        if (p) {
          workspace = w;
          project = p;
          pathPart = target.slice(colon + 1).trim();
        }
      } else {
        project = scope;
        pathPart = target.slice(colon + 1).trim();
      }
    }
  }
  if (!workspace || !project) return null;

  let path = pathPart.split(/[#?]/)[0]?.trim() ?? "";
  if (!path || path.includes("..") || path.includes("\\")) return null;
  const lastSeg = path.split("/").pop() ?? "";
  if (!lastSeg.includes(".")) path += ".md";

  const enc = encodeURIComponent;
  const encPath = path.split("/").map(enc).join("/");
  const base = env.basePath ?? "";
  const href = `${base}/s/${enc(workspace)}/${enc(project)}/pages/${encPath}`;
  return { href, label: explicitLabel || target, workspace, project, path };
}

/**
 * Resolve um link Markdown **relativo** (`[t](./outra.md)`, `[t](../x/y.md)`)
 * contra o diretório da página atual, virando rota in-app. Diferente de
 * `resolveWikilink` (que é relativo à RAIZ do projeto): um `[texto](path)` do
 * Markdown é relativo à página que o contém. Sem isto, o navegador resolve o
 * href cru contra o `<base href>` (`/wiki/web/`) e cai em `/wiki/web/<arquivo>`
 * — fora da rota do projeto. Retorna `null` (deixa o href cru) para links
 * externos / absolutos / âncora, alvos não-`.md`, traversal além da raiz, ou
 * sem contexto de página/escopo.
 */
export function resolveRelativeDocLink(href: string, env: WikiEnv): ResolvedWikilink | null {
  if (!href) return null;
  const lower = href.toLowerCase();
  if (
    href.startsWith("/") ||
    href.startsWith("#") ||
    href.includes("://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:") ||
    lower.startsWith("data:") ||
    lower.startsWith("javascript:")
  ) {
    return null;
  }
  // `pagePath` ausente (`undefined`) = sem contexto (href cru); `""` = raiz
  // do projeto (contexto do painel do assistente, sem página atual).
  if (env.pagePath === undefined || !env.workspace || !env.project) return null;

  const pathPart = href.split(/[#?]/)[0] ?? "";
  // Só reescreve links de PÁGINA (`.md`); imagens/assets relativos ficam crus.
  if (!pathPart.toLowerCase().endsWith(".md") || pathPart.includes("\\")) return null;

  // Resolve relativo ao diretório da página atual.
  const pageDir = env.pagePath.includes("/")
    ? env.pagePath.slice(0, env.pagePath.lastIndexOf("/"))
    : "";
  const segs = pageDir ? pageDir.split("/") : [];
  for (const seg of pathPart.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (segs.length === 0) return null; // traversal além da raiz do projeto
      segs.pop();
      continue;
    }
    segs.push(seg);
  }
  const path = segs.join("/");
  if (!path) return null;

  const enc = encodeURIComponent;
  const encPath = path.split("/").map(enc).join("/");
  const base = env.basePath ?? "";
  const routeHref = `${base}/s/${enc(env.workspace)}/${enc(env.project)}/pages/${encPath}`;
  return { href: routeHref, label: "", workspace: env.workspace, project: env.project, path };
}

/** Link relativo que termina em `/` é uma pasta da wiki, não uma página. */
export function resolveRelativeDirLink(
  href: string,
  env: WikiEnv,
): { href: string; prefix: string; project: string; workspace: string } | null {
  if (!href || env.pagePath === undefined || !env.workspace || !env.project) return null;
  const lower = href.toLowerCase();
  if (
    href.startsWith("/") ||
    href.startsWith("#") ||
    href.includes("://") ||
    lower.startsWith("mailto:") ||
    lower.startsWith("tel:") ||
    lower.startsWith("data:") ||
    lower.startsWith("javascript:")
  ) {
    return null;
  }
  const pathPart = href.split(/[#?]/)[0] ?? "";
  if (!pathPart.endsWith("/") || pathPart.includes("\\")) return null;

  const pageDir = env.pagePath.includes("/")
    ? env.pagePath.slice(0, env.pagePath.lastIndexOf("/"))
    : "";
  const segs = pageDir ? pageDir.split("/") : [];
  for (const seg of pathPart.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (segs.length === 0) return null;
      segs.pop();
      continue;
    }
    segs.push(seg);
  }
  const prefix = segs.length > 0 ? `${segs.join("/")}/` : "";
  const enc = encodeURIComponent;
  const base = env.basePath ?? "";
  const query = prefix ? `?q=${enc(prefix)}` : "";
  const routeHref = `${base}/s/${enc(env.workspace)}/${enc(env.project)}${query}`;
  return { href: routeHref, prefix, project: env.project, workspace: env.workspace };
}

// Regra inline: reescreve `[[…]]` em links de rota ANTES da regra `link`
// (markdown-it consome `[` como link/ref). Carrega ws/proj/path em data-attrs
// p/ o handler de clique fazer soft-nav; o href é fallback (nova aba / sem JS).
md.inline.ruler.before("link", "wikilink", (state, silent) => {
  const src = state.src;
  const start = state.pos;
  if (src.charCodeAt(start) !== 0x5b || src.charCodeAt(start + 1) !== 0x5b) {
    return false;
  }
  const close = src.indexOf("]]", start + 2);
  if (close < 0) return false;
  const resolved = resolveWikilink(src.slice(start + 2, close), (state.env as WikiEnv) ?? {});
  if (!resolved) return false; // deixa a regra `link`/texto tratar
  if (!silent) {
    const open = state.push("link_open", "a", 1);
    open.attrSet("href", resolved.href);
    open.attrSet("class", "wikilink");
    open.attrSet("data-ws", resolved.workspace);
    open.attrSet("data-proj", resolved.project);
    open.attrSet("data-path", resolved.path);
    const text = state.push("text", "", 0);
    text.content = resolved.label;
    state.push("link_close", "a", -1);
  }
  state.pos = close + 2;
  return true;
});

// Tarefas na leitura: item de lista que começa com `[ ] `, `[x] ` ou `[X] `
// (ou só o marcador, sem texto) vira uma caixa desativada, sem o marcador.
// Só a regra do markdown-it cria o input: `[ ]` em código, no meio do texto
// ou `[x](url)` não chega aqui — o primeiro filho do inline não é texto com
// o marcador no começo. Vale em lista com marcador e numerada, aninhada,
// dentro de citação e com parágrafo dentro do item, porque os tokens são
// planos e o item é sempre `list_item_open` seguido do primeiro `inline` dele.
md.core.ruler.after("inline", "task_list", (state) => {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.type !== "list_item_open") continue;
    let j = i + 1;
    if (tokens[j]?.type === "paragraph_open") j += 1;
    const inline = tokens[j];
    if (inline?.type !== "inline" || !inline.children?.length) continue;
    const first = inline.children[0];
    if (first.type !== "text") continue;
    const match = /^(\[[ xX]\])(?:[ \t]|$)/.exec(first.content);
    if (!match) continue;
    const checked = match[1][1] === "x" || match[1][1] === "X";
    const strip = first.content === match[1] ? first.content.length : match[1].length + 1;
    const rest = inline.children
      .map((child, index) =>
        index === 0
          ? first.content.slice(strip)
          : /^(?:code_inline|image|text|text_special)$/.test(child.type)
            ? child.content
            : /break$/.test(child.type)
              ? " "
              : "",
      )
      .join("")
      .trim();
    if (first.content.slice(strip) === "") inline.children.splice(0, 1);
    else first.content = first.content.slice(strip);
    const checkbox = new state.Token("html_inline", "", 0);
    checkbox.content =
      `<input class="task-checkbox" type="checkbox" disabled${checked ? " checked" : ""} ` +
      `aria-label="${escapeAttr(rest || m.page_edit_task_empty())}">`;
    // Filho do inline, não token solto: como token solto, o leitor põe um
    // `\n` entre o `<p>` e a caixa, e o encaixe visual compara HTML diferente.
    inline.children.unshift(checkbox);
  }
  return true;
});

// Allowlist de esquemas de link (E4a): a resposta do assistente é markdown de
// modelo — entrada não confiável. Só `http:`, `https:`, `mailto:`, relativos
// (incluindo `/raiz` e `#âncora`) e as rotas internas reescritas abaixo
// passam. `javascript:`, `data:`, `vbscript:` e esquema desconhecido (`ftp:`,
// …) perdem o href e viram texto puro. O navegador normaliza espaços e
// caracteres de controle dentro de URLs, então a sonda os remove antes de
// ler o esquema (nega o bypass `java\nscript:`).
const LINK_SAFE_SCHEME = /^(?:https?|mailto):/i;

export function isSafeLinkHref(href: string): boolean {
  const probe = href.replace(/[\u0000-\u0020]/g, "");
  const scheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:/.exec(probe);
  if (!scheme) return true; // relativo: `/path`, `#âncora`, `./x.md`.
  return LINK_SAFE_SCHEME.test(probe);
}

// Links http(s) abrem em nova aba com rel seguro; relativos (.md internos) ficam.
const defaultLinkOpen =
  md.renderer.rules.link_open ??
  ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
  const href = tokens[idx].attrGet("href") ?? "";
  if (/^https?:\/\//i.test(href)) {
    tokens[idx].attrSet("target", "_blank");
    tokens[idx].attrSet("rel", "noreferrer noopener");
    return defaultLinkOpen(tokens, idx, options, env, self);
  }
  // Links Markdown relativos `[t](./outra.md)` → rota in-app, resolvidos
  // contra o dir da página. (Os `[[wikilinks]]` da regra inline acima já têm
  // href absoluto começando com `/`, então `resolveRelativeDocLink` os ignora
  // e não há reescrita dupla.) `class="wikilink"` + data-attrs fazem o mesmo
  // soft-nav que os wikilinks (handler em PageReader).
  //
  // F2: a resolução relativa roda ANTES da allowlist de esquemas — sem isto,
  // `foo:bar.md` (dois-pontos de nome de arquivo wiki) era classificado como
  // esquema e perdia o href; em `ed598f2` ele resolve para a rota da página.
  const wikiEnv = (env as WikiEnv) ?? {};
  const rel = resolveRelativeDocLink(href, wikiEnv);
  if (rel) {
    tokens[idx].attrSet("href", rel.href);
    tokens[idx].attrSet("class", "wikilink");
    tokens[idx].attrSet("data-ws", rel.workspace);
    tokens[idx].attrSet("data-proj", rel.project);
    tokens[idx].attrSet("data-path", rel.path);
  } else {
    const dir = resolveRelativeDirLink(href, wikiEnv);
    if (dir) {
      tokens[idx].attrSet("href", dir.href);
      tokens[idx].attrSet("class", "wikilink");
      tokens[idx].attrSet("data-ws", dir.workspace);
      tokens[idx].attrSet("data-proj", dir.project);
      tokens[idx].attrSet("data-q", dir.prefix);
    }
  }
  // Depois da reescrita in-app, o href cru restante passa pela allowlist:
  // relativos/âncoras seguem; `javascript:`, `data:`, `vbscript:` e esquema
  // desconhecido (inclusive `javascript:alert(1)//x.md`, que termina em .md)
  // perdem o href e viram texto.
  const finalHref = tokens[idx].attrGet("href") ?? "";
  if (!isSafeLinkHref(finalHref)) {
    const hrefIndex = tokens[idx].attrIndex("href");
    if (hrefIndex >= 0) tokens[idx].attrs?.splice(hrefIndex, 1);
    return self.renderToken(tokens, idx, options);
  }
  return defaultLinkOpen(tokens, idx, options, env, self);
};

// Uma imagem é buscada assim que o texto aparece, sem clique. O texto pode vir
// de um modelo ou de outra pessoa: a de fora entregaria o endereço de quem lê e
// o que estivesse na URL, e a relativa seria um pedido a este servidor com a
// sessão da pessoa. Só a embutida (`data:`) aparece; a de fora vira link, e a
// relativa, que o motor não guarda, vira texto.
const defaultImage = md.renderer.rules.image!;
md.renderer.rules.image = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const src = token.attrGet("src") ?? "";
  if (/^data:image\/(?:gif|jpeg|png|webp)[;,]/i.test(src)) return defaultImage(tokens, idx, options, env, self);
  const alt = self.renderInlineAsText(token.children ?? [], options, env).trim();
  const label = escapeHtml(m.reader_image({ name: alt || src || "?" }));
  const from = escapeHtml(src);
  // Dentro de um link não cabe outro: ali fica só o texto.
  const link = tokens.slice(0, idx).findLast(({ type }) => type === "link_open" || type === "link_close");
  return link?.type !== "link_open" && /^(?:https?:)?\/\//i.test(src)
    ? `<a href="${from}" data-image="${from}" target="_blank" rel="noreferrer noopener">${label}</a>`
    : `<span data-image="${from}">${label}</span>`;
};

/**
 * Remove um bloco de frontmatter YAML no topo do corpo, se existir. A API já
 * expõe `frontmatter` estruturado em campo separado; isto cobre o caso em que o
 * `body_markdown` ainda traz o `---...---` literal.
 */
export function stripFrontmatter(source: string): string {
  if (!source.startsWith("---")) {
    return source;
  }
  const end = source.indexOf("\n---", 3);
  if (end === -1) {
    return source;
  }
  const after = source.indexOf("\n", end + 1);
  return after === -1 ? "" : source.slice(after + 1).replace(/^\s+/, "");
}

/** Tira o H1 inicial quando ele repete o título já mostrado no cabeçalho. */
export function stripLeadingTitle(source: string, title: string): string {
  const match = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(source);
  if (!match || match[1].trim() !== title.trim()) return source;
  return source.slice(match[0].length).replace(/^\s+/, "");
}

/** Renderiza markdown→HTML resolvendo wikilinks com o contexto `env`.
 * Exportado para testes (a instância `md` é privada ao módulo). */
export function renderMarkdown(source: string, env: WikiEnv = {}): string {
  return md.render(source ?? "", env);
}

/** Basepath do router derivado do `<base href>` injetado (mesma heurística do
 * `index.tsx`): `/wiki/web/` → `/wiki/web`, `/` → ``. */
function routerBasePath(): string {
  if (typeof document === "undefined") return "";
  return new URL(document.baseURI).pathname.replace(/\/+$/, "");
}

export function Markdown(props: {
  class?: string;
  source: string;
  /** Projeto da página atual — resolve wikilinks `[[path]]` sem escopo. */
  workspace?: string;
  project?: string;
  /** Path da página — resolve links relativos `[t](./outra.md)`. */
  pagePath?: string;
  /** Encaminhado ao container; usado p/ interceptar cliques em `a.wikilink`. */
  onClick?: (event: MouseEvent) => void;
}) {
  const html = createMemo(() =>
    renderMarkdown(props.source ?? "", {
      workspace: props.workspace,
      project: props.project,
      pagePath: props.pagePath,
      basePath: routerBasePath(),
    }),
  );
  const [host, setHost] = createSignal<HTMLDivElement | undefined>(undefined, { ownedWrite: true });
  const owner = getOwner();
  let stop: (() => void) | undefined;
  createEffect(
    () => ({ el: host(), markup: html() }),
    (next) => {
      stop?.();
      const el = next.el;
      stop = el ? runWithOwner(owner, () => bindProseScrollAreas(el)) : undefined;
    },
  );
  onCleanup(() => stop?.());
  return (
    <div
      ref={setHost}
      class={cn(
        "prose prose-sm max-w-none dark:prose-invert",
        "prose-code:before:content-none prose-code:after:content-none",
        props.class,
      )}
      data-testid="markdown"
      onClick={props.onClick}
      // markdown-it com html:false já escapa HTML embutido — render seguro.
      innerHTML={html()}
    />
  );
}
