import { createSignal, onSettled } from "solid-js"

const MOBILE_BREAKPOINT = 1024

export function useIsMobile(fallback = false) {
  const query = `(max-width: ${MOBILE_BREAKPOINT - 1}px)`
  const [isMobile, setIsMobile] = createSignal(
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia(query).matches
      : fallback,
  )
  onSettled(() => {
    const mql = window.matchMedia(query)
    const onChange = (event: MediaQueryListEvent | MediaQueryList) => {
      setIsMobile(event.matches)
    }
    mql.addEventListener("change", onChange)
    onChange(mql)
    return () => mql.removeEventListener("change", onChange)
  })
  return isMobile
}
