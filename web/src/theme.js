// Theme helper: supports 'dark' and 'light' with localStorage persistence
// and system-preference fallback. Safe to import in Node unit tests.

export const THEME_KEY = 'mitti_theme'

export function normalizeTheme(value) {
  return value === 'light' || value === 'dark' ? value : null
}

export function resolveInitialTheme({ stored = null, prefersLight = false } = {}) {
  const explicit = normalizeTheme(stored)
  if (explicit) return explicit
  return prefersLight ? 'light' : 'dark'
}

export function readStoredTheme(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    return storage ? normalizeTheme(storage.getItem(THEME_KEY)) : null
  } catch {
    return null
  }
}

export function detectInitialTheme() {
  const stored = readStoredTheme()
  let prefersLight = false
  try {
    prefersLight =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: light)').matches
  } catch {
    prefersLight = false
  }
  return resolveInitialTheme({ stored, prefersLight })
}

export function themeColorMeta(theme) {
  return theme === 'light' ? '#ffffff' : '#000000'
}

export function applyTheme(theme, doc = typeof document !== 'undefined' ? document : null) {
  const next = normalizeTheme(theme) || 'dark'
  if (doc && doc.documentElement) {
    doc.documentElement.setAttribute('data-theme', next)
    doc.documentElement.style.colorScheme = next
    const meta = doc.querySelector('meta[name="theme-color"]')
    if (meta) meta.setAttribute('content', themeColorMeta(next))
  }
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(THEME_KEY, next)
  } catch {
    /* ignore storage errors in restricted webviews */
  }
  return next
}

export function nextTheme(current) {
  return current === 'light' ? 'dark' : 'light'
}
