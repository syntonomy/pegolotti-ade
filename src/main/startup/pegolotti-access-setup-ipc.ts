import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  PEGOLOTTI_AI_DISCLOSURE_VERSION,
  PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION
} from '../../shared/pegolotti-ai-sharing'
import { isMacAppStoreBuild } from '../../shared/mac-app-store'
import {
  pegolottiAiSharingLaunchSettingsFingerprint,
  readPegolottiAiSharingStatus
} from '../pegolotti/ai-sharing-authorization'
import { preparePegolottiConnectorSharingScope } from '../pegolotti/connector-ai-sharing'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import { pegolottiConnectorDirectoryForProfile } from './pegolotti-connector-activation'
import { readPegolottiCodexReadiness } from './pegolotti-codex-ipc'

const requiresSystemAccessReview = process.platform === 'darwin' && !isMacAppStoreBuild

async function prepare(event: IpcMainInvokeEvent, profileId: string) {
  const { runtime, store, activeOrcaProfile } = state
  const assertCurrent = () => {
    requirePegolottiMainWindow(event)
    if (
      typeof profileId !== 'string' ||
      profileId !== requirePegolottiActiveProfile() ||
      !store?.isPegolottiDesktopProfile() ||
      !runtime ||
      state.store !== store ||
      state.runtime !== runtime ||
      state.activeOrcaProfile !== activeOrcaProfile
    ) {
      throw new Error('pegolotti_access_setup_profile_changed')
    }
  }
  assertCurrent()
  if (!runtime || !store) {
    throw new Error('pegolotti_access_setup_unavailable')
  }
  const fingerprint = pegolottiAiSharingLaunchSettingsFingerprint(store.getSettings())
  const consents = JSON.stringify(store.getSettings().pegolottiAiSharingConsents)
  const scope = await preparePegolottiConnectorSharingScope(
    runtime,
    profileId,
    pegolottiConnectorDirectoryForProfile(profileId),
    assertCurrent
  )
  const context = await runtime.pegolottiAiSharingContext(scope)
  const status = await readPegolottiAiSharingStatus(profileId, context, store.getSettings())
  const assertDestination = () => {
    assertCurrent()
    if (
      pegolottiAiSharingLaunchSettingsFingerprint(store.getSettings()) !== fingerprint ||
      JSON.stringify(store.getSettings().pegolottiAiSharingConsents) !== consents
    ) {
      throw new Error('pegolotti_access_setup_destination_changed')
    }
  }
  assertDestination()
  return { scope, status, store, assertCurrent: assertDestination }
}

export function registerPegolottiAccessSetupIpc(): void {
  ipcMain.handle('pegolotti:aiSharing:prepareSetup', async (event, profileId: string) => {
    requirePegolottiMainWindow(event)
    if (profileId !== requirePegolottiActiveProfile()) {
      throw new Error('pegolotti_access_setup_profile_changed')
    }
    if (!state.store) {
      throw new Error('pegolotti_access_setup_unavailable')
    }
    if (!state.store.isPegolottiDesktopProfile()) {
      return { scope: null, completed: true }
    }
    const { scope, status, store, assertCurrent } = await prepare(event, profileId)
    const setup = store.getSettings().pegolottiAccessSetup
    const readiness = setup && status.allowed ? await readPegolottiCodexReadiness(profileId) : null
    assertCurrent()
    return {
      scope,
      completed:
        status.allowed &&
        status.destinationKey !== null &&
        setup?.destinationKey === status.destinationKey &&
        setup.disclosureVersion === PEGOLOTTI_AI_DISCLOSURE_VERSION &&
        (!requiresSystemAccessReview ||
          setup.systemAccessVersion === PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION) &&
        Number.isFinite(Date.parse(setup.completedAt)) &&
        readiness?.account === 'signed_in' &&
        readiness.runtime.state === 'ready'
    }
  })
  ipcMain.handle(
    'pegolotti:aiSharing:completeSetup',
    async (event, input: { profileId: string; destinationKey: string }) => {
      if (!input || typeof input.destinationKey !== 'string') {
        throw new Error('pegolotti_access_setup_invalid_destination')
      }
      const { status, store, assertCurrent } = await prepare(event, input.profileId)
      if (!status.allowed || status.destinationKey !== input.destinationKey) {
        throw new Error('pegolotti_access_setup_permission_required')
      }
      const readiness = await readPegolottiCodexReadiness(input.profileId)
      assertCurrent()
      if (readiness.account !== 'signed_in' || readiness.runtime.state !== 'ready') {
        throw new Error('pegolotti_access_setup_account_changed')
      }
      store.updateSettings(
        {
          pegolottiAccessSetup: {
            destinationKey: input.destinationKey,
            disclosureVersion: PEGOLOTTI_AI_DISCLOSURE_VERSION,
            completedAt: new Date().toISOString(),
            ...(requiresSystemAccessReview && {
              systemAccessVersion: PEGOLOTTI_SYSTEM_ACCESS_REVIEW_VERSION
            })
          }
        },
        { notifyListeners: true }
      )
      await store.flushPendingOrThrowAsync()
      assertCurrent()
    }
  )
}
