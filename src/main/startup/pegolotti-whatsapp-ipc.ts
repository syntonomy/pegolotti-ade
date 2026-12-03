import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { getSecretStore } from '../../shared/secure-storage/secret-store'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import {
  WhatsAppAssistantChannel,
  type WhatsAppAssistantAnswer
} from '../pegolotti/whatsapp-assistant-channel'
import { WhatsAppPersonalChannel } from '../pegolotti/whatsapp-personal-channel'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'
import { replyInPegolottiWhatsAppConversation } from './pegolotti-whatsapp-conversation'

let channel: {
  profileId: string
  profile: NonNullable<typeof state.activeOrcaProfile>
  instance: WhatsAppAssistantChannel
  personal: WhatsAppPersonalChannel
  ready: Promise<void>
} | null = null

function assertProfile(profile: NonNullable<typeof state.activeOrcaProfile>): void {
  if (state.activeOrcaProfile !== profile) {
    throw new Error('Le profil Pegolotti a changé.')
  }
}

function currentChannel(profileId: string): NonNullable<typeof channel> {
  const profile = state.activeOrcaProfile
  if (!profile || profile.profile.id !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
  if (channel?.profile === profile) {
    return channel
  }
  stopPegolottiWhatsApp()
  const directory = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
  const secrets = getSecretStore()
  const answer: WhatsAppAssistantAnswer = async (input) => {
    assertProfile(profile)
    const runtime = state.runtime
    return runtime ? replyInPegolottiWhatsAppConversation(runtime, input) : null
  }
  const instance = new WhatsAppAssistantChannel(
    join(directory, 'whatsapp-agent-channel.json'),
    secrets,
    answer
  )
  const personal = new WhatsAppPersonalChannel(directory, secrets, answer)
  const ready = Promise.all([instance.start(), personal.start()]).then(() => undefined)
  channel = { profileId, profile, instance, personal, ready }
  void ready.catch((error: unknown) => console.warn('[pegolotti] WhatsApp indisponible.', error))
  return channel
}

export function startPegolottiWhatsApp(profileId: string): void {
  currentChannel(profileId)
}

export function stopPegolottiWhatsApp(): void {
  channel?.instance.stop()
  channel?.personal.stop()
  channel = null
}

async function channelFromMainWindow(event: IpcMainInvokeEvent) {
  requirePegolottiMainWindow(event)
  const current = currentChannel(requirePegolottiActiveProfile())
  await current.ready
  requirePegolottiMainWindow(event)
  assertProfile(current.profile)
  if (channel !== current) {
    throw new Error('La connexion WhatsApp a changé.')
  }
  return current
}

export function registerPegolottiWhatsAppIpc(): void {
  app.on('before-quit', stopPegolottiWhatsApp)
  ipcMain.handle('pegolotti:whatsapp:status', async (event) => {
    return (await channelFromMainWindow(event)).instance.readStatus()
  })
  ipcMain.handle('pegolotti:whatsapp:connect', async (event, key: unknown) => {
    const current = await channelFromMainWindow(event)
    return current.instance.connect(
      typeof key === 'string' ? key.trim() : key,
      () => state.activeOrcaProfile === current.profile && channel === current
    )
  })
  ipcMain.handle('pegolotti:whatsapp:disconnect', async (event) => {
    return (await channelFromMainWindow(event)).instance.disconnect()
  })
  ipcMain.handle('pegolotti:whatsapp:personal:status', async (event) => {
    return (await channelFromMainWindow(event)).personal.readStatus()
  })
  ipcMain.handle('pegolotti:whatsapp:personal:pair', async (event) => {
    const current = await channelFromMainWindow(event)
    return current.personal.pair(() => assertProfile(current.profile))
  })
  ipcMain.handle('pegolotti:whatsapp:personal:disconnect', async (event) => {
    return (await channelFromMainWindow(event)).personal.disconnect()
  })
}
