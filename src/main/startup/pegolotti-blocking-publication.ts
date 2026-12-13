import { mainProcessState as state } from './main-process-state'
import { createPegolottiBlockingNotices } from './pegolotti-blocking-notices'
import { currentPegolottiLogs } from './pegolotti-profile-logs'

/** Agent stops reach the active profile's journal; supplier sign-ins are journaled by their reads. */
export const publishPegolottiBlocking = createPegolottiBlockingNotices((subject) => {
  const profileId = state.activeOrcaProfile?.profile.id
  if (!profileId || !subject.startsWith(`${profileId}:`) || subject.includes(':supplier-login:')) {
    return undefined
  }
  try {
    return currentPegolottiLogs().report
  } catch {
    return undefined
  }
})
