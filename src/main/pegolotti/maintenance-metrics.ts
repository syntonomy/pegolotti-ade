import type { PegolottiLogFilters, PegolottiMaintenanceMetrics } from '../../shared/pegolotti-logs'
import { pegolottiBuildSourceRef } from '../../shared/pegolotti-maintenance-validation'
import { exposeUtcTimestamp } from '../runtime/orchestration/db/utc-timestamp'
import type Database from '../sqlite/sync-database'
import { maintenanceDeliveryStage, receiptSchema } from './maintenance-delivery-evidence'

export type FinishedMaintenanceAttempt = {
  startedAt: string | null
  completedAt: string | null
  retry: boolean
}

export function readMaintenanceMetrics(
  db: Database,
  profileId: string,
  currentBuild: string,
  filters: PegolottiLogFilters,
  readAttempt: ((incidentId: string) => FinishedMaintenanceAttempt | null) | null,
  now = Date.now()
): PegolottiMaintenanceMetrics {
  const since = filters.periodDays
    ? new Date(now - filters.periodDays * 86_400_000).toISOString()
    : null
  const scoped = `
    FROM pegolottiLogs AS incident
    WHERE category = 'incident'
      AND (?1 IS NULL OR supplierId = ?1) AND (?2 IS NULL OR operation = ?2)
      AND (?3 IS NULL OR category = ?3) AND (?4 IS NULL OR lastAt >= ?4)
  `
  const params = [
    filters.supplierId ?? null,
    filters.operation ?? null,
    filters.category ?? null,
    since
  ] as const
  const incidents = db.prepare(`SELECT id ${scoped}`).all(...params)
  const result: PegolottiMaintenanceMetrics = {
    incidentCount: incidents.length,
    diagnostics: null,
    verifiedCandidates: 0,
    installed: 0,
    restored: 0,
    reappearances: { count: 0, trackedInstalls: 0 }
  }
  if (readAttempt) {
    try {
      const attempts = incidents.flatMap(({ id }) => {
        const attempt = readAttempt(String(id))
        return attempt ? [attempt] : []
      })
      const durations = attempts
        .flatMap(({ startedAt, completedAt }) => {
          const start = Date.parse(exposeUtcTimestamp(startedAt) ?? '')
          const end = Date.parse(exposeUtcTimestamp(completedAt) ?? '')
          return Number.isFinite(start) && Number.isFinite(end) && end >= start ? [end - start] : []
        })
        .sort((a, b) => a - b)
      const mid = Math.floor(durations.length / 2)
      result.diagnostics = {
        completed: attempts.length,
        timed: durations.length,
        medianMs: durations.length
          ? (durations[mid]! + durations[Math.floor((durations.length - 1) / 2)]!) / 2
          : null,
        retries: attempts.filter(({ retry }) => retry).length
      }
    } catch {
      // Le magasin natif peut être en cours de récupération.
    }
  }
  const knownBuilds = [
    currentBuild,
    ...db
      .prepare('SELECT DISTINCT build FROM pegolottiLogs')
      .all()
      .map(({ build }) => String(build))
  ]
  const receipts = db
    .prepare(`
    SELECT delivery.document, incidents.*
    FROM pegolottiMaintenanceDelivery AS delivery
    JOIN (SELECT id, supplierId, operation, code, httpStatus ${scoped}) AS incidents
      ON incidents.id = json_extract(delivery.document, '$.scope.incidentId')
    WHERE delivery.profileId = ?5
  `)
    .all(...params, profileId)
  const repeated = new Set<string>()
  for (const receiptRow of receipts) {
    const receipt = receiptSchema.safeParse(JSON.parse(String(receiptRow.document))).data
    if (!receipt || receipt.scope.profileId !== profileId) {
      continue
    }
    const stage = maintenanceDeliveryStage(receipt)
    result.verifiedCandidates += Number(stage !== 'rejected')
    result.installed += Number(stage === 'installed')
    result.restored += Number(stage === 'restored')
    const observedAt = receipt.launch?.candidate.observedAt
    const commit = receipt.candidate.commit
    if (
      stage !== 'installed' ||
      !observedAt ||
      !knownBuilds.some((build) => sameBuild(build, commit))
    ) {
      continue
    }
    result.reappearances.trackedInstalls++
    const recurrences = db
      .prepare(`
      SELECT id, build FROM pegolottiLogs
      WHERE id <> ? AND supplierId = ? AND operation = ? AND code = ? AND httpStatus = ?
        AND lastAt > ?
    `)
      .all(
        receipt.scope.incidentId,
        receiptRow.supplierId ?? '',
        receiptRow.operation ?? '',
        receiptRow.code ?? '',
        receiptRow.httpStatus ?? 0,
        observedAt
      )
    for (const { id, build } of recurrences) {
      if (sameBuild(String(build), commit)) {
        repeated.add(String(id))
      }
    }
  }
  result.reappearances.count = repeated.size
  return result
}

function sameBuild(build: string, commit: string): boolean {
  const source = pegolottiBuildSourceRef(build)
  return Boolean(source && commit.startsWith(source))
}
