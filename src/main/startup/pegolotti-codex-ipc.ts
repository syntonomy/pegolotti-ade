import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { PegolottiCodexReadiness } from '../../shared/pegolotti-codex-readiness'
import {
  readPegolottiCodexAccount,
  readPegolottiCodexEnvironment,
  readPegolottiCodexRuntime,
  unavailablePegolottiCodexRuntime
} from '../pegolotti/codex-readiness'
import { mainProcessState as state } from './main-process-state'

function assertMainFrame(event: IpcMainInvokeEvent): void {
  if (
    state.mainWindow?.webContents !== event.sender ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error('Cette action doit provenir de la fenêtre principale.')
  }
}

function assertActiveProfile(profileId: string): void {
  if (state.activeOrcaProfile?.profile.id !== profileId) {
    throw new Error('Le profil actif a changé. Réessayez depuis ce profil.')
  }
}

export async function readPegolottiCodexReadiness(
  profileId: string
): Promise<PegolottiCodexReadiness> {
  const settings = state.store?.getSettings()
  const accountHome = state.codexRuntimeHome
  if (!settings || !accountHome) {
    return { profileId, runtime: unavailablePegolottiCodexRuntime, account: 'unknown' }
  }
  const env = await readPegolottiCodexEnvironment(settings)
  assertActiveProfile(profileId)
  const runtime = await readPegolottiCodexRuntime(settings, env)
  assertActiveProfile(profileId)
  const account = await readPegolottiCodexAccount(env, (launchEnv) =>
    accountHome.resolveHostCodexHomePathForLaunchReadOnly(launchEnv)
  )
  assertActiveProfile(profileId)
  return { profileId, runtime, account }
}

export function registerPegolottiCodexIpc(): void {
  let pending: { profileId: string; read: Promise<PegolottiCodexReadiness> } | undefined
  ipcMain.handle('pegolotti:codexReadiness', async (event) => {
    assertMainFrame(event)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!profileId) {
      throw new Error('Le profil local est en cours de démarrage.')
    }
    if (pending?.profileId !== profileId) {
      const read: Promise<PegolottiCodexReadiness> = readPegolottiCodexReadiness(profileId).finally(
        () => {
          if (pending?.read === read) {
            pending = undefined
          }
        }
      )
      pending = { profileId, read }
    }
    const readiness = await pending.read
    assertMainFrame(event)
    assertActiveProfile(profileId)
    return readiness
  })
}
