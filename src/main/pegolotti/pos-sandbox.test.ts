import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PegolottiPosSandboxCommandRequest } from '../../shared/pegolotti-pos-sandbox'
import { openPegolottiPosSandbox } from './pos-sandbox'

const day = '2026-11-18'
const commandId = (suffix: number) => `5b18f09c-f3b4-4b00-8000-${String(suffix).padStart(12, '0')}`

it('isolates a local simulated sale and preserves its revision and cash proof across reopening', async () => {
  const tempRoot = realpathSync(tmpdir())
  const userDataPath = mkdtempSync(join(tempRoot, 'pegolotti-pos-fixture-'))
  let enabled = true
  const profileId = 'fixture-local'
  const scope = {
    profileId,
    userDataPath,
    assertAccess: () => {
      if (!enabled) {
        throw new Error('Extension de recette désactivée.')
      }
    }
  }
  const databaseFile = (profile: string) =>
    join(userDataPath, 'profiles', profile, 'pegolotti-ade', 'pos-sandbox.sqlite3')
  const archive = join(userDataPath, 'pos.sqlite')
  const archiveBytes = Buffer.from('Source de recette en lecture seule')
  writeFileSync(archive, archiveBytes, { flag: 'wx' })

  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${day}T18:30:00.000Z`))
  try {
    const sandbox = openPegolottiPosSandbox(scope)
    const apply = (
      revision: number,
      id: number,
      command: PegolottiPosSandboxCommandRequest['command']
    ) => sandbox.apply({ profileId, revision, commandId: commandId(id), command })

    expect(await sandbox.read()).toMatchObject({ environment: 'sandbox', revision: 0, tickets: [] })
    const filters = { from: day, to: day, channel: 'Sur place', service: 'Déjeuner' } as const
    const reportRequest = { profileId, filters }
    expect(await sandbox.report(reportRequest)).toMatchObject({
      environment: 'sandbox',
      revision: 0,
      ticketCount: 0,
      collectedCents: 0
    })
    expect(existsSync(databaseFile(profileId))).toBe(false)
    await expect(sandbox.report({ profileId: 'different', filters })).rejects.toThrow(/profil/u)
    await expect(
      sandbox.report({ profileId, filters: { ...filters, to: '2026-11-17' } })
    ).rejects.toThrow()
    const createTicket: PegolottiPosSandboxCommandRequest['command'] = {
      kind: 'create-ticket',
      date: day,
      channel: 'Sur place',
      service: 'Déjeuner',
      lines: [{ name: 'Tourte de recette', quantity: 2, unitTtcCents: 550, taxRateBps: 1000 }]
    }
    await expect(
      sandbox.apply({
        profileId: 'different',
        revision: 0,
        commandId: commandId(1),
        command: createTicket
      })
    ).rejects.toThrow(/profil/u)
    enabled = false
    await expect(apply(0, 1, createTicket)).rejects.toThrow(/désactivée/u)
    expect(existsSync(databaseFile(profileId))).toBe(false)
    enabled = true

    const first = await apply(0, 1, createTicket)
    const ticket = first.tickets[0]
    const sessionId = ticket.sessionId
    expect(ticket).toMatchObject({ status: 'open', ttcCents: 1100, htCents: 1000, taxCents: 100 })
    await expect(apply(1, 2, { kind: 'close', sessionId, countedCents: 0 })).rejects.toThrow(
      /tickets restent/u
    )
    expect(
      await apply(1, 3, {
        kind: 'pay',
        ticketId: ticket.id,
        method: 'cash',
        amountCents: 600,
        tipCents: 50
      })
    ).toMatchObject({
      revision: 2,
      tickets: [{ status: 'partial' }]
    })
    const card = { kind: 'pay', ticketId: ticket.id, method: 'card', amountCents: 500 } as const
    const payments = await Promise.all([apply(2, 4, card), apply(2, 4, card)])
    expect(payments.map(({ duplicate }) => duplicate).sort()).toEqual([false, true])
    await expect(apply(2, 4, { ...card, amountCents: 499 })).rejects.toThrow(/autre contenu/u)
    await expect(
      apply(2, 5, { kind: 'move-cash', sessionId, amountCents: 200, reason: 'Apport de recette' })
    ).rejects.toThrow(/caisse a changé/u)
    const refunded = await apply(3, 6, {
      kind: 'refund',
      ticketId: ticket.id,
      lines: [{ lineId: ticket.lines[0].id, quantity: 1 }],
      reason: 'Retour de recette'
    })
    expect(refunded.refunds).toMatchObject([{ amountCents: 550 }])
    await apply(4, 7, {
      kind: 'move-cash',
      sessionId,
      amountCents: 200,
      reason: 'Apport de recette'
    })
    await expect(apply(5, 8, { kind: 'close', sessionId, countedCents: 299 })).rejects.toThrow(
      /Motif de l’écart/u
    )
    const close = { kind: 'close', sessionId, countedCents: 300 } as const
    const closed = await apply(5, 9, close)
    expect(closed).toMatchObject({
      revision: 6,
      sessions: [{ status: 'closed', expectedCents: 300, countedCents: 300, varianceCents: 0 }]
    })

    const reopened = openPegolottiPosSandbox(scope)
    expect(await reopened.read()).toEqual(closed)
    expect(
      await reopened.apply({ profileId, revision: 5, commandId: commandId(9), command: close })
    ).toEqual({ ...closed, duplicate: true })
    const closedReport = await reopened.report(reportRequest)
    expect(closedReport).toMatchObject({
      environment: 'sandbox',
      revision: 6,
      filters,
      ticketCount: 1,
      grossCents: 1100,
      netTtcCents: 550,
      netHtCents: 500,
      refundCents: 550,
      collectedCents: 550,
      tipsCents: 50,
      outstandingCents: 0,
      taxCents: 50,
      taxRows: [{ rateBps: 1000, htCents: 500, taxCents: 50 }],
      daily: [{ date: day, netTtcCents: 550 }]
    })
    expect(
      await reopened.report({ profileId, filters: { ...filters, channel: 'Livraison' } })
    ).toMatchObject({
      ticketCount: 0,
      csvRowCount: 0,
      netTtcCents: 0,
      taxRows: []
    })
    const draftTicket = (await apply(6, 10, createTicket)).tickets.at(-1)!
    const updated = await apply(7, 11, {
      kind: 'void',
      ticketId: draftTicket.id,
      reason: 'Annulation de recette'
    })
    expect(
      await reopened.exportCsv({ ...reportRequest, expectedRevision: closedReport.revision })
    ).toEqual({ status: 'stale' })
    expect(await reopened.report(reportRequest)).toMatchObject({
      revision: 8,
      ticketCount: 1,
      csvRowCount: 2,
      netTtcCents: 550
    })
    const exported = await reopened.exportCsv({ ...reportRequest, expectedRevision: 8 })
    expect(exported).toEqual({
      status: 'ready',
      suggestedName: 'caisse-sandbox-tickets.csv',
      csv:
        '\uFEFF"Ticket";"Jour";"Canal";"Statut";"TTC centimes";"HT centimes";"TVA centimes"\r\n' +
        '"SIM-5b18f09c-f3b4-4b00-8000-000000000001";"2026-11-18";"Sur place";"paid";"1100";"1000";"100"\r\n' +
        '"SIM-5b18f09c-f3b4-4b00-8000-000000000010";"2026-11-18";"Sur place";"void";"1100";"1000";"100"'
    })
    expect(await reopened.read()).toEqual(updated)
    const otherProfile = 'fixture-foreign'
    const other = openPegolottiPosSandbox({ ...scope, profileId: otherProfile })
    expect(await other.read()).toMatchObject({ revision: 0, tickets: [] })
    mkdirSync(join(userDataPath, 'profiles', otherProfile, 'pegolotti-ade'), { recursive: true })
    copyFileSync(databaseFile(profileId), databaseFile(otherProfile))
    await expect(other.read()).rejects.toThrow(/incompatible/u)

    enabled = false
    await expect(reopened.read()).rejects.toThrow(/désactivée/u)
    await expect(reopened.report(reportRequest)).rejects.toThrow(/désactivée/u)
    expect(readFileSync(archive)).toEqual(archiveBytes)
  } finally {
    vi.useRealTimers()
    expect(realpathSync(userDataPath)).toBe(userDataPath)
    expect(dirname(userDataPath)).toBe(tempRoot)
    rmSync(userDataPath, { recursive: true, force: true })
  }
})
