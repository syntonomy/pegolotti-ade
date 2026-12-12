import { useId, useState } from 'react'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useTranslate } from '@/i18n/use-translate'
import {
  getManagedAccountDisplayName,
  getManagedAccountInlineLabel
} from '../../../../shared/agent-accounts/managed-account-display-names'
import { pegolottiCodexAccountOrder } from '../../../../shared/pegolotti-ai-account-plan'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'
import { openPegolottiCodexAccounts } from './pegolotti-codex-account-setup'

const NO_BACKUP = 'none'

/** The owner's main AI account and the backup Pegolotti switches to when its quota is spent. */
export function PegolottiBackupAiAccount({
  profileId,
  sharingAllowed: knownSharing,
  titled = true
}: {
  profileId: string
  /** Defaults to the finished setup, which required the main account's permission. */
  sharingAllowed?: boolean
  titled?: boolean
}) {
  const t = useTranslate()
  const selectId = useId()
  const settings = useAppStore((state) => state.settings)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const setBackupAccount = window.api.pegolotti?.aiSharing.setBackupAccount
  if (!settings || !setBackupAccount) {
    return null
  }
  const sharingAllowed = knownSharing ?? Boolean(settings.pegolottiAccessSetup)
  const plan = settings.pegolottiAiAccountPlan
  const active =
    settings.activeCodexManagedAccountIdsByRuntime?.host ??
    settings.activeCodexManagedAccountId ??
    null
  const primary =
    plan && pegolottiCodexAccountOrder(plan).includes(active) ? plan.primaryCodexAccountId : active
  const accounts = (settings.codexManagedAccounts ?? [])
    .filter((account) => (account.managedHomeRuntime ?? 'host') === 'host')
    .map((account) => ({
      id: account.id,
      label: getManagedAccountInlineLabel({
        email: account.email,
        displayName: getManagedAccountDisplayName(
          settings.managedAccountDisplayNames,
          'codex',
          account.id
        )
      })
    }))
  const primaryLabel =
    accounts.find((account) => account.id === primary)?.label ??
    t('pegolotti.backupAccount.computerAccount', 'ChatGPT sign-in of this computer')
  const candidates = accounts.filter((account) => account.id !== primary)
  const backup = plan?.backupCodexAccountIds.find((id) =>
    candidates.some((account) => account.id === id)
  )

  async function choose(value: string) {
    setSaving(true)
    setFailed(false)
    await finishPegolottiAction(
      async () => {
        try {
          await setBackupAccount?.({ profileId, accountId: value === NO_BACKUP ? null : value })
        } catch {
          setFailed(true)
        }
      },
      () => setSaving(false)
    )
  }

  return (
    <section
      aria-label={t('pegolotti.backupAccount.title', 'Backup AI account')}
      className="space-y-2 text-sm"
    >
      {titled && (
        <p className="font-medium">{t('pegolotti.backupAccount.title', 'Backup AI account')}</p>
      )}
      <p className="text-muted-foreground">
        {t(
          'pegolotti.backupAccount.description',
          'When the main account reaches its usage limit, Pegolotti continues on the backup account with the same data sharing permission, without any action from you.'
        )}
      </p>
      <p>
        {t('pegolotti.backupAccount.primary', 'Main account: {{account}}', {
          account: primaryLabel
        })}
      </p>
      {candidates.length > 0 ? (
        <div className="space-y-2">
          <Label htmlFor={selectId}>{t('pegolotti.backupAccount.choose', 'Backup account')}</Label>
          <Select
            value={backup ?? NO_BACKUP}
            disabled={!sharingAllowed || saving}
            onValueChange={(value) => void choose(value)}
          >
            <SelectTrigger id={selectId} className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_BACKUP}>
                {t('pegolotti.backupAccount.none', 'No backup account')}
              </SelectItem>
              {candidates.map((account) => (
                <SelectItem key={account.id} value={account.id}>
                  {account.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground">
            {t(
              'pegolotti.backupAccount.empty',
              'Add a second ChatGPT account to use it as a backup.'
            )}
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => openPegolottiCodexAccounts(profileId)}
          >
            {t('pegolotti.backupAccount.add', 'Add an account')}
          </Button>
        </div>
      )}
      {!sharingAllowed && (
        <p role="status" className="text-xs text-muted-foreground">
          {t(
            'pegolotti.backupAccount.sharingFirst',
            'Allow data sharing for the main account first.'
          )}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-xs">
          {t(
            'pegolotti.backupAccount.failed',
            'The backup account could not be saved. Check the account and data sharing, then try again.'
          )}
        </p>
      )}
    </section>
  )
}
