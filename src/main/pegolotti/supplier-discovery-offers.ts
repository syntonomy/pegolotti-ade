import { randomUUID } from 'node:crypto'
import { isIP } from 'node:net'
import {
  pegolottiDiscoveryEvidenceSchema,
  type PegolottiDiscoveryEvidence,
  type PegolottiDiscoveryOffer
} from '../../shared/pegolotti-supplier-discovery'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'

function publicOfferUrl(value: string): string {
  const url = new URL(value)
  const host = url.hostname.toLowerCase().replace(/\.$/u, '')
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    isIP(host.replace(/^\[|\]$/gu, '')) ||
    !host.includes('.') ||
    /\.(?:localhost|local|internal|lan|test|invalid|onion)$/u.test(host)
  ) {
    throw new Error('Utilise l’adresse HTTPS publique de la fiche fournisseur.')
  }
  url.hostname = host
  url.hash = ''
  for (const key of new Set(url.searchParams.keys())) {
    if (/^utm_|^(?:gclid|fbclid|msclkid|srsltid|dclid|wbraid|gbraid|_ga)$/iu.test(key)) {
      url.searchParams.delete(key)
    }
  }
  url.searchParams.sort()
  return url.href
}

export function offerFromRow(row: SqliteRow): PegolottiDiscoveryOffer {
  return {
    ...pegolottiDiscoveryEvidenceSchema.parse(JSON.parse(String(row.details))),
    id: String(row.id),
    productId: String(row.productId),
    foundAt: String(row.foundAt),
    observedAt: String(row.observedAt),
    readAt: typeof row.readAt === 'string' ? row.readAt : null,
    decision: row.decision as PegolottiDiscoveryOffer['decision']
  }
}

function identityText(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
}

function readOfferIdentity(db: Database, productId: string, offer: PegolottiDiscoveryEvidence) {
  const reference = offer.reference && identityText(offer.reference)
  const name = identityText(offer.name)
  const rows = db
    .prepare(`
      SELECT * FROM supplierDiscoveryOffers WHERE productId = ? AND (
        sourceUrl = ? OR (sourceKey = ? AND instr(sourceUrl, ?) = 1)
      ) ORDER BY foundAt, id
    `)
    .all(productId, offer.sourceUrl, reference ?? name, `${new URL(offer.sourceUrl).origin}/`)
  const candidates = rows.map(offerFromRow)
  const sameUrl = (candidate: PegolottiDiscoveryOffer): boolean =>
    publicOfferUrl(candidate.sourceUrl) === offer.sourceUrl
  const exact = candidates.find((candidate) =>
    reference
      ? candidate.reference &&
        identityText(candidate.reference) === reference &&
        (sameUrl(candidate) ||
          identityText(candidate.supplierName) === identityText(offer.supplierName))
      : !candidate.reference && sameUrl(candidate) && identityText(candidate.name) === name
  )
  const uncertain = candidates.filter(
    (candidate) =>
      sameUrl(candidate) &&
      (!candidate.reference || !reference) &&
      identityText(candidate.name) === name
  )
  return exact ?? (uncertain.length === 1 ? uncertain[0] : undefined)
}

function offerTermsKey(offer: PegolottiDiscoveryEvidence): string {
  return JSON.stringify([
    offer.price?.amountCents ?? null,
    offer.price?.currency ?? null,
    offer.price?.taxBasis ?? null,
    offer.packaging ? identityText(offer.packaging).replace(/\s+/gu, '') : null
  ])
}

function rememberOfferTerms(db: Database, offer: PegolottiDiscoveryEvidence, offerId: string) {
  return (
    db
      .prepare(
        'INSERT OR IGNORE INTO supplierDiscoveryOfferTerms (offerId, termsKey) VALUES (?, ?)'
      )
      .run(offerId, offerTermsKey(offer)).changes > 0
  )
}

export function recordDiscoveryOffer(
  db: Database,
  productId: string,
  input: PegolottiDiscoveryEvidence
): { offer: PegolottiDiscoveryOffer; newOffer: boolean; newTerms: boolean } {
  const details = pegolottiDiscoveryEvidenceSchema.parse(input)
  details.sourceUrl = publicOfferUrl(details.sourceUrl)
  const now = new Date().toISOString()
  db.exec('SAVEPOINT supplierDiscoveryOffer')
  try {
    const previous = readOfferIdentity(db, productId, details)
    const id = previous?.id ?? randomUUID()
    const reference = details.reference ?? previous?.reference
    const sourceKey = identityText(reference ?? details.name)
    let newTerms = false
    if (previous) {
      rememberOfferTerms(db, previous, id)
      const currentPrice = details.price ?? previous.price
      const priorTax =
        currentPrice &&
        previous.price &&
        currentPrice.amountCents === previous.price.amountCents &&
        currentPrice.currency === previous.price.currency
          ? previous.price.taxBasis
          : undefined
      const terms = {
        ...details,
        ...(details.packaging === undefined && { packaging: previous.packaging }),
        price: currentPrice && { ...currentPrice, taxBasis: currentPrice.taxBasis ?? priorTax }
      }
      newTerms = rememberOfferTerms(db, terms, id)
    }
    const row = db
      .prepare(`
        INSERT INTO supplierDiscoveryOffers
          (id, productId, sourceUrl, sourceKey, details, foundAt, observedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET sourceUrl = excluded.sourceUrl,
          sourceKey = excluded.sourceKey, details = excluded.details,
          observedAt = excluded.observedAt, readAt = CASE WHEN ? THEN NULL ELSE readAt END
        RETURNING *
      `)
      .get(
        id,
        productId,
        details.sourceUrl,
        sourceKey,
        JSON.stringify({ ...details, reference }),
        now,
        now,
        Number(newTerms)
      )
    if (!row) {
      throw new Error('L’offre n’a pas pu être enregistrée.')
    }
    rememberOfferTerms(db, details, id)
    const offer = offerFromRow(row)
    db.exec('RELEASE supplierDiscoveryOffer')
    return { offer, newOffer: !previous, newTerms }
  } catch (error) {
    db.exec('ROLLBACK TO supplierDiscoveryOffer; RELEASE supplierDiscoveryOffer')
    throw error
  }
}
