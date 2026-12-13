import { create } from 'zustand'
import { persist } from 'zustand/middleware'

/** 主题模式：auto 跟随系统，light / dark 为手动指定。 */
export type ThemeMode = 'auto' | 'light' | 'dark'

interface ThemeState {
  mode: ThemeMode
  setMode: (mode: ThemeMode) => void
  cycle: () => void
}

const ORDER: ThemeMode[] = ['auto', 'light', 'dark']

export const useTheme = create<ThemeState>()(
  persist(
    (set, get) => ({
      mode: 'auto',
      setMode: (mode) => set({ mode }),
      cycle: () => set({ mode: ORDER[(ORDER.indexOf(get().mode) + 1) % ORDER.length] }),
    }),
    { name: 'qx.theme' },
  ),
)

const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null

/** 把当前模式解析成实际主题并写到 <html data-theme>，同时更新浏览器地址栏颜色。 */
export function applyTheme(mode: ThemeMode) {
  const dark = mode === 'dark' || (mode === 'auto' && !!media?.matches)
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', dark ? '#0c0c0e' : '#ffffff')
}

/** 启动时立即应用，并在系统主题变化时（auto 模式）跟随。 */
export function initTheme() {
  applyTheme(useTheme.getState().mode)
  useTheme.subscribe((s) => applyTheme(s.mode))
  media?.addEventListener('change', () => {
    if (useTheme.getState().mode === 'auto') applyTheme('auto')
  })
}
