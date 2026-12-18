/* @refresh reload */
import { QueryClient, QueryClientProvider } from '@tanstack/solid-query'
import { RouterProvider } from '@tanstack/solid-router'
import './index.css'
import { clearLegacyCredential } from './lib/auth'
import { stripLegacyWebPrefix } from './lib/web-prefix'
import { createAppRouter } from './router'
import { Errored, Loading } from 'solid-js'
import { render } from '@solidjs/web'

clearLegacyCredential()

const root = document.getElementById('root')
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      gcTime: 5 * 60 * 1000,
      retry: 1,
      staleTime: 15 * 1000,
    },
  },
})
// Derive the router basepath from the server-injected `<base href>` (the
// engine's `/web` handler injects it dynamically per AI_MEMORY_BASE_PATH /
// web slug). E.g. `/wiki/web/` -> `/wiki/web`, `/web/` -> `/web`, `/` ->
// undefined.
//
// Look the element up explicitly instead of via `document.baseURI`: when
// there's no `<base>` tag (typical in `vite dev`, where vite serves
// index.html as-is without engine injection), `document.baseURI` falls back
// to `location.href` per the HTML spec — and the current page path gets
// adopted as basepath, breaking F5 (router thinks it's at root and shows
// home; subsequent clicks concatenate URLs).
const baseEl = document.querySelector('base')
const basepath = baseEl
  ? new URL(baseEl.href).pathname.replace(/\/+$/, '') || undefined
  : undefined

// F1: quando o engine serve o app na raiz da origem (`<base href="/">`, sem
// `AI_MEMORY_BASE_PATH`), URLs legadas/externas `/web…` precisam abrir as
// mesmas telas das da raiz. Reescreve o URL (preservando query e hash) antes
// de o router ler a location. Com `<base href="/web">` o router já roda sob
// `/web` e isto NÃO deve disparar (basepath !== undefined).
if (basepath === undefined) {
  const normalized = stripLegacyWebPrefix(
    window.location.pathname,
    window.location.search,
    window.location.hash,
  )
  if (normalized !== null) {
    window.history.replaceState(window.history.state, '', normalized)
  }
}

// F3 (rodada 2): a criação do roteador — com todas as opções (escrita da
// busca sem aspas, parse próprio da busca, scroll restoration) — vive em
// `src/router.ts`, testada por `src/router.test.tsx` com histórico de
// memória. O basepath continua vindo do `<base href>` injetado pelo engine.
const router = createAppRouter({ basepath })

declare module '@tanstack/solid-router' {
  interface Register {
    router: typeof router
  }
}

if (!root) {
  throw new Error('Root element not found')
}

render(
  () => (
    <QueryClientProvider client={queryClient}>
      <Errored
        fallback={(error) => (
          <div class="grid min-h-screen place-items-center text-sm text-destructive" role="alert">
            {String(error())}
          </div>
        )}
      >
        <Loading fallback={<div class="grid min-h-screen place-items-center text-sm text-muted-foreground">Loading memory UI</div>}>
          <RouterProvider router={router} />
        </Loading>
      </Errored>
    </QueryClientProvider>
  ),
  root,
)
