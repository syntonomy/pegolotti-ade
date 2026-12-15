import { createHash, randomBytes } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { session, type Cookie } from 'electron'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { pegolottiConnectorIdForOrigin } from './connector-activation-record'
import type { ConnectorPortalEntry } from './connector-portal-registry'
import { supplierPortalPartition } from './supplier-portal-linked-handoff'

const FORMAT = 'pegolotti-connector-sign-in-cookies-v2'
const MAX_FINGERPRINTS = 32

function cookieKey(cookie: Cookie): string {
  return JSON.stringify([cookie.domain ?? '', cookie.path ?? '', cookie.name, cookie.value])
}

function partitionOf(profileId: string, origin: string): string {
  return supplierPortalPartition(profileId, pegolottiConnectorIdForOrigin(origin))
}

function storePath(profileId: string, origin: string): string {
  const key = createHash('sha256')
    .update(JSON.stringify([profileId, partitionOf(profileId, origin)]))
    .digest('hex')
  return join(
    getOrcaProfileDirectory(profileId),
    'browser-session-cookies',
    'supplier-sign-ins',
    `${key}.json`
  )
}

// Script-unreadable cookies scoped to the portal's own host; consent, bot-protection and identity-host cookies never count.
async function readSessionCookies(entry: ConnectorPortalEntry): Promise<Cookie[]> {
  const host = URL.parse(entry.input.origin)?.hostname.toLowerCase()
  if (!host || !entry.session.usesNativeSession()) {
    return []
  }
  const partition = partitionOf(entry.input.profileId, entry.input.origin)
  const cookies = await session.fromPartition(partition, { cache: false }).cookies.get({})
  return cookies.filter(
    (cookie) => cookie.httpOnly === true && cookie.domain?.replace(/^\./, '').toLowerCase() === host
  )
}

function fingerprint(salt: string, key: string): string {
  return createHash('sha256').update(salt).update(key).digest('hex')
}

type SignInStore = { salt: string; fingerprints: string[]; signedInPages: string[] }

// Pages seen fully loaded without logout markup before this window's sign-in form and with it afterwards.
function signedInPages(entry: ConnectorPortalEntry): string[] {
  return [...(entry.markupBeforeLogin ?? [])]
    .filter(([page, before]) => before === false && entry.pageMarkup?.get(page) === true)
    .map(([page]) => page)
    .slice(0, MAX_FINGERPRINTS)
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []
}

async function readStore(path: string): Promise<SignInStore | null> {
  try {
    const stored: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (
      typeof stored === 'object' &&
      stored !== null &&
      'format' in stored &&
      stored.format === FORMAT &&
      'salt' in stored &&
      typeof stored.salt === 'string' &&
      'fingerprints' in stored &&
      'signedInPages' in stored
    ) {
      return {
        salt: stored.salt,
        fingerprints: strings(stored.fingerprints),
        signedInPages: strings(stored.signedInPages)
      }
    }
  } catch {
    // A missing or unreadable store proves nothing.
  }
  return null
}

/** Taken at every sign-in form, so cookies already there when the latest one showed never count. */
export function snapshotConnectorSignInCookies(entry: ConnectorPortalEntry): void {
  entry.cookiesBeforeSignIn = readSessionCookies(entry)
    .then((cookies) => new Set(cookies.map(cookieKey)))
    .catch(() => undefined)
}

/** After a proven sign-in: keeps salted hashes of the session cookies it created or changed, never their values. */
export async function rememberConnectorSignInCookies(
  entry: ConnectorPortalEntry,
  snapshot: ConnectorPortalEntry['cookiesBeforeSignIn']
): Promise<void> {
  // A sign-in form shown since the proof started replaced the snapshot; that sign-in proves its own cookies.
  const before = entry.cookiesBeforeSignIn === snapshot ? await snapshot : undefined
  if (!before) {
    return
  }
  const created = (await readSessionCookies(entry))
    .map(cookieKey)
    .filter((key) => !before.has(key))
    .slice(0, MAX_FINGERPRINTS)
  if (entry.cookiesBeforeSignIn !== snapshot) {
    return
  }
  const pages = signedInPages(entry)
  // Without a page that only signed-in visits mark, cookies kept after a server-side logout would look alive.
  if (created.length === 0 || pages.length === 0) {
    await forgetConnectorSignInCookies(entry.input.profileId, entry.input.origin)
    return
  }
  const salt = randomBytes(32).toString('hex')
  const path = storePath(entry.input.profileId, entry.input.origin)
  const temporary = `${path}.${process.pid}.tmp`
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const store = {
    format: FORMAT,
    salt,
    fingerprints: created.map((key) => fingerprint(salt, key)),
    signedInPages: pages
  }
  await writeFile(temporary, JSON.stringify(store), { mode: 0o600 })
  await rename(temporary, path)
}

/** How many session cookies the last proven sign-in set, when all are unchanged and a page only signed-in visits mark carries logout markup now; else 0. */
export async function continuesConnectorSignIn(entry: ConnectorPortalEntry): Promise<number> {
  const stored = await readStore(storePath(entry.input.profileId, entry.input.origin))
  if (
    !stored ||
    stored.fingerprints.length === 0 ||
    !stored.signedInPages.some((page) => entry.pageMarkup?.get(page) === true)
  ) {
    return 0
  }
  const present = new Set(
    (await readSessionCookies(entry)).map((cookie) => fingerprint(stored.salt, cookieKey(cookie)))
  )
  return stored.fingerprints.every((value) => present.has(value)) ? stored.fingerprints.length : 0
}

export async function forgetConnectorSignInCookies(
  profileId: string,
  origin: string
): Promise<void> {
  // A store left behind still proves nothing once its sign-in cookies change.
  await rm(storePath(profileId, origin), { force: true }).catch(() => undefined)
}
