import { app, ipcMain } from 'electron'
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
  instance: WhatsAppAssistantChannel
  personal: WhatsAppPersonalChannel
} | null = null

function assertProfile(profileId: string): void {
  if (requirePegolottiActiveProfile() !== profileId) {
    throw new Error('Le profil Pegolotti a changé.')
  }
}

function currentChannel(profileId: string): NonNullable<typeof channel> {
  if (channel?.profileId === profileId) {
    return channel
  }
  stopPegolottiWhatsApp()
  const directory = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
  const secrets = getSecretStore()
  const answer: WhatsAppAssistantAnswer = (input) => {
    assertProfile(profileId)
    const runtime = state.runtime
    return runtime ? replyInPegolottiWhatsAppConversation(runtime, input) : Promise.resolve(null)
  }
  const instance = new WhatsAppAssistantChannel(
    join(directory, 'whatsapp-agent-channel.json'),
    secrets,
    answer
  )
  const personal = new WhatsAppPersonalChannel(directory, secrets, answer)
  channel = { profileId, instance, personal }
  instance.start()
  personal.start()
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

export function registerPegolottiWhatsAppIpc(): void {
  app.on('before-quit', stopPegolottiWhatsApp)
  ipcMain.handle('pegolotti:whatsapp:status', (event) => {
    requirePegolottiMainWindow(event)
    return currentChannel(requirePegolottiActiveProfile()).instance.readStatus()
  })
  ipcMain.handle('pegolotti:whatsapp:connect', (event, key: unknown) => {
    requirePegolottiMainWindow(event)
    const profileId = requirePegolottiActiveProfile()
    return currentChannel(profileId).instance.connect(
      typeof key === 'string' ? key.trim() : key,
      () => state.activeOrcaProfile?.profile.id === profileId
    )
  })
  ipcMain.handle('pegolotti:whatsapp:disconnect', (event) => {
    requirePegolottiMainWindow(event)
    return currentChannel(requirePegolottiActiveProfile()).instance.disconnect()
  })
  ipcMain.handle('pegolotti:whatsapp:personal:status', (event) => {
    requirePegolottiMainWindow(event)
    return currentChannel(requirePegolottiActiveProfile()).personal.readStatus()
  })
  ipcMain.handle('pegolotti:whatsapp:personal:pair', (event) => {
    requirePegolottiMainWindow(event)
    const profileId = requirePegolottiActiveProfile()
    return currentChannel(profileId).personal.pair(() => assertProfile(profileId))
  })
  ipcMain.handle('pegolotti:whatsapp:personal:disconnect', (event) => {
    requirePegolottiMainWindow(event)
    return currentChannel(requirePegolottiActiveProfile()).personal.disconnect()
  })
}
