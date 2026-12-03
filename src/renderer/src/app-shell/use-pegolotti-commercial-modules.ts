import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'
import { useAppStore } from '@/store'
import {
  PEGOLOTTI_COMMERCIAL_EXTENSION_IDS,
  type PegolottiCommercialExtension,
  type PegolottiCommercialExtensionId
} from '../../../shared/pegolotti-commercial-extensions'
import { getPegolottiBusinessPage } from '../../../shared/pegolotti-business-modules'
import type { PegolottiVisibleRoute } from './pegolotti-navigation-intent'

export type PegolottiCommercialAccess = Readonly<Record<PegolottiCommercialExtensionId, boolean>>
export type PegolottiCommercialModuleSnapshot = {
  modules: PegolottiCommercialExtension[]
  failed?: true
}

export function commercialAccessFromSnapshot(
  snapshot: PegolottiCommercialModuleSnapshot | undefined
): PegolottiCommercialAccess {
  const active = new Set(
    snapshot?.modules.filter(({ status }) => status === 'active').map(({ id }) => id)
  )
  return Object.fromEntries(
    PEGOLOTTI_COMMERCIAL_EXTENSION_IDS.map((id) => [id, active.has(id)])
  ) as PegolottiCommercialAccess
}

export function allowsPegolottiCommercialRoute(
  route: unknown,
  access?: PegolottiCommercialAccess
): boolean {
  const extension = getPegolottiBusinessPage(route)?.extensionId
  return !extension || access?.[extension] === true
}

export function usePegolottiCommercialRoute(
  requestedSurface: PegolottiVisibleRoute['surface'],
  setVisibleRoute: Dispatch<SetStateAction<PegolottiVisibleRoute>>,
  commercialAccess?: PegolottiCommercialAccess
): PegolottiVisibleRoute['surface'] {
  const blocked = !allowsPegolottiCommercialRoute(requestedSurface, commercialAccess)
  useEffect(() => {
    if (blocked) {
      setVisibleRoute((current) =>
        current.surface === requestedSurface
          ? { surface: 'extensions', extensionsOrigin: null }
          : current
      )
    }
  }, [blocked, requestedSurface, setVisibleRoute])
  return blocked ? 'extensions' : requestedSurface
}

export function usePegolottiCommercialModules(enabled: boolean) {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const [result, setResult] = useState<PegolottiCommercialModuleSnapshot & { profileId: string }>()
  useEffect(() => {
    const list = window.api?.pegolotti?.commercialExtensions
    if (!enabled || !profileId || switching || !list) {
      setResult(undefined)
      return
    }
    let current = true
    let request = 0
    const load = () => {
      const id = (request += 1)
      const isCurrent = () => current && id === request
      void list().then(
        (modules) => isCurrent() && setResult({ profileId, modules }),
        () => isCurrent() && setResult({ profileId, modules: [], failed: true })
      )
    }
    load()
    const unsubscribe = window.api.plugins?.onChanged(load)
    return () => {
      current = false
      unsubscribe?.()
    }
  }, [enabled, profileId, switching])
  return enabled && !switching && result?.profileId === profileId ? result : undefined
}

export function usePegolottiCommercialAccess(enabled: boolean): PegolottiCommercialAccess {
  return commercialAccessFromSnapshot(usePegolottiCommercialModules(enabled))
}
