import { describe, expect, it } from 'vitest'
import {
  anonymizePortalCapture,
  portalCaptureLeaks,
  portalCaptureLink,
  portalCaptureRecordLeaks
} from './portal-capture-anonymization'
import { readPortalCaptures } from './portal-capture-catalog'
import { readPortalCapture } from './portal-capture-readers'

const savedPage = `<!doctype html><html><head>
<meta name="csrf-token" content="a1b2c3d4e5">
<script nonce="n0nc3">
var prestashop = {"configuration":{"display_prices_tax_incl":false},"customer":{"firstname":"Camille","lastname":"Durand","email":"camille@bistrot.fr","is_logged":true},"urls":{"pages":{"cart":"https://grossiste.example.com/panier?action=show","pdf_invoice":"https://grossiste.example.com/index.php?controller=pdf-invoice&token=77aa01"}},"static_token":"5f4dcc3b5aa7","cart":{"id":91}};
</script>
<script>odoo.__session_info__ = {"uid": 4711, "is_public": false, "name": "Camille Durand"};</script>
<script>window.dataLayer = [{"userId":"884213"}]</script>
<!-- client 884213 -->
</head><body id="history">
<input type="hidden" id="clientID" name="idClient" value="884213">
<input type="hidden" name="token" value="5f4dcc3b5aa7">
<input type="email" name="email" value="camille@bistrot.fr">
<p>Le Bistrot de Camille, 12 rue des Lilas</p>
<p>Tél. 06 12 34 56 78 - SIRET 123 456 789 00012 - IBAN FR76 3000 6000 0112 3456 7890 189</p>
<a href="/index.php?controller=pdf-invoice&amp;id_order=42&amp;secure_key=9f8e7d6c">Facture</a>
<p>Carton de 24 bouteilles 33 cl, réf. 3017620422003, 11,04 € HT</p>
</body></html>`

describe('portal capture anonymization', () => {
  it('keeps what the readers use and masks the owner, the account and its secrets', () => {
    const anonymized = anonymizePortalCapture(savedPage, [
      'Le Bistrot de Camille',
      '12 rue des Lilas'
    ])
    for (const personal of [
      'Camille',
      'Durand',
      'camille@bistrot.fr',
      '884213',
      '4711',
      '5f4dcc3b5aa7',
      'a1b2c3d4e5',
      '06 12 34 56 78',
      '123 456 789 00012',
      'FR76 3000',
      '9f8e7d6c',
      'Lilas',
      'n0nc3',
      '77aa01'
    ]) {
      expect(anonymized).not.toContain(personal)
    }
    expect(anonymized).toContain(
      'var prestashop = {"configuration":{"display_prices_tax_incl":false},"urls":{"pages":{"cart":"https://grossiste.example.com/panier?action=show","pdf_invoice":"https://grossiste.example.com/index.php?controller=pdf-invoice"}},"customer":{"is_logged":true,"email":"client@example.invalid"}};'
    )
    expect(anonymized).toContain('odoo.__session_info__ = {"uid":2,"is_public":false};')
    expect(anonymized).toContain('Carton de 24 bouteilles 33 cl, réf. 3017620422003, 11,04 € HT')
    expect(portalCaptureLeaks(anonymized)).toEqual([])
    expect(portalCaptureLeaks(savedPage)).toEqual([
      'email',
      'phone',
      'secret-parameter',
      'not-anonymized'
    ])
    const url = 'https://grossiste.example.com/historique-commandes'
    expect(readPortalCapture('easycmd-account', anonymized, url)).toEqual({
      clientId: 'masque',
      accountKey: expect.any(String)
    })
    expect(readPortalCapture('odoo-account', anonymized, url)).toBe(2)
    expect(
      portalCaptureLink('https://shop.example.com/my/invoices/12?access_token=abc9&page=2')
    ).toBe('https://shop.example.com/my/invoices/12?page=2')
  })
})

const captures = await readPortalCaptures()

describe.skipIf(captures.length === 0)('recorded supplier pages', () => {
  it.each(captures)('$id stays anonymized and reads as recorded', (capture) => {
    expect(portalCaptureLeaks(capture.page)).toEqual([])
    expect(portalCaptureRecordLeaks(capture.description)).toEqual([])
    expect(readPortalCapture(capture.reader, capture.page, capture.url)).toEqual(capture.expected)
  })
})
