import { expect, it, vi } from 'vitest'
import {
  createEasyCmdSupplierAdapter,
  type EasyCmdSupplierTransport
} from './easycmd-supplier-adapter'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalContractError } from './supplier-failure-log'

const origin = 'https://supplier.example'

function response(path: string, content: string | Record<string, unknown>): Response {
  const result =
    typeof content === 'string'
      ? new Response(content, { headers: { 'content-type': 'text/html' } })
      : Response.json(content)
  Object.defineProperty(result, 'url', { value: new URL(path, origin).href })
  return result
}

const preparation = `
  <input type="hidden" id="clientID" value="12">
  <input type="text" id="idCommande_text" value="CM000000">
  <div id="modalDesFamilles"></div>
  <script src="/Scripts/passerCommande_articles_1.js?version=1"></script>
`

it('imports catalogue pages by family and opens the verified order screen directly', async () => {
  const openCheckout = vi.fn(async () => 'cart' as const)
  const transport: EasyCmdSupplierTransport = {
    openLogin: async () => {},
    openCheckout,
    read: async () => response('/Home/PasserCommande', preparation),
    async postReadForm(path, body) {
      if (path === '/Home/getListeFamilles') {
        return response(path, {
          success: true,
          familles: [
            { idFamille: 40, libelle: 'Frais' },
            { idFamille: 20, libelle: 'Boissons' }
          ]
        })
      }
      const family = body.get('idFamille')
      if (path === '/Home/getListeSousFamilles') {
        return response(path, {
          success: true,
          sousFamille: family === '20' ? [{ idFamille: 21, libelle: 'Eau' }] : []
        })
      }
      if (path === '/Home/getListeArticles' && (family === '21' || family === '40')) {
        return response(path, {
          success: true,
          articles:
            family === '21'
              ? [
                  {
                    idArticle: 496,
                    libelle: 'Eau plate',
                    code: 'E005',
                    articlePrixVenteHT: 3.6,
                    nomImage: 'Bouteille 50cl.webp',
                    promotion: true,
                    EnStock: true
                  }
                ]
              : [{ idArticle: 950, libelle: 'Yaourt nature' }]
        })
      }
      throw new Error(`Unexpected fixture read ${path}: ${family}`)
    }
  }
  const supplier = createEasyCmdSupplierAdapter(
    'connector-fixture',
    {
      version: 4,
      protocol: 'easycmd',
      name: 'Easy CMD',
      origin
    },
    transport
  )
  const account = await supplier.verifyAccount!()
  const first = await supplier.catalogue!(account, null)
  const second = await supplier.catalogue!(account, first.nextCursor)
  expect(first.products).toMatchObject([
    {
      id: '496',
      reference: 'E005',
      category: 'Boissons / Eau',
      amountCents: 360,
      taxBasis: 'HT',
      imageUrl: 'https://supplier.example/content/images/articles/Bouteille%2050cl.webp',
      promotion: 'active',
      availability: 'available'
    }
  ])
  expect(second).toMatchObject({ products: [{ id: '950' }], nextCursor: null })

  expect(supplier.cart).toBeUndefined()
  const assertCurrent = () => {}
  await expect(supplier.openOrderPortal!('different-account', assertCurrent)).resolves.toEqual({
    status: 'session-required'
  })
  expect(openCheckout).not.toHaveBeenCalled()
  await expect(supplier.openOrderPortal!(account, assertCurrent)).resolves.toEqual({
    status: 'opened'
  })
  expect(openCheckout).toHaveBeenCalledWith(
    { cartUrl: 'https://supplier.example/Home/PasserCommande' },
    assertCurrent
  )
})

it('reports an expired session only on the real Easy CMD sign-in page', async () => {
  const verify = (path: string, html: string) =>
    createEasyCmdSupplierAdapter(
      'connector-fixture',
      { version: 4, protocol: 'easycmd', name: 'Easy CMD', origin },
      {
        openLogin: async () => {},
        openCheckout: async () => 'cart',
        read: async () => response(path, html),
        postReadForm: async () => {
          throw new Error('Unexpected form read')
        }
      }
    ).verifyAccount!()
  await expect(
    verify('/Account/Login?ReturnUrl=%2FHome%2FSelectClient', '<input name="Login">')
  ).rejects.toBeInstanceOf(SupplierLoginRequired)
  await expect(verify('/Home/Index', '<input type="password">')).rejects.toBeInstanceOf(
    SupplierLoginRequired
  )
  await expect(
    verify('/Home/SelectClient', '<select id="client"></select>')
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
  await expect(
    verify('/Home/PasserCommande', preparation.replace('id="clientID"', 'id="client"'))
  ).rejects.toBeInstanceOf(SupplierPortalContractError)
})
