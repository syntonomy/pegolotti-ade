export function supplierUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new Error('Adresse fournisseur invalide.')
  }
  const host = url.hostname.toLowerCase()
  if (
    typeof value !== 'string' ||
    value.length > 4096 ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    !host.includes('.') ||
    /^\d+\./.test(host) ||
    host.startsWith('[') ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('Utilisez une adresse HTTPS publique de votre fournisseur.')
  }
  return url
}

export function readPairingCode(code) {
  try {
    if (typeof code !== 'string' || code.length > 4096) {
      throw new Error('invalid_input')
    }
    const raw = code.trim().replace(/-/g, '+').replace(/_/g, '/')
    const value = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)))
    )
    const endpoint = new URL(value.endpoint)
    if (
      value.version !== 1 ||
      endpoint.protocol !== 'ws:' ||
      endpoint.hostname !== '127.0.0.1' ||
      !endpoint.port ||
      endpoint.pathname !== '/pegolotti-browser' ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.username ||
      endpoint.password ||
      !/^[A-Za-z0-9_-]{32,128}$/.test(value.token)
    ) {
      throw new Error('invalid_input')
    }
    return { endpoint: endpoint.href, token: value.token }
  } catch {
    throw new Error('Code invalide. Copiez un nouveau code depuis Pegolotti ADE.')
  }
}
