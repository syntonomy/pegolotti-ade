import { supplierTab, withSupplierWorld } from './supplier-tabs.js'
import { SUPPLIER_RENDERED_DOCUMENT_SCRIPT } from './rendered-document.js'

function cdpValue(response) {
  if (response.exceptionDetails || response.result?.subtype === 'error') {
    throw new Error('Le portail n’a pas pu terminer cette action. Vérifiez son état dans Chrome.')
  }
  return response.result?.value
}

async function requestInSupplier(input) {
  const headers = {}
  if (input.contentType) {
    headers['Content-Type'] = input.contentType
  }
  if (input.accept) {
    headers.Accept = input.accept
  }
  if (input.ajax) {
    headers['X-Requested-With'] = 'XMLHttpRequest'
  }
  const response = await fetch(input.url, {
    method: input.method,
    headers,
    body: input.method === 'POST' ? input.body : undefined,
    credentials: 'include',
    redirect: 'error',
    signal: AbortSignal.timeout(30000)
  })
  const maximum = 32 * 1024 * 1024
  if (Number(response.headers.get('content-length')) > maximum) {
    throw new Error('response_too_large')
  }
  const chunks = []
  let size = 0
  const reader = response.body?.getReader()
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) {
          break
        }
        size += value.byteLength
        if (size > maximum) {
          throw new Error('response_too_large')
        }
        chunks.push(value)
      }
    } finally {
      await reader.cancel().catch(() => {})
    }
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  const parts = []
  for (let index = 0; index < bytes.length; index += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(index, index + 8192)))
  }
  return {
    url: response.url,
    status: response.status,
    statusText: response.statusText,
    headers: { 'content-type': response.headers.get('content-type') || '' },
    body: btoa(parts.join(''))
  }
}

export async function executeSupplierCommand(command, signal) {
  if (!command || typeof command !== 'object') {
    throw new Error('Action Pegolotti invalide.')
  }
  if (command.kind === 'evaluate') {
    if (
      !Number.isSafeInteger(command.tabId) ||
      typeof command.expression !== 'string' ||
      command.expression.length > 1024 * 1024
    ) {
      throw new Error('Action Pegolotti invalide.')
    }
    return withSupplierWorld(command.tabId, signal, async (target, contextId) =>
      cdpValue(
        await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
          expression: command.expression,
          contextId,
          awaitPromise: true,
          returnByValue: true
        })
      )
    )
  }
  if (!['open', 'observe', 'request'].includes(command.kind)) {
    throw new Error('Action Pegolotti inconnue.')
  }
  if (
    command.kind === 'request' &&
    (!['GET', 'POST'].includes(command.method) ||
      (command.body !== undefined &&
        (typeof command.body !== 'string' || command.body.length > 1024 * 1024)) ||
      ['contentType', 'accept'].some(
        (key) =>
          command[key] !== undefined &&
          (typeof command[key] !== 'string' ||
            command[key].length > 512 ||
            /[\r\n]/.test(command[key]))
      ))
  ) {
    throw new Error('Requête fournisseur invalide.')
  }
  const tab = await supplierTab(command.url, signal, command.kind !== 'request')
  if (command.kind === 'open') {
    return { tabId: tab.id, url: tab.url }
  }
  return withSupplierWorld(tab.id, signal, async (target, contextId) => {
    if (command.kind === 'observe') {
      const snapshot = cdpValue(
        await chrome.debugger.sendCommand(target, 'Runtime.evaluate', {
          expression: SUPPLIER_RENDERED_DOCUMENT_SCRIPT,
          contextId,
          awaitPromise: true,
          returnByValue: true
        })
      )
      return { url: snapshot.url, html: snapshot.markup }
    }
    return cdpValue(
      await chrome.debugger.sendCommand(target, 'Runtime.callFunctionOn', {
        functionDeclaration: requestInSupplier.toString(),
        executionContextId: contextId,
        arguments: [{ value: command }],
        awaitPromise: true,
        returnByValue: true
      })
    )
  })
}
