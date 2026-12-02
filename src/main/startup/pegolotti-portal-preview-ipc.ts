import { setTimeout as delay } from 'node:timers/promises'
import { ipcMain } from 'electron'
import { z } from 'zod'
import {
  getPegolottiPortalSupplier,
  PEGOLOTTI_PORTAL_PREVIEW_CHANNEL,
  type PegolottiPortalSupplierId
} from '../../shared/pegolotti-portal-preview'
import { pegolottiLiveSupplierIdSchema } from '../../shared/pegolotti-supplier-id-schema'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../native-chat/agent-session-wire/host/structured-agent-session-registry'
import type { SupplierPortalPreview } from '../pegolotti/supplier-catalogue-preview'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

type ActivePreview = {
  currentFrame: SupplierPortalPreview['currentFrame']
  supplierId: PegolottiPortalSupplierId
  supplierName: string
  workspaceId: string
  signal: AbortSignal
  shown?: () => void
  basketIsCurrent?: () => boolean
}

type BasketPortalReader = {
  controller: AbortController
  portal?: SupplierPortalPreview
}

const previews = new Map<string, ActivePreview>()
const basketPreviewIdleMs = 2_500
const previewBot = z.strictObject({ botId: z.string().min(1).max(128) })
const previewRequest = z.union([
  previewBot.extend({
    sessionId: z.string().min(1).max(128),
    supplierId: pegolottiLiveSupplierIdSchema
  }),
  previewBot
])

function previewKey(profileId: string, botId: string): string {
  return JSON.stringify([profileId, botId])
}

function activePortalSession(preview: ActivePreview): string | undefined {
  const host = getStructuredAgentSessionHost()
  if (!host || preview.basketIsCurrent || preview.signal.aborted) {
    return undefined
  }
  let sessionId: string | undefined
  for (const entry of host.deps.store.listConversations()) {
    if (entry.location.workspaceId !== preview.workspaceId) {
      continue
    }
    const status = host.readStatusSummary(entry.sessionId)
    if (
      status?.hostExecutionOwned &&
      status.workspaceId === preview.workspaceId &&
      status.status === 'working' &&
      getPegolottiPortalSupplier(status.toolName) === preview.supplierId
    ) {
      if (sessionId) {
        return undefined
      }
      sessionId = entry.sessionId
    }
  }
  return sessionId
}

export async function consultSupplierPortal(input: {
  profileId: string
  botId: string
  supplierId: PegolottiPortalSupplierId
  supplierName: string
  workspaceId: string
  signal: AbortSignal
  open: (signal: AbortSignal) => Promise<SupplierPortalPreview>
}): Promise<SupplierPortalPreview['catalogue']> {
  const key = previewKey(input.profileId, input.botId)
  const portal = await input.open(input.signal)
  try {
    if (previews.has(key)) {
      throw new Error('Cet assistant consulte déjà un portail fournisseur.')
    }
    const shown = Promise.withResolvers<void>()
    const preview: ActivePreview = {
      currentFrame: portal.currentFrame,
      supplierId: input.supplierId,
      supplierName: input.supplierName,
      workspaceId: input.workspaceId,
      signal: input.signal,
      shown: shown.resolve
    }
    previews.set(key, preview)
    try {
      // Give the open viewer time to attach before the tool returns and closes the page.
      const attached = await Promise.race([
        shown.promise.then(() => true),
        delay(3_500, false, { signal: input.signal, ref: false })
      ])
      if (attached) {
        await delay(4_000, undefined, { signal: input.signal, ref: false })
      }
      input.signal.throwIfAborted()
      return portal.catalogue
    } finally {
      previews.delete(key)
    }
  } finally {
    portal.close()
  }
}

export function offerBasketPortalPreview(input: {
  profileId: string
  botId: string
  supplierId: PegolottiPortalSupplierId
  supplierName: string
  workspaceId: string
  isCurrent: () => boolean
  open: (signal: AbortSignal) => Promise<SupplierPortalPreview>
}): () => void {
  const key = previewKey(input.profileId, input.botId)
  if (previews.has(key)) {
    return () => {}
  }
  const lifetime = new AbortController()
  let reader: BasketPortalReader | undefined
  let idle: ReturnType<typeof setTimeout> | undefined
  function disconnect(): void {
    clearTimeout(idle)
    const previous = reader
    reader = undefined
    previous?.controller.abort()
    try {
      previous?.portal?.close()
    } catch {
      // A hidden window can disappear before its preview is released.
    }
  }
  const preview: ActivePreview = {
    supplierId: input.supplierId,
    supplierName: input.supplierName,
    workspaceId: input.workspaceId,
    signal: lifetime.signal,
    basketIsCurrent: input.isCurrent,
    async currentFrame() {
      clearTimeout(idle)
      idle = setTimeout(disconnect, basketPreviewIdleMs).unref()
      if (!reader) {
        const opening: BasketPortalReader = { controller: new AbortController() }
        reader = opening
        // Capturing a frame never delays a basket operation or an IPC poll while the page opens.
        void Promise.resolve()
          .then(() => input.open(opening.controller.signal))
          .then((portal) => {
            if (opening.controller.signal.aborted || !input.isCurrent()) {
              portal.close()
            } else {
              opening.portal = portal
            }
          })
          .catch(() => {})
      }
      return (await reader.portal?.currentFrame().catch(() => null)) ?? null
    }
  }
  previews.set(key, preview)
  return () => {
    if (previews.get(key) === preview) {
      previews.delete(key)
    }
    lifetime.abort()
    disconnect()
  }
}

export function registerPegolottiPortalPreviewIpc(
  canRead: (botId: string, supplierId: PegolottiPortalSupplierId) => boolean
): void {
  ipcMain.handle(PEGOLOTTI_PORTAL_PREVIEW_CHANNEL, async (event, input: unknown) => {
    requirePegolottiMainWindow(event)
    const request = previewRequest.safeParse(input)
    const profileId = state.activeOrcaProfile?.profile.id
    if (!request.success || !profileId) {
      return null
    }
    const { botId } = request.data
    const requestedSessionId = 'sessionId' in request.data ? request.data.sessionId : undefined
    const key = previewKey(profileId, botId)
    const preview = previews.get(key)
    const bot = state.runtime?.bots.list().find((entry) => entry.id === botId)
    const allowed = () =>
      state.activeOrcaProfile?.profile.id === profileId &&
      previews.get(key) === preview &&
      preview !== undefined &&
      !preview.signal.aborted &&
      (preview.basketIsCurrent?.() ?? true) &&
      canRead(botId, preview.supplierId)
    // The actor view follows the bot's only active preview, even if transcript status arrives late.
    const matchesRequestedSession = () =>
      !requestedSessionId || (preview && activePortalSession(preview) === requestedSessionId)
    if (
      !bot ||
      !preview ||
      ('supplierId' in request.data && preview.supplierId !== request.data.supplierId) ||
      preview.workspaceId !== folderWorkspaceKey(bot.folderWorkspaceId) ||
      !allowed() ||
      !matchesRequestedSession()
    ) {
      return null
    }
    const frame = await preview.currentFrame()
    if (!frame || !allowed() || !matchesRequestedSession()) {
      return null
    }
    preview.shown?.()
    return {
      ...frame,
      supplierId: preview.supplierId,
      supplierName: preview.supplierName,
      ...(preview.basketIsCurrent && { basketCatalogue: true as const })
    }
  })
}
