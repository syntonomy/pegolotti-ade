import {
  observeConnectorPortalPage,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import { current, type ConnectorPortalEntry } from './connector-portal-registry'
import { renderAnonymousPortalBaseline } from './connector-portal-anonymous-baseline'
import { continuesConnectorSignIn } from './connector-portal-sign-in-cookies'

const odooAccountPath = '/my/home'

async function readsOdooAccountPage(entry: ConnectorPortalEntry): Promise<boolean> {
  const added = !entry.paths.has(odooAccountPath)
  entry.paths.add(odooAccountPath)
  try {
    const page = await observeConnectorPortalPage(entry, entry.input.origin, odooAccountPath, () =>
      current(entry)
    )
    return (
      !page.challenge &&
      'odooAccount' in page &&
      page.odooAccount &&
      page.evidence.path === odooAccountPath
    )
  } catch {
    return false
  } finally {
    if (added) {
      entry.paths.delete(odooAccountPath)
    }
  }
}

// Hidden logout markup alone can be public; it proves a session only where an anonymous visitor is offered a sign-in instead.
async function signOutAbsentAnonymously(path: string | undefined, entry: ConnectorPortalEntry) {
  if (!path) {
    return false
  }
  const baseline = await renderAnonymousPortalBaseline(entry.input.origin, path)
  return baseline.ok && !baseline.signOutMarkup
}

export type ConnectorPortalHomeRead = {
  evidence: PegolottiConnectorPortalEvidence
  odooAccount: boolean
}

// A sign-out link alone can be hidden markup on a public page; require a login seen here or an account page.
export async function readConnectionProof(
  entry: ConnectorPortalEntry,
  home: ConnectorPortalHomeRead,
  signOut: boolean,
  protectedHome: Awaited<ConnectorPortalEntry['homeChallenge']>
) {
  if (entry.sawChallenge && signOut) {
    return 'sign-out-after-login'
  }
  if (entry.sawChallenge && protectedHome?.challenge) {
    return 'protected-home-readable'
  }
  // The same page loaded without logout markup before the sign-in form and carries it after: that sign-in opened it.
  if (
    entry.sawChallenge &&
    entry.signOutMarkup &&
    entry.markupBeforeLogin?.get(entry.signOutMarkup) === false
  ) {
    return 'sign-out-appeared-after-login'
  }
  // A catch-all route also answers /my/home; only an Odoo signed-in session marker proves the account.
  if (
    home.evidence.prestashop?.accountMarker ||
    home.odooAccount ||
    (await readsOdooAccountPage(entry))
  ) {
    return 'account-page'
  }
  // A window opening signed in, with every session cookie of an earlier proven sign-in unchanged, continues that session.
  const sessionCookies =
    !entry.sawChallenge && (signOut || entry.signOutMarkup !== undefined)
      ? await continuesConnectorSignIn(entry)
      : 0
  if (sessionCookies > 0) {
    console.info('[pegolotti] Session fournisseur reprise après une connexion prouvée', {
      reason: 'sign-in-cookies-unchanged',
      sessionCookies
    })
    return 'proven-session-continues'
  }
  if (await signOutAbsentAnonymously(entry.signOutMarkup, entry)) {
    return 'sign-out-absent-anonymously'
  }
  return undefined
}
