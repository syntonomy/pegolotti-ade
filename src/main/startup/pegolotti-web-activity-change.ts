import { notifyPegolottiWebActivity } from '../runtime/rpc/methods/pegolotti-mobile-activity'
import { mainProcessState as state } from './main-process-state'

export function publishPegolottiWebActivityChange(profileId: string): void {
  if (state.runtime && state.activeOrcaProfile?.profile.id === profileId) {
    notifyPegolottiWebActivity(state.runtime, profileId)
  }
}
