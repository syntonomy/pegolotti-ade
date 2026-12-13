import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type { DeveloperPermissionId } from '../../../../shared/app-lifecycle/permissions/developer-permissions-types'
import desktopProduct from '../../../../shared/distribution/desktop-product'
import { developerPermissionStatusLabel } from '../settings/developer-permissions/developer-permission-status'
import {
  usePegolottiSystemAccess,
  type PegolottiSystemAccessProgress
} from './use-pegolotti-system-access'

const permissions = [
  ['microphone', 'auto.components.settings.DeveloperPermissionsPane.16381e040a', 'Microphone'],
  ['camera', 'auto.components.settings.DeveloperPermissionsPane.e5b5f3d6b9', 'Camera'],
  ['screen', 'auto.components.settings.DeveloperPermissionsPane.515baa0f5c', 'Screen recording'],
  [
    'accessibility',
    'auto.components.settings.DeveloperPermissionsPane.5b2f22ca2d',
    'Accessibility'
  ],
  [
    'local-network',
    'auto.components.settings.DeveloperPermissionsPane.78b1e0b9d4',
    'Local network'
  ],
  ['automation', 'auto.components.settings.DeveloperPermissionsPane.e119f0d66b', 'Automation'],
  [
    'full-disk-access',
    'auto.components.settings.DeveloperPermissionsPane.c566bca278',
    'Full Disk Access'
  ]
] as const

export function PegolottiSystemAccess({
  profileId,
  onProgress
}: {
  profileId: string
  onProgress: (progress: PegolottiSystemAccessProgress) => void
}) {
  const t = useTranslate()
  const access = usePegolottiSystemAccess(profileId, onProgress)
  const supported = permissions.filter(([id]) =>
    access.states.some((state) => state.id === id && state.status !== 'unsupported')
  )
  if (!supported.length && !access.failed) {
    return null
  }
  const current = permissions.find(([id]) => id === access.step?.id)
  const remaining = supported.some(
    ([id]) =>
      !['granted', 'ready'].includes(
        access.states.find((state) => state.id === id)?.status ?? 'unknown'
      )
  )
  function guidance(id: DeveloperPermissionId, settings: boolean) {
    if (id === 'full-disk-access') {
      return t(
        'pegolotti.setup.diskGuidance',
        'In Full Disk Access, enable {{application}}. If it is missing, drag the app selected in Finder into the list, then turn it on. Return here when finished.',
        { application: desktopProduct.displayName }
      )
    }
    if (settings) {
      return t(
        'pegolotti.setup.settingsGuidance',
        'The correct macOS panel is open. Enable {{application}}, then return here. Your progress is saved if macOS asks you to reopen the app.',
        { application: desktopProduct.displayName }
      )
    }
    return t(
      'pegolotti.setup.promptGuidance',
      'Respond to the macOS request. If it offers to open System Settings, follow it and enable {{application}}. Return here after making your choice.',
      { application: desktopProduct.displayName }
    )
  }
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-semibold">
        {t('pegolotti.setup.systemTitle', 'Computer access')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t(
          'pegolotti.setup.guidedDescription',
          'Pegolotti opens the macOS requests one at a time. Accept each request; when a system setting is needed, the correct panel opens directly.'
        )}
      </p>
      {supported.map(([id, key, label]) => (
        <div key={id} className="flex items-center justify-between gap-3 text-sm">
          <span>{t(key, label)}</span>
          <span className="text-xs text-muted-foreground">
            {developerPermissionStatusLabel(
              id,
              access.states.find((state) => state.id === id)?.status,
              t
            )}
          </span>
        </div>
      ))}
      {access.running && (
        <div className="space-y-3 rounded-md border border-border bg-muted p-3">
          <p role="status" className="flex items-center gap-2 text-sm font-medium">
            {access.pending && <Loader2 className="size-4 animate-spin" />}
            {current
              ? t(current[1], current[2])
              : t('pegolotti.setup.checkingAccess', 'Checking access…')}
          </p>
          {access.step?.phase === 'waiting' && (
            <p className="text-sm">
              {access.step.resumed
                ? t(
                    'pegolotti.setup.resumedAccess',
                    'Setup has resumed after restarting. If you have already responded to this request, continue. Otherwise, open this setting to finish.'
                  )
                : guidance(access.step.id, access.step.openedSettings)}
            </p>
          )}
          {!access.pending && access.step?.phase === 'waiting' && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" onClick={() => void access.checkAndContinue()}>
                {t('pegolotti.setup.nextPermission', 'I have responded, continue')}
              </Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void access.retry()}>
                {t('pegolotti.setup.openPermissionSettings', 'Open this setting')}
              </Button>
            </div>
          )}
          {!access.pending && access.failed && (
            <Button type="button" size="sm" onClick={() => void access.retry()}>
              {t('pegolotti.setup.retry', 'Try again')}
            </Button>
          )}
          <Button type="button" size="sm" variant="ghost" onClick={access.stop}>
            {t('pegolotti.setup.stopRequests', 'Stop requests')}
          </Button>
        </div>
      )}
      {access.failed && (
        <p role="alert" className="text-sm">
          {t('pegolotti.setup.systemFailed', 'System access could not be checked. Try again.')}
        </p>
      )}
      {!access.running && (
        <div className="flex flex-wrap gap-2">
          {access.canConfirmExisting && (
            <Button
              type="button"
              size="sm"
              disabled={access.pending}
              onClick={() => void access.confirmExisting()}
            >
              {t('pegolotti.setup.confirmExistingAccess', 'I have already allowed this access')}
            </Button>
          )}
          {remaining && (
            <Button
              type="button"
              size="sm"
              variant={access.reviewed || access.canConfirmExisting ? 'outline' : 'default'}
              disabled={access.pending || access.failed}
              onClick={() => void access.start()}
            >
              {t('pegolotti.setup.requestMacAccess', 'Allow macOS access')}
            </Button>
          )}
          {(access.attempted || access.failed) && !access.reviewed && !access.pending && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void access.continueLimited()}
            >
              {t('pegolotti.setup.continueLimited', 'Continue with limited access')}
            </Button>
          )}
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={access.pending}
            onClick={() => void access.refresh().catch(() => undefined)}
          >
            {t('pegolotti.setup.checkAccess', 'Check access')}
          </Button>
        </div>
      )}
      {access.pending && !access.running && (
        <p role="status" className="text-sm">
          {t(
            'pegolotti.setup.stoppingRequests',
            'Finish responding to the current macOS request. No further request will open.'
          )}
        </p>
      )}
      {access.reviewed && remaining && (
        <p className="text-sm text-muted-foreground">
          {access.limitedChoice
            ? t(
                'pegolotti.setup.limitedChoiceInfo',
                'You chose to continue before completing computer access setup. You can resume these requests here.'
              )
            : access.limited
              ? t(
                  'pegolotti.setup.limitedAccess',
                  'Some access remains denied. The affected features remain limited until macOS grants access.'
                )
              : t(
                  'pegolotti.setup.unverifiedAccess',
                  'macOS does not automatically report the status of some access.'
                )}
        </p>
      )}
    </section>
  )
}
