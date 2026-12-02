import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiArchivedCommercialConditions,
  PegolottiConfirmedCommercialConditions
} from '../../shared/pegolotti-declared-commercial-conditions'
import type Database from '../sqlite/sync-database'
import { agreementBoundary } from './commercial-condition-dates'
import { gptDispatchCivilDate } from './gpt-dispatch/civil-date'

export type StoredCommercialConditions = PegolottiConfirmedCommercialConditions & {
  program: unknown
  updatedAt: string
  pricingText?: string
}

type DatedConditions = StoredCommercialConditions & { effectiveFrom: string; versionId: string }

export function initializeDeclaredConditionVersions(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierCommercialConditionVersions (
      sequence INTEGER PRIMARY KEY,
      supplierId TEXT NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
      versionId TEXT NOT NULL UNIQUE,
      effectiveFrom TEXT NOT NULL,
      confirmedAt TEXT NOT NULL,
      document TEXT NOT NULL CHECK (json_valid(document))
    );
    CREATE INDEX IF NOT EXISTS supplierCommercialConditionVersionsByDate
      ON supplierCommercialConditionVersions(supplierId, effectiveFrom, sequence);
  `)
}

export function publicConditionVersion(
  version: StoredCommercialConditions
): PegolottiConfirmedCommercialConditions {
  const {
    program: _program,
    updatedAt: _updatedAt,
    pricingText: _pricingText,
    ...visible
  } = version
  return visible
}

export function confirmConditionVersion(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  version: DatedConditions,
  today: string,
  replacesVersionId?: string
): void {
  if (version.effectiveFrom < today) {
    throw new Error('La date d’effet doit être aujourd’hui ou une date à venir.')
  }
  const existing = db
    .prepare(`
    SELECT versionId FROM supplierCommercialConditionVersions
    WHERE supplierId = ? AND effectiveFrom = ? ORDER BY sequence DESC LIMIT 1
  `)
    .get(supplierId, version.effectiveFrom)?.versionId
  if (
    (replacesVersionId && replacesVersionId !== existing) ||
    (existing && version.effectiveFrom > today && !replacesVersionId)
  ) {
    throw new Error('Une autre version est prévue à cette date. Vérifie-la avant de la remplacer.')
  }
  const following = db
    .prepare(`
    SELECT json_extract(document, '$.amendment.baseFingerprint') AS amendmentBase
    FROM supplierCommercialConditionVersions WHERE supplierId = ? AND effectiveFrom > ?
    ORDER BY effectiveFrom, sequence DESC LIMIT 1
  `)
    .get(supplierId, version.effectiveFrom)
  if (following?.amendmentBase) {
    throw new Error(
      'Un avenant prévu dépend des conditions à cette date. Réexamine cet avenant avant de modifier sa base.'
    )
  }
  db.prepare(`
    INSERT INTO supplierCommercialConditionVersions
      (supplierId, versionId, effectiveFrom, confirmedAt, document) VALUES (?, ?, ?, ?, ?)
  `).run(
    supplierId,
    version.versionId,
    version.effectiveFrom,
    version.activatedAt,
    JSON.stringify({
      ...version,
      ...(typeof existing === 'string' && { replacesVersionId: existing })
    })
  )
}

export function readActiveConditionVersion(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  legacy: StoredCommercialConditions | null,
  now: Date
): { active: StoredCommercialConditions | null; validUntil: number } {
  const today = gptDispatchCivilDate(now)
  const at = now.toISOString()
  const active = db
    .prepare(`
    SELECT document FROM supplierCommercialConditionVersions
    WHERE supplierId = ? AND effectiveFrom <= ? AND confirmedAt <= ?
    ORDER BY effectiveFrom DESC, sequence DESC LIMIT 1
  `)
    .get(supplierId, today, at)?.document
  const next = db
    .prepare(`
    SELECT effectiveFrom FROM supplierCommercialConditionVersions
    WHERE supplierId = ? AND effectiveFrom > ? AND confirmedAt <= ?
    ORDER BY effectiveFrom LIMIT 1
  `)
    .get(supplierId, today, at)?.effectiveFrom
  return {
    active:
      typeof active === 'string'
        ? (JSON.parse(active) as StoredCommercialConditions)
        : legacy && legacy.activatedAt <= at
          ? legacy
          : null,
    validUntil: typeof next === 'string' ? agreementBoundary(next) : Infinity
  }
}

export function readConditionVersionHistory(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  legacy: StoredCommercialConditions | null,
  now: Date
): {
  history: PegolottiArchivedCommercialConditions[]
  scheduled: PegolottiConfirmedCommercialConditions[]
} {
  const at = now.toISOString()
  const today = gptDispatchCivilDate(now)
  const history = db
    .prepare(`
    WITH ordered AS (
      SELECT sequence, effectiveFrom, document,
        LEAD(effectiveFrom) OVER timeline AS nextStart,
        LEAD(confirmedAt) OVER timeline AS nextConfirmedAt
      FROM supplierCommercialConditionVersions
      WHERE supplierId = ? AND confirmedAt <= ?
      WINDOW timeline AS (ORDER BY effectiveFrom, sequence)
    )
    SELECT sequence, effectiveFrom, nextStart, nextConfirmedAt,
      json_remove(document, '$.program', '$.updatedAt') AS document FROM ordered
    WHERE nextStart <= ? OR nextStart = effectiveFrom
    ORDER BY effectiveFrom DESC, sequence DESC LIMIT 20
  `)
    .all(supplierId, at, today)
    .map((row): PegolottiArchivedCommercialConditions => ({
      ...publicConditionVersion(JSON.parse(String(row.document)) as StoredCommercialConditions),
      sequence: Number(row.sequence),
      supersededAt:
        row.effectiveFrom === row.nextStart
          ? String(row.nextConfirmedAt)
          : replacementInstant(String(row.nextStart), String(row.nextConfirmedAt))
    }))
  if (legacy && legacy.activatedAt <= at) {
    const first = db
      .prepare(`
      SELECT effectiveFrom, confirmedAt FROM supplierCommercialConditionVersions
      WHERE supplierId = ? AND effectiveFrom <= ? AND confirmedAt <= ?
      ORDER BY effectiveFrom, sequence LIMIT 1
    `)
      .get(supplierId, today, at)
    if (first) {
      history.push({
        ...publicConditionVersion(legacy),
        sequence: 0,
        supersededAt: replacementInstant(String(first.effectiveFrom), String(first.confirmedAt))
      })
    }
  }
  const previous = db
    .prepare(`
    SELECT sequence, supersededAt, json_remove(document, '$.program', '$.updatedAt') AS document
    FROM supplierCommercialConditionHistory
    WHERE supplierId = ? AND supersededAt <= ? ORDER BY sequence DESC LIMIT 20
  `)
    .all(supplierId, at)
  const scheduled = db
    .prepare(`
    SELECT json_remove(document, '$.program', '$.updatedAt') AS document
    FROM supplierCommercialConditionVersions
    WHERE supplierId = ? AND sequence IN (
      SELECT MAX(sequence) FROM supplierCommercialConditionVersions
      WHERE supplierId = ? AND effectiveFrom > ? AND confirmedAt <= ?
      GROUP BY effectiveFrom
    ) ORDER BY effectiveFrom
  `)
    .all(supplierId, supplierId, today, at)
    .map(({ document }) =>
      publicConditionVersion(JSON.parse(String(document)) as StoredCommercialConditions)
    )
  return {
    history: [
      ...history,
      ...previous.map((row) => ({
        ...publicConditionVersion(JSON.parse(String(row.document)) as StoredCommercialConditions),
        sequence: Number(row.sequence),
        supersededAt: String(row.supersededAt)
      }))
    ]
      .sort((left, right) => right.supersededAt.localeCompare(left.supersededAt))
      .slice(0, 20),
    scheduled
  }
}

function replacementInstant(effectiveFrom: string, confirmedAt: string): string {
  return new Date(Math.max(agreementBoundary(effectiveFrom), Date.parse(confirmedAt))).toISOString()
}
