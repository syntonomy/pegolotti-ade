import { app, type OpenDialogReturnValue } from 'electron'
import { randomUUID } from 'node:crypto'
import { readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { isAbsolute, join, resolve } from 'node:path'

type SavedBookmark = { path: string; bookmark: string }

function isSavedBookmark(entry: unknown): entry is SavedBookmark {
  return (
    typeof entry === 'object' &&
    entry !== null &&
    'path' in entry &&
    typeof entry.path === 'string' &&
    isAbsolute(entry.path) &&
    'bookmark' in entry &&
    typeof entry.bookmark === 'string' &&
    entry.bookmark.length > 0
  )
}

const bookmarks = new Map<string, string>()
const activeScopes = new Map<string, () => void>()
let restoration: Promise<void> | null = null
let retention: Promise<void> = Promise.resolve()

function bookmarkFile(): string {
  return join(app.getPath('userData'), 'macos-security-scoped-bookmarks.json')
}

function beginScope(bookmark: string): () => void {
  const stop = app.startAccessingSecurityScopedResource(bookmark)
  return () => {
    stop()
  }
}

async function saveBookmarks(): Promise<void> {
  const file = bookmarkFile()
  const temporary = `${file}.${randomUUID()}.tmp`
  const data = [...bookmarks].map(([path, bookmark]) => ({ path, bookmark }))
  try {
    await writeFile(temporary, `${JSON.stringify({ version: 1, bookmarks: data })}\n`, {
      flag: 'wx',
      mode: 0o600
    })
    await rename(temporary, file)
  } finally {
    try {
      await unlink(temporary)
    } catch {
      // The completed record is already durable; a leftover private temporary file grants no access.
    }
  }
}

export async function restoreMacSecurityScopedBookmarks(): Promise<void> {
  if (!process.mas) {
    return
  }
  restoration ??= restoreBookmarks()
  await restoration
}

async function restoreBookmarks(): Promise<void> {
  try {
    const saved: unknown = JSON.parse(await readFile(bookmarkFile(), 'utf8'))
    if (
      typeof saved !== 'object' ||
      saved === null ||
      !('version' in saved) ||
      saved.version !== 1 ||
      !('bookmarks' in saved) ||
      !Array.isArray(saved.bookmarks)
    ) {
      throw new Error('Invalid bookmark store')
    }
    for (const entry of saved.bookmarks) {
      if (!isSavedBookmark(entry)) {
        throw new Error('Invalid saved file authorization')
      }
      const path = resolve(entry.path)
      bookmarks.set(path, entry.bookmark)
      try {
        activeScopes.set(path, beginScope(entry.bookmark))
      } catch {
        console.warn('[sandbox] A saved file authorization needs to be selected again.')
      }
    }
  } catch (error) {
    if (
      typeof error !== 'object' ||
      error === null ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    ) {
      console.warn('[sandbox] Saved file authorizations could not be restored.')
    }
  }
  // Quit checkpoints still need their selected folders, so retain access until process exit.
  process.once('exit', () => {
    for (const stop of activeScopes.values()) {
      stop()
    }
    activeScopes.clear()
  })
}

export function retainMacSecurityScopedDialogSelection(
  result: OpenDialogReturnValue
): Promise<OpenDialogReturnValue> {
  if (!process.mas || result.canceled || result.filePaths.length === 0) {
    return Promise.resolve(result)
  }
  const saved = retention.then(() => retainSelection(result))
  retention = saved.then(
    () => {},
    () => {}
  )
  return saved
}

async function retainSelection(result: OpenDialogReturnValue): Promise<OpenDialogReturnValue> {
  await restoreMacSecurityScopedBookmarks()
  if (
    result.bookmarks?.length !== result.filePaths.length ||
    result.bookmarks.some((bookmark) => typeof bookmark !== 'string' || !bookmark)
  ) {
    throw new Error('File access could not be saved. Select the files or folders again.')
  }
  const previous = new Map(bookmarks)
  const acquired = new Map<string, () => void>()
  try {
    for (const [index, filePath] of result.filePaths.entries()) {
      const path = resolve(filePath)
      const bookmark = result.bookmarks[index]
      acquired.get(path)?.()
      acquired.set(path, beginScope(bookmark))
      bookmarks.set(path, bookmark)
    }
    await saveBookmarks()
  } catch (error) {
    for (const stop of acquired.values()) {
      stop()
    }
    bookmarks.clear()
    for (const [path, bookmark] of previous) {
      bookmarks.set(path, bookmark)
    }
    throw error
  }
  for (const [path, stop] of acquired) {
    activeScopes.get(path)?.()
    activeScopes.set(path, stop)
  }
  return { canceled: false, filePaths: result.filePaths }
}
