import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  getManagedAccountDisplayName,
  getManagedAccountInlineLabel
} from '../../../../shared/agent-accounts/managed-account-display-names'
import { openPegolottiCodexAccounts } from './pegolotti-codex-account-setup'

/** The ChatGPT account new Pegolotti work runs on: a saved account or this computer's sign-in. */
export function usePegolottiCodexAccountLabel(): string | null {
  const t = useTranslate()
  const settings = useAppStore((state) => state.settings)
  if (!settings) {
    return null
  }
  const active =
    settings.activeCodexManagedAccountIdsByRuntime?.host ??
    settings.activeCodexManagedAccountId ??
    null
  const account = (settings.codexManagedAccounts ?? []).find(
    (entry) => entry.id === active && (entry.managedHomeRuntime ?? 'host') === 'host'
  )
  return account
    ? getManagedAccountInlineLabel({
        email: account.email,
        displayName: getManagedAccountDisplayName(
          settings.managedAccountDisplayNames,
          'codex',
          account.id
        )
      })
    : t('pegolotti.assistantSetup.defaultAccount', 'Default sign-in')
}

export function PegolottiAiAccountInUse({ profileId }: { profileId: string }) {
  const t = useTranslate()
  const label = usePegolottiCodexAccountLabel()
  if (!label) {
    return null
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="flex min-w-0 items-center gap-2">
        {t('pegolotti.assistantSetup.selectedAccount', 'Account in use')}
        <Badge variant="outline">{label}</Badge>
      </span>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => openPegolottiCodexAccounts(profileId)}
      >
        {t('pegolotti.assistantSetup.changeAccount', 'Change account')}
      </Button>
    </div>
  )
}
