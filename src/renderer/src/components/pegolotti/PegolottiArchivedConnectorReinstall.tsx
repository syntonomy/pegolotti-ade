import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import type { PegolottiConnectorLifecycle as Lifecycle } from '../../../../shared/pegolotti-connector-lifecycle'
import type { PegolottiConnectorLifecycleChatCard } from '../../../../shared/pegolotti-connector-lifecycle-chat'
import { useTranslate } from '@/i18n/use-translate'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'
import { matchesConnectorLifecycle } from './pegolotti-connector-lifecycle-match'

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'connectorLifecycle' | 'requestConnector' | 'inspectConnectorCandidate'
>

export function PegolottiArchivedConnectorReinstall({
  api,
  name,
  profileId,
  supplierId,
  lifecycle,
  proposal,
  currentProfile
}: {
  api: Api
  name: string
  profileId: string | null
  supplierId: PegolottiLiveSupplierId | null
  lifecycle: Lifecycle | null | undefined
  proposal?: PegolottiConnectorLifecycleChatCard
  currentProfile: () => boolean
}) {
  const t = useTranslate()
  if (proposal && lifecycle === null) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t(
          'pegolotti.connectors.f92b8cde5f85',
          'The connector status changed. Request a new confirmation.'
        )}
      </p>
    )
  }
  if (lifecycle?.status !== 'archived' || !profileId || !supplierId) {
    return null
  }
  return (
    <PegolottiConnectorRequest
      request={async (input) => {
        if (!currentProfile()) {
          throw new Error('Le profil actif a changé.')
        }
        if (proposal) {
          const latest = await api.connectorLifecycle?.({ profileId, supplierId })
          if (
            !currentProfile() ||
            !latest ||
            !matchesConnectorLifecycle(latest, proposal.expected) ||
            input.name !== name ||
            input.portal !== lifecycle.origin
          ) {
            throw new Error('L’état du connecteur a changé.')
          }
        }
        return api.requestConnector(input)
      }}
      inspect={api.inspectConnectorCandidate}
      prefill={{ name, portal: lifecycle.origin }}
    />
  )
}
