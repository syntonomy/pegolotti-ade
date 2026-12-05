import { readPairingCode, supplierUrl } from './pairing.js'
import { executeSupplierCommand } from './supplier-commands.js'
import { detachSuppliers } from './supplier-tabs.js'

let state = { paused: false, pairing: null, device: null, status: 'disconnected' }
let socket = null
let heartbeat = null
let reconnect = null
let lastPong = 0
let generation = 0
let queue = Promise.resolve()
const pending = new Map()
const seen = new Set()
const ready = initialize()

async function save() {
  await chrome.storage.local.set(state)
  await chrome.action.setBadgeText({
    text: state.paused ? 'Ⅱ' : state.status === 'connected' ? 'ON' : ''
  })
}

async function initialize() {
  await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
  const saved = await chrome.storage.local.get(['paused', 'pairing', 'device'])
  state = { ...state, ...saved }
  const journal = await chrome.storage.session.get('commandJournal')
  for (const id of journal.commandJournal || []) {
    seen.add(id)
  }
  await chrome.alarms.create('pegolotti-reconnect', { periodInMinutes: 1 })
  await save()
}

function send(value, connection = socket) {
  if (connection?.readyState === WebSocket.OPEN) {
    connection.send(JSON.stringify(value))
  }
}

function cancel(id) {
  pending.get(id)?.abort()
}

async function stop() {
  generation++
  clearInterval(heartbeat)
  clearTimeout(reconnect)
  heartbeat = reconnect = null
  for (const controller of pending.values()) {
    controller.abort()
  }
  const previous = socket
  socket = null
  previous?.close()
  await detachSuppliers()
}

async function scheduleReconnect() {
  if (state.paused || !state.pairing || reconnect) {
    return
  }
  reconnect = setTimeout(() => {
    reconnect = null
    connect().catch(() => {})
  }, 3000)
}

async function receiveCommand(message, connection) {
  if (typeof message.id !== 'string' || !message.id || message.id.length > 128) {
    return
  }
  if (seen.has(message.id)) {
    send(
      {
        type: 'result',
        id: message.id,
        ok: false,
        error: 'Cette action a déjà été reçue. Vérifiez le portail avant de réessayer.'
      },
      connection
    )
    return
  }
  seen.add(message.id)
  if (seen.size > 256) {
    seen.delete(seen.values().next().value)
  }
  const controller = new AbortController()
  pending.set(message.id, controller)
  const currentGeneration = generation
  await chrome.storage.session.set({ commandJournal: [...seen] })
  queue = queue
    .then(async () => {
      if (
        controller.signal.aborted ||
        state.paused ||
        connection !== socket ||
        currentGeneration !== generation
      ) {
        throw new Error('Action interrompue. Vérifiez le portail avant de réessayer.')
      }
      const result = await executeSupplierCommand(message.command, controller.signal)
      if (controller.signal.aborted || currentGeneration !== generation) {
        throw new Error('Action interrompue.')
      }
      send({ type: 'result', id: message.id, ok: true, result }, connection)
    })
    .catch((error) => {
      send({ type: 'result', id: message.id, ok: false, error: safeError(error) }, connection)
    })
    .finally(() => pending.delete(message.id))
}

function safeError(error) {
  const text = error instanceof Error ? error.message : ''
  return /^(Code invalide|Autorisez |Utilisez une adresse|Adresse fournisseur|La page a changé|Le portail ne répond pas|Le portail n’a pas pu|Cet onglet|Cette action|Action |Chrome ne permet pas|Requête fournisseur)/.test(
    text
  )
    ? text.slice(0, 400)
    : 'Le navigateur n’a pas pu terminer cette action. Vérifiez le portail avant de réessayer.'
}

async function connect() {
  await ready
  if (state.paused || !state.pairing || socket) {
    return
  }
  state.status = 'connecting'
  await save()
  const connection = new WebSocket(state.pairing.endpoint)
  socket = connection
  const timeout = setTimeout(() => {
    if (connection === socket && state.status !== 'connected') {
      connection.close()
    }
  }, 10000)
  connection.onopen = () =>
    send({ type: 'hello', token: state.pairing.token, name: 'Chrome · Pegolotti' }, connection)
  connection.onerror = () => connection.close()
  connection.onmessage = async (event) => {
    if (socket !== connection) {
      return
    }
    let message
    try {
      message = JSON.parse(event.data)
    } catch {
      return
    }
    if (message.type === 'ready') {
      clearTimeout(timeout)
      if (typeof message.device?.id !== 'string' || typeof message.device?.name !== 'string') {
        connection.close()
        return
      }
      state.device = message.device
      if (typeof message.token === 'string') {
        state.pairing.token = message.token
      }
      state.status = 'connected'
      lastPong = Date.now()
      clearInterval(heartbeat)
      heartbeat = setInterval(() => {
        if (Date.now() - lastPong > 45000) {
          connection.close()
        } else {
          send({ type: 'ping' }, connection)
        }
      }, 20000)
      await save()
    } else if (message.type === 'pong') {
      lastPong = Date.now()
    } else if (message.type === 'ping') {
      send({ type: 'pong' }, connection)
    } else if (message.type === 'cancel') {
      cancel(message.id)
    } else if (message.type === 'command' && state.status === 'connected') {
      await receiveCommand(message, connection)
    }
  }
  connection.onclose = async () => {
    clearTimeout(timeout)
    if (socket !== connection) {
      return
    }
    await stop()
    state.status = state.paused ? 'paused' : 'disconnected'
    await save()
    await scheduleReconnect()
  }
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'pegolotti-reconnect') {
    connect().catch(() => {})
  }
})
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender.id !== chrome.runtime.id || sender.url !== chrome.runtime.getURL('popup.html')) {
    return false
  }
  ;(async () => {
    await ready
    if (message.type === 'connect') {
      const pairing = readPairingCode(message.code)
      await stop()
      state = { ...state, pairing, paused: false, device: null, status: 'connecting' }
      await chrome.storage.local.remove('pendingOrigin')
      await save()
      await connect()
    } else if (message.type === 'pause') {
      state.paused = true
      await stop()
      state.status = 'paused'
      await save()
    } else if (message.type === 'resume') {
      state.paused = false
      await save()
      await connect()
    } else if (message.type === 'disconnect') {
      send({ type: 'disconnect' })
      await stop()
      state = { paused: false, pairing: null, device: null, status: 'disconnected' }
      await chrome.storage.local.remove('pendingOrigin')
      await save()
    } else if (message.type === 'retry') {
      await stop()
      await connect()
    } else if (message.type === 'site-granted') {
      const origin = supplierUrl(message.origin).origin
      if (!(await chrome.permissions.contains({ origins: [`${origin}/*`] }))) {
        throw new Error('Accès fournisseur non autorisé.')
      }
      await chrome.storage.local.remove('pendingOrigin')
    } else if (message.type !== 'status') {
      throw new Error('Action inconnue.')
    }
    const { pendingOrigin } = await chrome.storage.local.get('pendingOrigin')
    const permissions = await chrome.permissions.getAll()
    respond({
      ok: true,
      state: {
        paused: state.paused,
        paired: !!state.pairing,
        device: state.device,
        status: state.status,
        pendingOrigin,
        origins: (permissions.origins || []).filter((origin) => origin.startsWith('https://'))
      }
    })
  })().catch((error) => respond({ ok: false, error: safeError(error) }))
  return true
})
ready.then(connect).catch(() => {})
