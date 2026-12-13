import type { BrowserWindow, WebContents } from 'electron'

export async function withSupplierPortalPage<T>(
  url: string,
  work: (contents: WebContents) => Promise<T>,
  state: {
    name: string
    mayNavigate: (value: string) => boolean
    createWindow: () => BrowserWindow
    pages: Set<BrowserWindow>
  }
): Promise<T> {
  if (!state.mayNavigate(url)) {
    throw new Error(`Adresse ${state.name} non autorisée.`)
  }
  const window = state.createWindow()
  state.pages.add(window)
  const timeout = setTimeout(() => {
    if (!window.isDestroyed()) {
      window.destroy()
    }
  }, 90_000)
  try {
    await window.loadURL(url)
    return await work(window.webContents)
  } finally {
    clearTimeout(timeout)
    state.pages.delete(window)
    if (!window.isDestroyed()) {
      window.destroy()
    }
  }
}
