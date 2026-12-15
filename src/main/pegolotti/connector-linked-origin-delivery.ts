import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorManifestIssue } from './connector-manifest-issue-report'
import type { ConnectorLinkedOriginRecord } from './connector-portal-registry'
import { linkedPagePath } from '../../shared/pegolotti-connector-routes'
import { isConnectorReadPath } from './connector-portal-route-policy'

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : null
}

/** Fills omitted linked-shop fields from the task: used shops, their admission pages, identity hosts. */
export function connectorManifestWithLinkedOrigins(
  blob: string,
  saved: readonly ConnectorLinkedOriginRecord[] = [],
  identityOrigins: readonly string[] = []
): string {
  let parsed: Record<string, unknown> | null
  try {
    parsed = record(JSON.parse(blob))
  } catch {
    return blob
  }
  const manifest = parsed
  if (!manifest || manifest.version !== 1 || !saved.length) {
    return blob
  }
  const attached = new Set(saved.map(({ origin }) => origin))
  const used = new Set<string>()
  const addUsed = (origin: unknown) => {
    if (typeof origin === 'string' && origin !== manifest.origin && attached.has(origin)) {
      used.add(origin)
    }
  }
  for (const program of Object.values(record(manifest.programs) ?? {})) {
    const reads = record(program)?.reads
    for (const read of Array.isArray(reads) ? reads : []) {
      addUsed(record(read)?.origin)
    }
  }
  Object.values(record(manifest.routeOrigins) ?? {}).forEach(addUsed)
  const declared = 'linkedOrigins' in manifest ? manifest.linkedOrigins : [...used]
  if (!Array.isArray(declared) || !declared.length) {
    return blob
  }
  const entries = saved.flatMap(({ origin, url }) =>
    declared.includes(origin) &&
    linkedPagePath.safeParse(url).success &&
    isConnectorReadPath(new URL(url).pathname)
      ? [url]
      : []
  )
  const identity = identityOrigins.filter((origin) => !declared.includes(origin)).slice(0, 8)
  const filled = {
    ...(!('linkedOrigins' in manifest) && { linkedOrigins: declared }),
    ...(!('linkedEntries' in manifest) && entries.length && { linkedEntries: entries }),
    ...(!('identityOrigins' in manifest) && identity.length && { identityOrigins: identity })
  }
  return Object.keys(filled).length ? JSON.stringify({ ...manifest, ...filled }) : blob
}

export type ConnectorLinkedSiteRecords = {
  origins: readonly string[]
  entries: readonly string[]
  identityOrigins: readonly string[]
}

const issue = (path: (string | number)[], code: string, message: string) => ({
  path,
  code,
  message
})

/** Declared shops, relay pages and identity hosts come from the task's records or the replaced delivery. */
export function unrecordedConnectorLinkedSite(
  manifest: PegolottiConnectorManifest,
  recorded: ConnectorLinkedSiteRecords
): ConnectorManifestIssue[] {
  if (manifest.version !== 1) {
    return []
  }
  return [
    ...(manifest.linkedOrigins ?? []).flatMap((origin, index) =>
      recorded.origins.includes(origin) && !recorded.identityOrigins.includes(origin)
        ? []
        : [
            issue(
              ['linkedOrigins', index],
              'linked-origin-unattached',
              'Cette boutique liée n’a pas été rattachée par la session vérifiée de la tâche. Rattache-la avec sitePublic={siteRef:"…",rattacher:true} avant de la déclarer.'
            )
          ]
    ),
    ...(manifest.linkedEntries ?? []).flatMap((entry, index) =>
      recorded.entries.includes(entry) && isConnectorReadPath(new URL(entry).pathname)
        ? []
        : [
            issue(
              ['linkedEntries', index],
              'linked-entry-unrecorded',
              'Une page d’entrée de boutique liée est celle enregistrée au rattachement ; omets linkedEntries pour qu’ADE la reprenne.'
            )
          ]
    ),
    ...(manifest.identityOrigins ?? []).flatMap((origin, index) =>
      recorded.identityOrigins.includes(origin)
        ? []
        : [
            issue(
              ['identityOrigins', index],
              'identity-origin-unrecorded',
              'Ce service d’identité n’a pas été observé par la session vérifiée de la tâche ; omets identityOrigins pour qu’ADE reprenne ceux observés.'
            )
          ]
    )
  ]
}
