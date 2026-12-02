import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { maintenanceDeliveryStage } from './maintenance-delivery-evidence'
import {
  initializeMaintenanceDeliveryJournal,
  MaintenanceDeliveryJournal
} from './maintenance-delivery-journal'
import { PegolottiLogStore } from './pegolotti-logs'

const request = {
  incidentBuild: '1.0.0+aaaaaaaaaaaa',
  scope: {
    profileId: 'restaurant-recette',
    incidentId: 'ecran-blanc',
    taskId: 'mission-maintenance',
    dispatchId: 'worker-codex'
  },
  source: {
    status: 'checks-required',
    worktreeId: 'espace-worker',
    baseCommit: 'a'.repeat(40),
    commit: 'b'.repeat(40)
  },
  incumbent: {
    commit: 'a'.repeat(40),
    sha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824'
  },
  candidate: {
    commit: 'b'.repeat(40),
    sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  }
} as const

const validation = {
  id: 'rapport-validation',
  isolatedProfileId: 'profil-temporaire-de-recette',
  cleanSource: true,
  measuredArtifactSha256: createHash('sha256').update('abc').digest('hex'),
  measuredIncumbentSha256: createHash('sha256').update('hello').digest('hex'),
  typecheck: 'passed',
  regression: 'passed',
  isolatedStartup: 'passed',
  profileCompatibility: 'passed'
} as const

const signedValidation = { ...validation, signedProofSha256: 'f'.repeat(64) }

const before = {
  processId: 10,
  instanceId: 'pegolotti-en-cours',
  profileId: request.scope.profileId
} as const

const ready = {
  status: 'ready',
  processId: 11,
  instanceId: 'processus-simule',
  profileId: request.scope.profileId,
  profileChecksPassed: true
} as const

it('refuses crossed proofs and rejected source, checks or measured artifact before any launch', () => {
  const db = new Database(':memory:')
  try {
    initializeMaintenanceDeliveryJournal(db)
    const journal = new MaintenanceDeliveryJournal((read) => read(db))
    expect(() =>
      journal.recordValidation(request, {
        request: { ...request, scope: { ...request.scope, dispatchId: 'autre-worker' } },
        validation
      })
    ).toThrow('La preuve de validation ne correspond pas à ce correctif.')
    expect(journal.read(request.scope)).toBeNull()
    expect(() => journal.recordValidation(request, { request, validation })).toThrow(
      'La validation doit correspondre au dernier contrôle de ce correctif.'
    )

    const incorrectProofs = [
      { ...validation, cleanSource: false },
      { ...validation, isolatedProfileId: request.scope.profileId },
      { ...validation, regression: 'failed' as const },
      { ...validation, measuredArtifactSha256: 'c'.repeat(64) },
      { ...validation, measuredIncumbentSha256: 'd'.repeat(64) }
    ]
    for (const [index, invalid] of incorrectProofs.entries()) {
      const rejected = { ...request, scope: { ...request.scope, dispatchId: `worker-${index}` } }
      const sourceReview = journal.recordSourceReview(rejected)
      expect(sourceReview).toMatchObject({ reportedCommitMatchesBase: true, delivery: null })
      const receipt = journal.recordValidation(rejected, {
        request: rejected,
        validation: { ...invalid, signedProofSha256: signedValidation.signedProofSha256 }
      })
      expect(maintenanceDeliveryStage(receipt)).toBe('rejected')
      expect(() => journal.authorize(rejected.scope, 'decision-rejetee', before)).toThrow(
        'La livraison exige un candidat vérifié et une autorisation unique.'
      )
    }
    expect(journal.readActive(request.scope.profileId)).toBeNull()
    journal.recordSourceReview(request)
    expect(
      maintenanceDeliveryStage(journal.recordValidation(request, { request, validation }))
    ).toBe('verified')
    expect(() => journal.authorize(request.scope, 'decision-validée', before)).toThrow(
      'La livraison exige une preuve de publication signée.'
    )
    expect(journal.readActive(request.scope.profileId)).toBeNull()
    journal.recordValidation(request, { request, validation: signedValidation })
    expect(() =>
      journal.authorize(request.scope, 'decision-validée', {
        ...before,
        profileId: 'profil-voisin'
      })
    ).toThrow('Le processus source utilise un autre profil.')
    const installation = journal.authorize(request.scope, 'decision-validée', before)
    expect(maintenanceDeliveryStage(installation)).toBe('candidate-pending')
    expect(() =>
      journal.authorize(request.scope, 'decision-validée', {
        ...before,
        instanceId: 'autre-origine'
      })
    ).toThrow('La livraison exige un candidat vérifié et une autorisation unique.')
    for (const oldProcess of [{ processId: before.processId }, { instanceId: before.instanceId }]) {
      expect(() =>
        journal.recordObservation({
          scope: request.scope,
          attemptId: installation.launch!.candidate.id,
          outcome: { ...ready, ...oldProcess, artifact: request.candidate }
        })
      ).toThrow('La sonde doit attester un nouveau processus pour ce lancement.')
    }
    expect(
      maintenanceDeliveryStage(
        journal.recordObservation({
          scope: request.scope,
          attemptId: installation.launch!.candidate.id,
          outcome: { ...ready, artifact: request.candidate }
        })
      )
    ).toBe('installed')
    expect(journal.readActive(request.scope.profileId)).toBeNull()

    const revised = { ...request, scope: { ...request.scope, dispatchId: 'nouveau-correctif' } }
    journal.recordSourceReview(revised)
    journal.recordValidation(revised, { request: revised, validation: signedValidation })
    journal.recordSourceReview({
      ...revised,
      source: { ...revised.source, commit: 'c'.repeat(40) }
    })
    expect(journal.readSourceReview(revised.scope)?.delivery).toBeNull()
    expect(() => journal.authorize(revised.scope, 'decision-ancienne-preuve', before)).toThrow(
      'La livraison exige un candidat vérifié et une autorisation unique.'
    )
  } finally {
    db.close()
  }
})

it('resumes the same launch after an interruption and verifies the original artifact before attesting restoration', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pegolotti-maintenance-recipe-'))
  const openLogs = () => new PegolottiLogStore(folder, '1.0.0')
  const simulatedProcesses = new Map<string, { commit: string; sha256: string }>()
  const ensureStarted = (id: string, artifact: { commit: string; sha256: string }): void => {
    if (!simulatedProcesses.has(id)) {
      simulatedProcesses.set(id, artifact)
    }
  }

  try {
    const logs = openLogs()
    logs.report({ code: 'startup-failed', operation: 'startup' })
    const log = logs.list({ category: 'incident' }).items[0]!
    const incident = {
      ...request,
      incidentBuild: log.build,
      scope: { ...request.scope, incidentId: log.id }
    }
    let journal = logs.maintenanceDelivery
    expect(journal.recordSourceReview(incident)).toMatchObject({
      incidentBuild: '1.0.0',
      reportedCommitMatchesBase: false,
      delivery: null
    })
    journal.recordValidation(incident, { request: incident, validation: signedValidation })
    const installation = journal.authorize(incident.scope, 'decision-restaurateur', before)
    const candidateAttempt = installation.launch!.candidate.id
    ensureStarted(candidateAttempt, request.candidate)

    journal = openLogs().maintenanceDelivery
    const pending = journal.readActive(incident.scope.profileId)!
    expect(maintenanceDeliveryStage(pending)).toBe('candidate-pending')
    expect(journal.readSourceReview(incident.scope)?.delivery).toBe('candidate-pending')
    expect(journal.readSourceReview({ ...incident.scope, profileId: 'autre-profile' })).toBeNull()
    expect(journal.readSourceReview({ ...incident.scope, dispatchId: 'autre-dispatch' })).toBeNull()
    const recoveredAttempt = journal.authorize(incident.scope, 'decision-restaurateur', before)
      .launch!.candidate.id
    ensureStarted(recoveredAttempt, pending.candidate)
    const failure = {
      scope: incident.scope,
      attemptId: candidateAttempt,
      outcome: { status: 'failed', reason: 'readiness-expired' }
    } as const
    const rollback = journal.recordObservation(failure)
    const rollbackAttempt = rollback.launch!.rollback!.id
    expect(maintenanceDeliveryStage(rollback)).toBe('rollback-pending')
    ensureStarted(rollbackAttempt, request.incumbent)

    journal = openLogs().maintenanceDelivery
    const resume = journal.readActive(incident.scope.profileId)!
    expect(journal.recordObservation(failure).launch!.rollback!.id).toBe(rollbackAttempt)
    expect(maintenanceDeliveryStage(resume)).toBe('rollback-pending')
    ensureStarted(resume.launch!.rollback!.id, request.incumbent)
    expect([...simulatedProcesses.keys()]).toEqual([candidateAttempt, rollbackAttempt])

    expect(() =>
      journal.recordObservation({
        scope: incident.scope,
        attemptId: 'autre-lancement',
        outcome: { ...ready, artifact: request.incumbent }
      })
    ).toThrow('La sonde ne correspond pas à ce lancement.')
    expect(() =>
      journal.recordObservation({
        scope: incident.scope,
        attemptId: rollbackAttempt,
        outcome: { ...ready, profileId: 'autre-restaurant', artifact: request.incumbent }
      })
    ).toThrow('La version ou le profil observé ne correspond pas au lancement.')
    expect(() =>
      journal.recordObservation({
        scope: incident.scope,
        attemptId: rollbackAttempt,
        outcome: { ...ready, ...before, artifact: request.incumbent }
      })
    ).toThrow('La sonde doit attester un nouveau processus pour ce lancement.')
    expect(() =>
      journal.recordObservation({
        scope: incident.scope,
        attemptId: rollbackAttempt,
        outcome: { ...ready, artifact: request.candidate }
      })
    ).toThrow('La version ou le profil observé ne correspond pas au lancement.')
    expect(journal.readSourceReview(incident.scope)?.delivery).toBe('rollback-pending')

    const incumbent = simulatedProcesses.get(rollbackAttempt)!
    const observation = {
      scope: incident.scope,
      attemptId: rollbackAttempt,
      outcome: { ...ready, artifact: incumbent }
    }
    const restored = journal.recordObservation(observation)
    expect(maintenanceDeliveryStage(restored)).toBe('restored')
    expect(journal.recordObservation(observation)).toEqual(restored)
    expect(journal.readActive(incident.scope.profileId)).toBeNull()
    expect(journal.readSourceReview(incident.scope)?.delivery).toBe('restored')
    expect(openLogs().get(log.id)?.build).toBe('1.0.0')
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('measures native diagnostic retries and counts only post-install reappearances on the verified build', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'pegolotti-maintenance-metrics-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date('2026-11-20T10:00:00.000Z'))
    const prior = new PegolottiLogStore(folder, request.incidentBuild)
    const event = { code: 'startup-failed', operation: 'startup' } as const
    prior.report(event)
    const [incident] = prior.list({}).items
    const target = { ...request, scope: { ...request.scope, incidentId: incident.id } }
    const journal = prior.maintenanceDelivery
    journal.recordSourceReview(target)
    journal.recordValidation(target, { request: target, validation: signedValidation })
    const authorized = journal.authorize(target.scope, 'decision-maintenance', before)
    const next = new PegolottiLogStore(folder, '1.0.1+bbbbbbbbbbbb')
    next.report(event)
    vi.setSystemTime(new Date('2026-11-20T10:10:00.000Z'))
    journal.recordObservation({
      scope: target.scope,
      attemptId: authorized.launch!.candidate.id,
      outcome: { ...ready, artifact: target.candidate }
    })
    const profileId = target.scope.profileId
    expect(next.maintenanceMetrics(profileId, {}, null).reappearances).toEqual({
      count: 0,
      trackedInstalls: 1
    })
    vi.setSystemTime(new Date('2026-11-20T10:30:00.000Z'))
    prior.report(event)
    expect(next.maintenanceMetrics(profileId, {}, null).reappearances.count).toBe(0)
    next.report(event)
    expect(
      next.maintenanceMetrics(profileId, { offset: 80, periodDays: 1 }, (id) =>
        id === incident.id
          ? {
              startedAt: '2026-11-20 10:01:00',
              completedAt: '2026-11-20 10:05:30',
              retry: true
            }
          : null
      )
    ).toEqual({
      incidentCount: 2,
      diagnostics: { completed: 1, timed: 1, medianMs: 270_000, retries: 1 },
      verifiedCandidates: 1,
      installed: 1,
      restored: 0,
      reappearances: { count: 1, trackedInstalls: 1 }
    })
    const db = new Database(join(folder, 'maintenance.sqlite3'))
    try {
      db.exec(`UPDATE pegolottiMaintenanceDelivery SET document =
        json_remove(document, '$.launch.candidate.observedAt')`)
    } finally {
      db.close()
    }
    expect(next.maintenanceMetrics(profileId, {}, null)).toMatchObject({
      diagnostics: null,
      installed: 1,
      reappearances: { count: 0, trackedInstalls: 0 }
    })
  } finally {
    vi.useRealTimers()
    await rm(folder, { recursive: true, force: true })
  }
})
