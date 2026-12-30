export type Theme = 'light' | 'dark' | 'system'

function readInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'dark'
  try {
    const raw = localStorage.getItem('theme')
    if (!raw) return 'dark'
    const parsed = raw.startsWith('"') ? JSON.parse(raw) : raw
    if (parsed === 'light' || parsed === 'dark' || parsed === 'system') return parsed
  } catch {
    // Fallback to dark default if storage is unavailable
  }
  return 'dark'
}

class ThemeStore {
  current = $state<Theme>(readInitialTheme())

  get resolved(): 'light' | 'dark' {
    if (this.current !== 'system') return this.current
    if (typeof window === 'undefined') return 'dark'
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }

  set(next: Theme) {
    this.current = next
    this.apply()
  }

  toggle() {
    this.set(this.resolved === 'dark' ? 'light' : 'dark')
  }

  apply() {
    if (typeof document === 'undefined') return
    const isDark = this.resolved === 'dark'
    document.documentElement.classList.toggle('dark', isDark)
    try {
      localStorage.setItem('theme', this.current)
    } catch {
      // Ignore private-mode storage errors
    }
  }
}

export const theme = new ThemeStore()
