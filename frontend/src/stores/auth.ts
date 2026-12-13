import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { setToken } from '@/lib/api'
import type { Site, User } from '@/lib/types'

interface AuthState {
  token: string
  user: User | null
  expiresAt: string | null
  site: Site
  setAuth: (payload: { token: string; user: User; expires_at: string; site: Site }) => void
  setSite: (site: Site) => void
  updateUser: (user: User) => void
  clear: () => void
}

const EMPTY_SITE: Site = { school_name: '学校团委', logo_path: '', favicon_path: '' }

export const useAuth = create<AuthState>()(
  persist(
    (set) => ({
      token: '',
      user: null,
      expiresAt: null,
      site: EMPTY_SITE,
      setAuth: ({ token, user, expires_at, site }) => {
        setToken(token)
        set({ token, user, expiresAt: expires_at, site })
      },
      setSite: (site) => set({ site }),
      updateUser: (user) => set({ user }),
      clear: () => {
        setToken('')
        set({ token: '', user: null, expiresAt: null })
      },
    }),
    { name: 'qx.auth' },
  ),
)

export function roleHome(role?: string): string {
  return role === 'secretary' || role === 'member' || role === 'activist' ? '/work' : '/app/dashboard'
}
