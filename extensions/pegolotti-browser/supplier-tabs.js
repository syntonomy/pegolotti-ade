import { supplierUrl } from './pairing.js'

const bindings = new Map()
const attached = new Set()

function interrupted() {
  return new Error('Action interrompue. Vérifiez le portail avant de réessayer.')
}

export async function assertSupplierAccess(url) {
  const target = supplierUrl(url)
  const origin = `${target.origin}/*`
  if (!(await chrome.permissions.contains({ origins: [origin] }))) {
    await chrome.storage.local.set({ pendingOrigin: target.origin })
    throw new Error(
      `Autorisez ${target.hostname} dans le menu de l’extension, puis relancez l’action dans ADE.`
    )
  }
  return target
}

export async function checkedTab(tabId, origin) {
  const tab = await chrome.tabs.get(tabId).catch(() => null)
  if (!tab?.url || supplierUrl(tab.url).origin !== origin) {
    bindings.delete(tabId)
    throw new Error('La page a changé. Relancez son ouverture depuis ADE.')
  }
  await assertSupplierAccess(tab.url)
  return tab
}

export async function supplierTab(url, signal, navigate) {
  if (signal.aborted) {
    throw interrupted()
  }
  const target = await assertSupplierAccess(url)
  const matching = await chrome.tabs.query({ url: `${target.origin}/*` })
  const previous = matching.find((tab) => bindings.get(tab.id) === target.origin)
  let tab = previous || matching.find((tab) => tab.active) || matching[0]
  if (signal.aborted) {
    throw interrupted()
  }
  if (!tab) {
    tab = await chrome.tabs.create({ url: target.href, active: false })
  } else if (navigate && tab.url !== target.href) {
    tab = await chrome.tabs.update(tab.id, { url: target.href })
  }
  bindings.set(tab.id, target.origin)
  await waitForLoad(tab.id, signal)
  return checkedTab(tab.id, target.origin)
}

async function waitForLoad(tabId, signal) {
  if (signal.aborted) {
    throw interrupted()
  }
  if ((await chrome.tabs.get(tabId)).status === 'complete') {
    return
  }
  await new Promise((resolve, reject) => {
    const done = (error) => {
      clearTimeout(timeout)
      chrome.tabs.onUpdated.removeListener(updated)
      chrome.tabs.onRemoved.removeListener(removed)
      signal.removeEventListener('abort', abort)
      if (error) {
        reject(error)
      } else {
        resolve()
      }
    }
    const updated = (id, change) => {
      if (id === tabId && change.status === 'complete') {
        done()
      }
    }
    const removed = (id) => {
      if (id === tabId) {
        done(interrupted())
      }
    }
    const abort = () => done(interrupted())
    const timeout = setTimeout(
      () => done(new Error('Le portail ne répond pas. Vérifiez son chargement dans Chrome.')),
      30000
    )
    chrome.tabs.onUpdated.addListener(updated)
    chrome.tabs.onRemoved.addListener(removed)
    signal.addEventListener('abort', abort, { once: true })
    chrome.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === 'complete') {
          done()
        }
      },
      () => done(interrupted())
    )
    if (signal.aborted) {
      abort()
    }
  })
}

export async function withSupplierWorld(tabId, signal, run) {
  const origin = bindings.get(tabId)
  if (!origin) {
    throw new Error('Cet onglet n’est pas lié à une action Pegolotti.')
  }
  await checkedTab(tabId, origin)
  if (signal.aborted) {
    throw interrupted()
  }
  const target = { tabId }
  await chrome.debugger.attach(target, '1.3').catch(() => {
    throw new Error(
      'Chrome ne permet pas le pilotage de cet onglet. Fermez ses outils de développement et réessayez.'
    )
  })
  attached.add(tabId)
  let rejectInterrupted
  const interruption = new Promise((_, reject) => {
    rejectInterrupted = reject
  })
  interruption.catch(() => {})
  const abort = () => {
    rejectInterrupted(interrupted())
    chrome.debugger.detach(target).catch(() => {})
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    if (signal.aborted) {
      throw interrupted()
    }
    const { frameTree } = await chrome.debugger.sendCommand(target, 'Page.getFrameTree')
    if (supplierUrl(frameTree.frame.url).origin !== origin) {
      throw interrupted()
    }
    const { executionContextId } = await chrome.debugger.sendCommand(
      target,
      'Page.createIsolatedWorld',
      {
        frameId: frameTree.frame.id,
        worldName: 'pegolotti-supplier'
      }
    )
    await checkedTab(tabId, origin)
    if (signal.aborted) {
      throw interrupted()
    }
    const result = await Promise.race([run(target, executionContextId), interruption])
    if (signal.aborted) {
      throw interrupted()
    }
    await checkedTab(tabId, origin)
    return result
  } finally {
    signal.removeEventListener('abort', abort)
    attached.delete(tabId)
    await chrome.debugger.detach(target).catch(() => {})
  }
}

export async function detachSuppliers() {
  await Promise.all([...attached].map((tabId) => chrome.debugger.detach({ tabId }).catch(() => {})))
  attached.clear()
  bindings.clear()
}

chrome.tabs.onRemoved.addListener((tabId) => bindings.delete(tabId))
chrome.tabs.onUpdated.addListener((tabId, change) => {
  const origin = bindings.get(tabId)
  if (!origin || !change.url) {
    return
  }
  try {
    if (supplierUrl(change.url).origin === origin) {
      return
    }
  } catch {
    /* Navigation outside the granted supplier revokes the tab binding. */
  }
  bindings.delete(tabId)
  if (attached.has(tabId)) {
    chrome.debugger.detach({ tabId }).catch(() => {})
  }
})
chrome.permissions.onRemoved.addListener(() => {
  detachSuppliers().catch(() => {})
})
