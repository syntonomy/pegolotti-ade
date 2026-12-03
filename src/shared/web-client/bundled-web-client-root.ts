import { access } from 'node:fs/promises'
import { join } from 'node:path'
import { WEB_CLIENT_FILES_FILENAME } from './bundled-web-client-manifest'

export const WEB_CLIENT_INDEX_FILENAME = 'web-index.html'

/** Share paired-browser bundle lookup between Electron --serve and the CLI supplying orcad’s root. */
export async function findBundledWebClientRoot(appPath: string): Promise<string | undefined> {
  const roots = [
    join(appPath, 'out', 'web'),
    // Unpacked electron-vite sets appPath to out/main beside the web bundle.
    join(appPath, '..', 'web')
  ]
  for (const root of roots) {
    if (await containsWebClient(root)) {
      return root
    }
  }
  const sharedAppPath = appPath.endsWith('.asar') ? `${appPath}.unpacked` : appPath
  const sharedRoots = [
    join(sharedAppPath, 'out', 'renderer'),
    join(sharedAppPath, '..', 'renderer')
  ]
  for (const root of sharedRoots) {
    if (await containsWebClient(root, true)) {
      return root
    }
  }
  return undefined
}

async function containsWebClient(root: string, requiresManifest = false): Promise<boolean> {
  try {
    await access(join(root, WEB_CLIENT_INDEX_FILENAME))
    if (requiresManifest) {
      await access(join(root, WEB_CLIENT_FILES_FILENAME))
    }
    return true
  } catch {
    return false
  }
}
