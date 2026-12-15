import type {
  HostAccountSignInChannel,
  HostAccountSignInProvider,
  HostAccountSignInStatus
} from '../../../../shared/agent-accounts/host-account-sign-in-types'
import type { RuntimeAccountServices } from './runtime-account-controller'

/** Wraps the user's own host Codex pick; undefined is a new sign-in that becomes selected. */
export type UserHostCodexSelection = <T>(
  accountId: string | null | undefined,
  select: () => Promise<T>
) => Promise<T>

export type HostAccountSignInArgs = [
  provider: HostAccountSignInProvider,
  channel: HostAccountSignInChannel,
  accountId?: string
]

/** Adds, or re-authenticates `accountId`, a host account whose login a client on another device
 *  finishes; a new Codex account becomes the user's own pick. */
export async function runHostAccountSignIn(
  { claudeAccounts, codexAccounts, onUserHostCodexSelection: wrap }: RuntimeAccountServices,
  ...[provider, channel, accountId]: HostAccountSignInArgs
): Promise<Pick<HostAccountSignInStatus, 'claude' | 'codex'>> {
  if (provider === 'claude') {
    return { claude: await claudeAccounts.signInWithPastedCode(channel, accountId) }
  }
  const signIn = () => codexAccounts.signInWithDeviceCode(channel, accountId)
  return { codex: await (accountId !== undefined || !wrap ? signIn() : wrap(undefined, signIn)) }
}
