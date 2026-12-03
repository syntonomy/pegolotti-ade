import { realpath } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { hashPluginTree } from '../plugins/artifacts/plugin-content-hash'
import { releasedCommercialExtensions } from './commercial-extension-releases'
import {
  PEGOLOTTI_COMMERCIAL_EXTENSION_IDS,
  type PegolottiCommercialExtensionId
} from '../../shared/pegolotti-commercial-extensions'

export function commercialExtensionIdForPluginKey(
  pluginKey: string
): PegolottiCommercialExtensionId | undefined {
  return PEGOLOTTI_COMMERCIAL_EXTENSION_IDS.find(
    (id) => releasedCommercialExtensions[id].pluginKey === pluginKey
  )
}

export function matchesReleasedCommercialExtension(
  pluginKey: string,
  contentHash: string | undefined
): boolean {
  const id = commercialExtensionIdForPluginKey(pluginKey)
  return id !== undefined && releasedCommercialExtensions[id].contentHash === contentHash
}

export async function officialCommercialExtensionSource(
  launchRoot: string,
  id: PegolottiCommercialExtensionId
): Promise<string | null> {
  const path = join('pegolotti-commercial', id)
  const root = await realpath(launchRoot).catch(() => null)
  if (!root) {
    return null
  }
  const source = await realpath(join(root, path)).catch(() => null)
  if (!source || relative(root, source) !== path) {
    return null
  }
  const tree = await hashPluginTree(source)
  return tree.ok && tree.hash === releasedCommercialExtensions[id].contentHash ? source : null
}
