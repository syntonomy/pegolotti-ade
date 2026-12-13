import type {
  DeveloperPermissionId,
  DeveloperPermissionState
} from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'
import { pegolottiSystemPermissionOrder } from '../../../../shared/pegolotti-system-access'

export type PermissionStep = {
  id: DeveloperPermissionId
  index: number
  phase: 'requesting' | 'waiting' | 'failed'
  openedSettings: boolean
  resumed?: boolean
}
export type PermissionRun = { next: number }
export type AccessView = {
  states: DeveloperPermissionState[]
  step: PermissionStep | null
  pending: boolean
  failed: boolean
  attempted: boolean
  reviewed: boolean
  running: boolean
  limitedChoice: boolean
}

export function settled(states: DeveloperPermissionState[], id: DeveloperPermissionId): boolean {
  const status = states.find((state) => state.id === id)?.status
  return status === 'granted' || status === 'ready' || status === 'unsupported'
}

export function hasLimitedAccess(view: AccessView): boolean {
  return (
    view.failed ||
    view.limitedChoice ||
    view.states.some(
      ({ id, status }) =>
        pegolottiSystemPermissionOrder.some((permission) => permission === id) &&
        (status === 'denied' || status === 'restricted')
    )
  )
}

export const initialAccessView: AccessView = {
  states: [],
  step: null,
  pending: false,
  failed: false,
  attempted: false,
  reviewed: false,
  running: false,
  limitedChoice: false
}

export function canConfirmExistingSystemAccess(view: AccessView): boolean {
  return (
    !view.reviewed &&
    view.states.length > 0 &&
    pegolottiSystemPermissionOrder.every((id) => {
      const status = view.states.find((item) => item.id === id)?.status
      return (
        settled(view.states, id) ||
        (['local-network', 'automation', 'full-disk-access'].includes(id) && status === 'unknown')
      )
    })
  )
}
