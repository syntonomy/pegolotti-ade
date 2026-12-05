import assert from 'node:assert/strict'
import { app } from 'electron'
import { createDeclarativeSupplierSession } from '../../../../src/main/pegolotti/declarative-supplier-session.ts'
import { createDeclarativeSupplierAdapter } from '../../../../src/main/pegolotti/declarative-supplier-adapter.ts'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../../../src/shared/pegolotti-connector-manifest.ts'
import { SupplierLoginRequired } from '../../../../src/main/pegolotti/supplier-adapter.ts'
import { SupplierPortalHttpError } from '../../../../src/main/pegolotti/supplier-failure-log.ts'

export async function verifyRenderedNetwork() {
  const origin = 'https://rendered-native-edit.example.com'
  const browserSessions = new Set()
  let writeReceived = false
  let changeAccount = false
  let duplicate = false
  let accountId = 'fictitious-account'
  let accountStatus = 200
  const fixture = (request) => {
    const url = new URL(request.url)
    assert.equal(url.origin, origin)
    if (request.method !== 'GET') {
      writeReceived = true
      return new Response('Write refused', { status: 409 })
    }
    if (url.pathname === '/buyer-data') {
      return Response.json(
        { buyer: { id: accountId }, accessToken: 'FICTITIOUS-UNPROJECTED' },
        { status: accountStatus }
      )
    }
    if (url.pathname === '/listing-data') {
      if (changeAccount) {
        accountId = 'different-account'
      }
      return Response.json({
        rows: Array.from({ length: 51 }, (_, index) => ({
          code: `carrots-${index}`,
          label: 'Carottes',
          net: '12,40'
        })),
        authentication: { token: 'FICTITIOUS-UNPROJECTED' }
      })
    }
    const endpoint = url.pathname === '/account' ? '/buyer-data' : '/listing-data'
    return new Response(
      `<!doctype html><html><body><main id="listing"></main><script>
      fetch('${endpoint}?privateContext=FICTITIOUS-PRIVATE&locale=fr')
        .then(response => response.json()).then(data => {
          document.getElementById('listing').textContent = data.rows ? data.rows[0].label : 'Compte connecté';
        });
      ${duplicate ? `fetch('${endpoint}?privateContext=ANOTHER-PRIVATE&locale=fr');` : ''}
      fetch('/cart/lines', {method:'POST', body:'fictitious'}).catch(() => {});
      </script></body></html>`,
      { headers: { 'content-type': 'text/html' } }
    )
  }
  const register = (_event, contents) => {
    if (!browserSessions.has(contents.session)) {
      browserSessions.add(contents.session)
      contents.session.protocol.handle('https', fixture)
    }
  }
  app.on('web-contents-created', register)
  const manifest = pegolottiDeclarativeSupplierManifestSchema.parse({
    version: 1,
    name: 'Fournisseur rendu de recette',
    origin,
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/shop',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart/lines'
    },
    orderSource: 'invoice',
    invoiceImport: { mode: 'manual', reason: 'Factures manuelles.' },
    renderedNetwork: {
      account: { pagePath: '/account', responsePath: '/buyer-data' },
      catalogue: { pagePath: '/shop', responsePath: '/listing-data' }
    },
    responses: {
      account: { kind: 'record', fields: { id: { kind: 'get', path: ['buyer', 'id'] } } },
      catalogue: {
        kind: 'record',
        fields: {
          products: {
            kind: 'list',
            path: ['rows'],
            item: {
              kind: 'record',
              fields: {
                id: { kind: 'get', path: ['code'] },
                name: { kind: 'get', path: ['label'] },
                amountCents: { kind: 'get', path: ['net'], convert: 'euro-cents' }
              }
            }
          },
          nextCursor: { kind: 'literal', value: null }
        }
      }
    },
    recipe: {
      account: { buyer: { id: 'fictitious-account' } },
      catalogueFirst: { rows: [] },
      catalogueNext: { rows: [] },
      cart: [{ lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }, { lines: [] }]
    }
  })
  const id = 'connector-1234567890abcdef'
  const owner = createDeclarativeSupplierSession('rendered-network-profile', id, manifest)
  const supplier = createDeclarativeSupplierSession('rendered-network-profile', id, manifest, {
    passive: true
  })
  const cold = createDeclarativeSupplierSession('rendered-network-cold-profile', id, manifest, {
    passive: true
  })
  const adapter = createDeclarativeSupplierAdapter(id, manifest, supplier)
  try {
    const account = await adapter.verifyAccount()
    const catalogue = await adapter.catalogue(account, null)
    assert.equal(catalogue.products.length, 51)
    assert.deepEqual(catalogue.products.at(-1), {
      id: 'carrots-50',
      name: 'Carottes',
      amountCents: 1240,
      sourceUrl: null,
      imageUrl: null
    })
    assert.equal(catalogue.nextCursor, null)
    assert.equal(catalogue.incomplete, true)
    assert.equal(catalogue.partialReason, 'portal-limit')
    assert.ok(!JSON.stringify(catalogue).includes('FICTITIOUS-'))
    assert.equal(writeReceived, false)
    duplicate = true
    await assert.rejects(adapter.verifyAccount())
    duplicate = false
    changeAccount = true
    await assert.rejects(adapter.catalogue(account, null))
    await createDeclarativeSupplierAdapter(id, manifest, cold).verifyAccount()
    accountStatus = 401
    await assert.rejects(adapter.verifyAccount(), SupplierLoginRequired)
    accountStatus = 403
    await assert.rejects(
      adapter.verifyAccount(),
      (error) => error instanceof SupplierPortalHttpError && error.status === 403
    )
    assert.equal(writeReceived, false)
    return true
  } finally {
    supplier.close()
    cold.close()
    owner.close()
    app.off('web-contents-created', register)
    for (const browserSession of browserSessions) {
      browserSession.protocol.unhandle('https')
    }
  }
}
