import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('kywooDesktop', {
  platform: process.platform,

  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
  },

  quickInput: {
    submit: (text: string, imageDataUrls?: string[]) => ipcRenderer.send('quick-input:submit', text, imageDataUrls),
    hide: () => ipcRenderer.send('quick-input:hide'),
    resize: (height: number) => ipcRenderer.send('quick-input:resize', height),
    expand: (text: string, imageDataUrls?: string[]) => ipcRenderer.send('quick-input:expand', text, imageDataUrls),
    // Listen for screenshot data from main process
    onScreenshot: (callback: (dataUrl: string) => void) => {
      ipcRenderer.on('quick-input:screenshot', (_event, dataUrl: string) => callback(dataUrl))
    },
  },

  mainWindow: {
    collapseToQuickInput: () => ipcRenderer.send('main-window:collapse'),
    onExpandedContent: (callback: (text: string, imageDataUrls?: string[]) => void) => {
      ipcRenderer.on('main-window:expanded-content', (_event, text: string, imageDataUrls?: string[]) => callback(text, imageDataUrls))
    },
  },

  autoContext: {
    getRecent: (count: number) => ipcRenderer.invoke('auto-context:recent', count),
    search: (query: string, limit?: number) => ipcRenderer.invoke('auto-context:search', query, limit),
    getStatus: () => ipcRenderer.invoke('auto-context:status'),
    clearHistory: () => ipcRenderer.invoke('auto-context:clear'),
    isReady: () => ipcRenderer.invoke('auto-context:is-ready'),
    getConfig: () => ipcRenderer.invoke('auto-context:get-config'),
    setConfig: (partial: Record<string, unknown>) => ipcRenderer.invoke('auto-context:set-config', partial),
    resetConfig: () => ipcRenderer.invoke('auto-context:reset-config'),
  },

  permissions: {
    checkAll: () => ipcRenderer.invoke('permissions:check-all'),
    request: (id: string) => ipcRenderer.invoke('permissions:request', id),
    openSettings: (id: string) => ipcRenderer.invoke('permissions:open-settings', id),
  },

  app: {
    setupComplete: () => ipcRenderer.invoke('app:setup-complete'),
  },

  claudeCode: {
    status: () => ipcRenderer.invoke('claude-code:status'),
    connect: () => ipcRenderer.invoke('claude-code:connect'),
    disconnect: () => ipcRenderer.invoke('claude-code:disconnect'),
  },
})
