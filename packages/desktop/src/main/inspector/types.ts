export interface ActiveAppSignal {
  bundleId: string
  appName: string
  windowTitle: string
  timestamp: number
}

export interface ClipboardSignal {
  hasText: boolean
  textLength: number
  looksLikeUrl: boolean
  looksLikeCode: boolean
  timestamp: number
}

export interface UserSnapshot {
  activeApp: ActiveAppSignal | null
  clipboard: ClipboardSignal | null
  timestamp: number
}
