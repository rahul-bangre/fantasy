import { useSyncExternalStore } from 'react'

/**
 * Light or dark.
 *
 * The app follows the device until someone presses the switch, and goes back to
 * following it once the switch and the device agree again. So there is no third
 * "automatic" setting to explain, and nobody is stuck in dark at noon because
 * they pressed a button at midnight.
 *
 * index.html sets the same attribute before first paint, from the same key, so
 * a dark page never flashes white on the way in.
 */
export type Theme = 'light' | 'dark'

const KEY = 'theme'
/** The header's own colour, for the strip of browser around the page. */
const CHROME: Record<Theme, string> = { light: '#FFFFFF', dark: '#1B211F' }

const device = window.matchMedia('(prefers-color-scheme: dark)')
const deviceTheme = (): Theme => (device.matches ? 'dark' : 'light')

const listeners = new Set<() => void>()
// Kept here as well as in storage: private browsing can refuse the write, and
// the switch still has to work until the tab closes.
let chosen = read()

function read (): Theme | null {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch { return null }
}

const current = (): Theme => chosen ?? deviceTheme()

function apply () {
  const theme = current()
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', CHROME[theme])
  listeners.forEach(fn => fn())
}

export function setTheme (theme: Theme) {
  chosen = theme === deviceTheme() ? null : theme
  try {
    if (chosen) localStorage.setItem(KEY, chosen)
    else localStorage.removeItem(KEY)
  } catch { /* nothing to remember it with */ }
  apply()
}

device.addEventListener('change', apply)
// The same league open in two tabs should not disagree.
window.addEventListener('storage', e => { if (e.key === KEY) { chosen = read(); apply() } })
apply()

export const useTheme = () => useSyncExternalStore(
  fn => { listeners.add(fn); return () => { listeners.delete(fn) } },
  current)
