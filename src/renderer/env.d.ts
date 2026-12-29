/// <reference types="vite/client" />
import type { ShieldApi } from '../shared/ipc'

declare global {
  interface Window {
    readonly shield: ShieldApi
  }
}
