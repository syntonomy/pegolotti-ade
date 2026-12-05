import { join } from 'node:path'
import { SupplierBrowserBridge } from '../pegolotti/browser-extension/supplier-browser-bridge'
import { installSupplierBrowserProvider } from '../pegolotti/browser-extension/supplier-browser-provider'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile } from './pegolotti-main-window'

let active:
  | {
      profile: NonNullable<typeof state.activeOrcaProfile>
      bridge?: SupplierBrowserBridge
      promise: Promise<SupplierBrowserBridge>
      dispose?: () => void
    }
  | undefined

export function disposePegolottiBrowserExtension(): void {
  const previous = active
  active = undefined
  previous?.dispose?.()
  previous?.bridge?.close()
}

export async function getActiveSupplierBrowserBridge(): Promise<SupplierBrowserBridge> {
  const profileId = requirePegolottiActiveProfile()
  const profile = state.activeOrcaProfile!
  if (active?.profile !== profile) {
    disposePegolottiBrowserExtension()
    const current: NonNullable<typeof active> = { profile, promise: undefined! }
    active = current
    current.promise = SupplierBrowserBridge.open(
      join(getOrcaProfileDirectory(profileId), 'pegolotti-ade'),
      () => active === current && state.activeOrcaProfile === profile
    )
      .then((bridge) => {
        if (active !== current || state.activeOrcaProfile !== profile) {
          bridge.close()
          throw new Error('Le profil Pegolotti a changé pendant le jumelage.')
        }
        current.bridge = bridge
        current.dispose = installSupplierBrowserProvider(profileId, bridge)
        return bridge
      })
      .catch((error: unknown) => {
        if (active === current) {
          active = undefined
        }
        throw error
      })
  }
  return active.promise
}
