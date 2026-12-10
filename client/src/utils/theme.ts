export type ThemeMode = 'light' | 'dark'

export const THEME_STORAGE_KEY = 'tutorhub:theme'

/** Reads persisted theme preference safely; falls back to light mode. */
export function getInitialTheme(): ThemeMode {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY)
    return stored === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

/** Applies the active theme to <html> and persists it in localStorage. */
export function applyTheme(theme: ThemeMode): void {
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('data-theme', theme)
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Storage unavailable (e.g. privacy mode); theme still applies for the session.
  }
}
