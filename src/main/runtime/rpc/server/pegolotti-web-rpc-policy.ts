import type { RpcContext, RpcRequest } from '../core'
import { SendParams } from '../../../../shared/rpc-contract/structured-agent-session/structured-agent-session-params'
import { PEGOLOTTI_WEB_OFFER_TTL_MS } from '../../../../shared/pegolotti-web'
import type { DeviceEntry } from './pairing/device-entry'
import { matchesPegolottiWebProfile } from '../methods/pegolotti-mobile'
import { readPegolottiWebTeamChannels } from '../methods/pegolotti-web-team-channels'

const PAIRING_METHODS = new Set([
  'status.get',
  'runtime.clientCapabilities.update',
  'pairing.registerDeviceKey'
])
const BUSINESS_METHODS = new Set(['bots.list', 'pegolotti.mobile.status'])
const WEB_ONLY_METHODS = new Set([
  'pegolotti.web.supplier.overview',
  'pegolotti.web.supplier.invoicePdf',
  'pegolotti.web.orders',
  'pegolotti.web.catalogue',
  'pegolotti.web.activity.subscribe'
])
const SESSION_METHODS = new Set([
  'agentSession.subscribe',
  'agentSession.unsubscribe',
  'agentSession.history'
])

export function mayAccessPegolottiWeb(
  device: DeviceEntry,
  onWebPath: boolean,
  encrypted: boolean,
  runtime: RpcContext['runtime'],
  request: RpcRequest,
  now = Date.now()
): boolean {
  const profileId = device.pegolottiWebProfileId
  if (!profileId) {
    return !onWebPath && !WEB_ONLY_METHODS.has(request.method)
  }
  if (!onWebPath || !encrypted || !matchesPegolottiWebProfile(runtime, profileId)) {
    return false
  }
  if (request.executionHost !== undefined) {
    return false
  }
  if (device.credentialKind !== 'device-key') {
    // Native sightings clear offerExpiresAt on handshake; the browser still must finish key registration on time.
    return (
      device.ticket === true &&
      now < device.pairedAt + PEGOLOTTI_WEB_OFFER_TTL_MS &&
      PAIRING_METHODS.has(request.method)
    )
  }
  if (
    request.method === 'status.get' ||
    request.method === 'runtime.clientCapabilities.update' ||
    BUSINESS_METHODS.has(request.method) ||
    WEB_ONLY_METHODS.has(request.method)
  ) {
    return true
  }
  const bots = runtime.bots.list()
  const bot = bots.find((record) => record.pegolottiManagedRole === 'main-assistant')
  const params = request.params as Record<string, unknown> | null | undefined
  if (SESSION_METHODS.has(request.method)) {
    const sessionId = params?.sessionId
    return (
      typeof sessionId === 'string' &&
      (sessionId === bot?.chatSessionId ||
        readPegolottiWebTeamChannels(bots).some((channel) => channel.sessionId === sessionId))
    )
  }
  if (!bot) {
    return false
  }
  if (request.method === 'bots.chat.open') {
    return params?.botId === bot.id
  }
  const sessionId = bot.chatSessionId
  if (!sessionId) {
    return false
  }
  if (request.method === 'agentSession.send') {
    const parsed = SendParams.safeParse(params)
    return (
      parsed.success &&
      parsed.data.envelope.sessionId === sessionId &&
      parsed.data.options === undefined &&
      parsed.data.selection === undefined &&
      parsed.data.usageLimitContinuationOfTurnItemId === undefined &&
      parsed.data.body.skills === undefined &&
      parsed.data.body.blocks.every((block) => block.type === 'text')
    )
  }
  return false
}
