import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { PegolottiAiSharingStatus } from '../../../../shared/pegolotti-ai-sharing'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { finishPegolottiAction } from './pegolotti-action-lifecycle'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { PegolottiAiReport } from './PegolottiAiReport'
import { openAppHttpLink } from '@/lib/browser/navigation/app-http-link-open'

const PRIVACY_URL = 'https://pegolotti-assistance.pegolotti.chatgpt.site/confidentialite/'

export function PegolottiAiSharingPanel({
  bot,
  profileId,
  workspaceId: requestedWorkspaceId,
  showReport = false
}: {
  bot?: Bot
  profileId: string | null
  workspaceId?: string
  showReport?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const mounted = useMountedRef()
  const consents = useAppStore((state) => state.settings?.pegolottiAiSharingConsents)
  const [response, setResponse] = useState<{
    key: string
    status: PegolottiAiSharingStatus
  } | null>(null)
  const [expanded, setExpanded] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  const [revision, setRevision] = useState(0)
  const workspaceId =
    requestedWorkspaceId ?? (bot ? folderWorkspaceKey(bot.folderWorkspaceId) : undefined)
  const activeTab = useAppStore((state) => {
    if (!workspaceId) {
      return undefined
    }
    const groups = state.groupsByWorktree[workspaceId] ?? []
    const group =
      groups.find((item) => item.id === state.activeGroupIdByWorktree[workspaceId]) ?? groups[0]
    return state.unifiedTabsByWorktree[workspaceId]?.find((tab) => tab.id === group?.activeTabId)
  })
  const chatTab = activeTab?.contentType === 'agent-session' ? activeTab : null
  const agent = chatTab?.agentSessionAgent ?? bot?.agent
  const hostId = chatTab?.executionHostId ?? bot?.hostId ?? LOCAL_EXECUTION_HOST_ID
  const sessionId = chatTab?.entityId ?? bot?.chatSessionId ?? undefined
  const scopeKey = JSON.stringify([profileId, agent, hostId, sessionId, workspaceId])
  const status = response?.key === scopeKey ? response.status : null

  function current(): boolean {
    const state = useAppStore.getState()
    return mounted.current && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }

  useEffect(() => {
    const api = window.api.pegolotti?.aiSharing
    if (!profileId || !api || !agent) {
      return
    }
    let active = true
    void api.read({ profileId, agent, hostId, sessionId, workspaceId }).then(
      (result) => {
        const state = useAppStore.getState()
        if (active && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching) {
          setResponse({ key: scopeKey, status: result })
          setError(false)
        }
      },
      () => {
        if (active) {
          setResponse(null)
          setError(true)
        }
      }
    )
    return () => {
      active = false
    }
  }, [profileId, agent, hostId, sessionId, workspaceId, scopeKey, consents, revision])

  async function decide(allowed: boolean): Promise<void> {
    const api = window.api.pegolotti?.aiSharing
    const destinationKey = status?.destinationKey
    if (!api || !profileId || !agent || !destinationKey || !current() || saving) {
      return
    }
    setSaving(true)
    setError(false)
    await finishPegolottiAction(
      async () => {
        try {
          const result = await api.set({
            profileId,
            agent,
            hostId,
            sessionId,
            workspaceId,
            destinationKey,
            allowed
          })
          if (current()) {
            setResponse({ key: scopeKey, status: result })
            setExpanded(false)
          }
        } catch {
          if (current()) {
            setError(true)
          }
        }
      },
      () => {
        if (current()) {
          setSaving(false)
        }
      }
    )
  }

  const allowed = status?.allowed === true
  const details = expanded && !allowed
  if (!agent) {
    return null
  }
  return (
    <SecuritySurface>
      <section
        aria-label={t('pegolotti.aiConsent.title', 'Sharing with an AI provider')}
        className="space-y-2 border-b border-border bg-card px-4 py-3 text-sm text-card-foreground"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium">
            {allowed
              ? t('pegolotti.aiConsent.allowed', 'AI sharing enabled for this provider')
              : t('pegolotti.aiConsent.blocked', 'AI sharing is disabled')}
          </p>
          {showReport && <PegolottiAiReport />}
          {allowed ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={saving}
              onClick={() => void decide(false)}
            >
              {t('pegolotti.aiConsent.revoke', 'Revoke permission')}
            </Button>
          ) : !expanded ? (
            <Button type="button" size="sm" variant="outline" onClick={() => setExpanded(true)}>
              {t('pegolotti.aiConsent.review', 'Review permission')}
            </Button>
          ) : null}
        </div>
        {status?.providerName && (
          <p>
            {status.providerName}
            {status.endpoint ? ` · ${status.endpoint}` : ''}
          </p>
        )}
        {details && (
          <>
            <p>
              {t(
                'pegolotti.aiConsent.disclosure',
                'Your messages, instructions, attachments and relevant results from authorized tools may be sent to the provider shown above to generate responses. This can include invoice details, supplier information and files you allow the assistant to access.'
              )}
            </p>
            <p>
              {t(
                'pegolotti.aiConsent.scope',
                'Permission applies to this provider in this profile, including assistant tasks and automations you activate. You can revoke it here. Revocation stops further requests; it does not erase information already received by the provider, whose retention and account terms apply.'
              )}
            </p>
            {!status?.canAuthorize && (
              <p role="status">
                {status?.reason === 'remote-host'
                  ? t(
                      'pegolotti.aiConsent.remote',
                      'Review the provider and permission on the host running this assistant. This desktop cannot verify that destination.'
                    )
                  : t(
                      'pegolotti.aiConsent.unresolved',
                      'The assistant’s destination has not been identified. Sending stays blocked until its provider configuration can be verified.'
                    )}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {agent === 'codex' && hostId === LOCAL_EXECUTION_HOST_ID && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (current()) {
                      useAppStore.getState().openSettingsTarget({
                        pane: 'accounts',
                        repoId: null,
                        sectionId: 'accounts-codex'
                      })
                      requestPegolottiNavigation({ destination: 'settings' })
                    }
                  }}
                >
                  {t('pegolotti.aiConsent.account', 'Configure the Codex account')}
                </Button>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => setRevision((value) => value + 1)}
              >
                {t('pegolotti.aiConsent.refresh', 'Check provider again')}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={saving || !status?.canAuthorize || !status.destinationKey}
                onClick={() => void decide(true)}
              >
                {t('pegolotti.aiConsent.allow', 'Allow sharing with this provider')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={() => setExpanded(false)}
              >
                {t('pegolotti.aiConsent.decline', 'Keep disabled')}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="link"
                onClick={(event) => openAppHttpLink(PRIVACY_URL, { event })}
              >
                {t('pegolotti.aiConsent.privacy', 'Privacy policy')}
              </Button>
            </div>
          </>
        )}
        {error && (
          <p role="alert">
            {t(
              'pegolotti.aiConsent.failed',
              'Permission could not be verified or saved. Sending remains subject to the last saved decision. Try again.'
            )}
          </p>
        )}
      </section>
    </SecuritySurface>
  )
}
