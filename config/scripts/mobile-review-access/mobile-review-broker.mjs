import { createServer } from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import { isDirectInvocation } from '../tool-invocation/script-entry-detection.mjs'
import { loadReviewBrokerConfig, createReviewPairingCommand } from './review-pairing-command.mjs'

const CSP =
  "default-src 'none'; img-src data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      })[character]
  )
}

function page(content, runtimeEnabled) {
  const runtimeForm = runtimeEnabled
    ? '<form method="post" action="/pair"><button name="action" value="pair-runtime">Préparer une invitation pour le bureau</button></form>'
    : ''
  return `<!doctype html><html lang="fr"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Accès de revue Pegolotti ADE</title><main><h1>Accès de revue Pegolotti ADE</h1><p>Environnement séparé contenant uniquement des données fictives. Chaque appareil reçoit sa propre invitation temporaire.</p>${content}<form method="post" action="/pair"><button name="action" value="pair">Préparer une invitation pour cet appareil</button></form>${runtimeForm}<p>Le jumelage autorise cet appareil jusqu’à sa révocation. Ne partagez pas le lien reçu. Les réponses du modèle nécessitent un hôte et un fournisseur disponibles.</p></main></html>`
}

async function readForm(request) {
  if (
    !/^application\/x-www-form-urlencoded(?:;\s*charset=utf-8)?$/i.test(
      request.headers['content-type'] ?? ''
    )
  ) {
    return null
  }
  let bytes = 0
  const chunks = []
  for await (const chunk of request) {
    bytes += chunk.length
    if (bytes > 128) {
      return null
    }
    chunks.push(chunk)
  }
  const form = Buffer.concat(chunks).toString('utf8')
  return form === 'action=pair' ? 'mobile' : form === 'action=pair-runtime' ? 'runtime' : null
}

export function createReviewBroker(config) {
  const issuePairing = createReviewPairingCommand(config)
  const runtimeEnabled = Boolean(config.runtimeCommand)
  const recentRequests = []
  let activeCommand = null
  const server = createServer({ maxHeaderSize: 4096 }, async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('Referrer-Policy', 'no-referrer')
    response.setHeader('Content-Security-Policy', CSP)
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    const send = (status, body) => {
      if (!response.destroyed) {
        response.writeHead(status).end(body)
      }
    }
    try {
      const localHost = `127.0.0.1:${server.address()?.port}`
      if (
        request.socket.remoteAddress !== '127.0.0.1' ||
        ![new URL(config.publicOrigin).host, localHost].includes(request.headers.host)
      ) {
        return send(403, 'Accès refusé.')
      }
      if (request.method === 'GET' && request.url === '/healthz') {
        response.setHeader('Content-Type', 'application/json')
        return send(200, '{"status":"ok"}')
      }
      const header = request.headers.authorization
      if (
        typeof header !== 'string' ||
        header.length > 1024 ||
        !timingSafeEqual(createHash('sha256').update(header).digest(), config.authorizationDigest)
      ) {
        response.setHeader('WWW-Authenticate', 'Basic realm="Pegolotti review", charset="UTF-8"')
        return send(401, 'Authentification requise.')
      }
      if (request.method === 'GET' && request.url === '/') {
        return send(200, page('', runtimeEnabled))
      }
      if (request.method !== 'POST' || request.url !== '/pair') {
        return send(404, 'Introuvable.')
      }
      if (
        request.headers.origin !== config.publicOrigin ||
        (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')
      ) {
        return send(403, 'Origine refusée.')
      }
      const scope = await readForm(request)
      if (!scope || (scope === 'runtime' && !runtimeEnabled)) {
        return send(400, 'Demande invalide.')
      }
      const now = Date.now()
      while (recentRequests.length && recentRequests[0] <= now - 60_000) {
        recentRequests.shift()
      }
      if (activeCommand || recentRequests.length >= 16) {
        response.setHeader('Retry-After', '5')
        return send(429, 'Une demande est en cours ou la limite est atteinte. Réessayez.')
      }
      recentRequests.push(now)
      const controller = new AbortController()
      activeCommand = controller
      const abandon = () => {
        if (!response.writableEnded) {
          controller.abort()
        }
      }
      response.once('close', abandon)
      try {
        const offer = await issuePairing(controller.signal, scope)
        if (controller.signal.aborted || response.destroyed) {
          return
        }
        let instructions
        if (scope === 'mobile') {
          const { default: QRCode } = await import('qrcode')
          const svg = await QRCode.toString(offer.pairingUrl, {
            type: 'svg',
            width: 320,
            margin: 4
          })
          const image = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
          instructions = `<img src="${image}" alt="Code QR de jumelage de cet appareil"><p><a rel="noreferrer" href="${escapeHtml(offer.pairingUrl)}">Ouvrir dans Pegolotti ADE mobile</a></p><p>Ou copiez le lien dans le champ de jumelage de l’application :</p>`
        } else {
          instructions =
            '<p>Dans Pegolotti ADE sur votre ordinateur, ouvrez les paramètres des serveurs distants, ajoutez un serveur et collez ce lien :</p>'
        }
        send(
          200,
          page(
            `<h2>Invitation prête</h2><p>À utiliser avant ${escapeHtml(new Date(offer.expiresAt).toISOString())}.</p>${instructions}<textarea readonly rows="5" cols="48" aria-label="Lien de jumelage">${escapeHtml(offer.pairingUrl)}</textarea>`,
            runtimeEnabled
          )
        )
      } finally {
        response.off('close', abandon)
        activeCommand = null
      }
    } catch {
      send(503, 'Invitation non confirmée. Réessayez plus tard ou contactez Syntonomy.')
    }
  })
  server.maxConnections = 32
  server.headersTimeout = 5000
  server.requestTimeout = 5000
  server.keepAliveTimeout = 1000
  server.maxRequestsPerSocket = 32
  return {
    server,
    close() {
      activeCommand?.abort()
      server.close()
      server.closeAllConnections()
    }
  }
}

if (isDirectInvocation(import.meta.url, process.argv[1])) {
  try {
    const [arg] = process.argv.slice(2)
    if (process.argv.length !== 3 || !arg.startsWith('--config=')) {
      throw new Error('Configuration required')
    }
    const config = await loadReviewBrokerConfig(arg.slice(9))
    const broker = createReviewBroker(config)
    broker.server.once('error', () => {
      process.stderr.write('Broker local indisponible.\n')
      process.exitCode = 1
    })
    broker.server.listen(config.port, '127.0.0.1', () => {
      process.stdout.write(
        `${JSON.stringify({ status: 'listening-loopback-only', port: broker.server.address().port })}\n`
      )
    })
    process.once('SIGTERM', () => broker.close())
    process.once('SIGINT', () => broker.close())
  } catch {
    process.stderr.write('Configuration du broker refusée.\n')
    process.exitCode = 1
  }
}
