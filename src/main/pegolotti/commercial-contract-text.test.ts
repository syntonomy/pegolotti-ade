import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type * as pdfClient from '../google/google-pdf-text-client'
import Database from '../sqlite/sync-database'
import { initializePegolottiBasketCartApplication } from './basket-cart-application-store'
import { readCommercialContractText } from './commercial-contract-text'
import { connectorRecipeInvoicePdf } from './connector-recipe-pdf'
import {
  DeclaredCommercialConditions,
  initializeDeclaredCommercialConditions
} from './declared-commercial-conditions'
import { declaredCommercialExample } from './declared-commercial-example'

vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))

it('keeps the exact approved contract after another formula replaces it', async (ctx) => {
  const folder = await mkdtemp(join(tmpdir(), 'pegolotti-commercial-contract-'))
  const path = join(folder, 'Accord.pdf')
  ctx.onTestFinished(async () => {
    await unlink(path)
    await rmdir(folder)
  })
  await writeFile(path, connectorRecipeInvoicePdf(['Minimum 100 EUR HT.', 'Port 12 EUR HT.']))
  const reading = await readCommercialContractText(path)
  expect(reading).toMatchObject({
    status: 'read',
    text: '--- page 1 ---\nMinimum 100 EUR HT.\nPort 12 EUR HT.',
    source: { kind: 'contract', fileName: 'Accord.pdf', edited: false, pages: 1, textPageCount: 1 }
  })
  if (reading.status !== 'read') {
    return
  }
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  db.exec("CREATE TABLE suppliers (id TEXT PRIMARY KEY); INSERT INTO suppliers VALUES ('bullays')")
  initializeDeclaredCommercialConditions(db)
  initializePegolottiBasketCartApplication(db)
  const conditions = new DeclaredCommercialConditions((visit) => visit(db))
  const example = conditions.example('bullays', 0)
  const previous = conditions.confirm('bullays', 1, example.proposal!.id)
  const imported = conditions.importContract('bullays', 1, reading)
  expect(imported).toMatchObject({ revision: 2, active: previous.active, proposal: null })
  const text = 'Minimum 100 EUR HT. Port 12 EUR HT. Franco 250 EUR HT. Remise 5 %.'
  const revised = conditions.save('bullays', { text, expectedRevision: 2, retainContract: true })
  expect(revised.source).toEqual({ ...reading.source, edited: true })
  const { program, summary } = declaredCommercialExample('bullays')
  const proposed = conditions.propose('bullays', { program, summary, revision: 3 })
  const confirmed = conditions.confirm('bullays', 3, proposed.proposal!.id)
  expect(confirmed.active).toMatchObject({
    revision: 3,
    text,
    source: revised.source,
    example: false
  })
  const replacementProgram = { ...program, rules: [] }
  const newProposal = conditions.propose('bullays', {
    program: replacementProgram,
    summary: 'Aucun minimum, aucun port.',
    revision: 3
  })
  expect(() => conditions.confirm('bullays', 3, proposed.proposal!.id)).toThrow()
  expect(conditions.read('bullays', { includeHistory: true }).history).toHaveLength(1)
  const replaced = conditions.confirm('bullays', 3, newProposal.proposal!.id)
  const history = conditions.read('bullays', { includeHistory: true }).history!
  const [archivedContract, archivedExample] = history
  expect(archivedContract).toMatchObject({
    revision: 3,
    text,
    source: { ...reading.source, edited: true },
    supersededAt: replaced.active!.activatedAt
  })
  expect(archivedExample).toMatchObject({ revision: 1, example: true })
  const archived = db
    .prepare('SELECT document FROM supplierCommercialConditionVersions WHERE sequence = ?')
    .get(archivedContract!.sequence)
  expect(JSON.parse(String(archived?.document)).program).toEqual(program)
  expect(conditions.read('bullays').history).toBeUndefined()
  expect(conditions.activeFor('bullays')?.program).toEqual(replacementProgram)
  expect(
    conditions.save('bullays', { text: 'Nouveau texte', expectedRevision: 3 }).source
  ).toBeUndefined()
  expect(conditions.read('bullays', { includeHistory: true }).history).toEqual(history)
})

it('selects two scheduled approvals in Paris civil order across the daylight saving change', (ctx) => {
  vi.useFakeTimers({ toFake: ['Date'] })
  ctx.onTestFinished(() => {
    vi.useRealTimers()
  })
  vi.setSystemTime(new Date('2026-03-27T08:00:00.000Z'))
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  db.exec("CREATE TABLE suppliers (id TEXT PRIMARY KEY); INSERT INTO suppliers VALUES ('bullays')")
  initializeDeclaredCommercialConditions(db)
  initializePegolottiBasketCartApplication(db)
  const conditions = new DeclaredCommercialConditions((visit) => visit(db))
  const { text, program, summary } = declaredCommercialExample('bullays')
  const legacy = {
    revision: 1,
    text,
    program,
    summary,
    example: true,
    activatedAt: '2026-01-01T09:00:00.000Z',
    updatedAt: '2026-01-01T09:00:00.000Z'
  }
  db.prepare('INSERT INTO supplierDeclaredCommercialConditions VALUES (?, ?)').run(
    'bullays',
    JSON.stringify({
      revision: 1,
      text,
      updatedAt: legacy.updatedAt,
      proposal: null,
      active: legacy
    })
  )

  const tomorrow = conditions.propose('bullays', { revision: 1, program, summary: 'Tarif du 30' })
  conditions.confirm('bullays', 1, tomorrow.proposal!.id, { effectiveFrom: '2026-03-30' })
  const earlier = conditions.propose('bullays', { revision: 1, program, summary: 'Tarif du 29' })
  conditions.confirm('bullays', 1, earlier.proposal!.id, { effectiveFrom: '2026-03-29' })
  const change = conditions.propose('bullays', {
    revision: 1,
    program,
    summary: 'Tarif corrigé du 29'
  })
  expect(() =>
    conditions.confirm('bullays', 1, change.proposal!.id, { effectiveFrom: '2026-03-29' })
  ).toThrow()
  conditions.confirm('bullays', 1, change.proposal!.id, {
    effectiveFrom: '2026-03-29',
    replacesVersionId: earlier.proposal!.id
  })
  const justBefore = new Date('2026-03-28T22:59:59.999Z')
  const firstEffect = new Date('2026-03-28T23:00:00.000Z')
  const nextEffect = new Date('2026-03-29T22:00:00.000Z')
  expect(conditions.dispatchFor('bullays', justBefore)).toMatchObject({
    condition: { summary, effectiveUntil: '2026-03-28' },
    validUntil: firstEffect.getTime()
  })
  expect(conditions.dispatchFor('bullays', firstEffect)).toMatchObject({
    condition: {
      summary: 'Tarif corrigé du 29',
      effectiveFrom: '2026-03-29',
      effectiveUntil: '2026-03-29',
      replacesVersionId: earlier.proposal!.id
    },
    validUntil: nextEffect.getTime()
  })
  expect(conditions.read('bullays', { includeHistory: true, now: nextEffect })).toMatchObject({
    active: { summary: 'Tarif du 30', effectiveFrom: '2026-03-30' },
    scheduled: [],
    history: [{ summary: 'Tarif corrigé du 29' }, { summary }, { summary: 'Tarif du 29' }]
  })
})
