import { useEffect, useState } from 'react'
import type { PegolottiConnectorId } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'

type Api = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'connectorLifecycle' | 'requestConnector' | 'inspectConnectorCandidate'
>

/** Asks the Connector Agent for a new version that replaces the active one once verified. */
export function PegolottiConnectorNextVersion({
  api,
  name,
  profileId,
  supplierId,
  currentProfile
}: {
  api: Api
  name: string
  profileId: string
  supplierId: PegolottiConnectorId
  currentProfile: () => boolean
}) {
  const t = useTranslate()
  const [origin, setOrigin] = useState<{ key: string; value: string | null }>()
  const key = `${profileId}:${supplierId}`

  useEffect(() => {
    let current = true
    void Promise.resolve(api.connectorLifecycle?.({ profileId, supplierId }))
      .catch(() => null)
      .then((lifecycle) => {
        if (current) {
          setOrigin({
            key: `${profileId}:${supplierId}`,
            value: lifecycle?.status === 'active' ? (lifecycle.origin ?? null) : null
          })
        }
      })
    return () => {
      current = false
    }
  }, [api, profileId, supplierId])

  const portal = origin?.key === key ? origin.value : null
  if (!portal) {
    return null
  }
  return (
    <PegolottiConnectorRequest
      key={key}
      triggerLabel={t('pegolotti.connectors.nextVersion', 'Prepare a new version')}
      request={async (input) => {
        const latest = currentProfile()
          ? await api.connectorLifecycle?.({ profileId, supplierId })
          : null
        if (
          !currentProfile() ||
          latest?.status !== 'active' ||
          latest.origin !== portal ||
          URL.parse(input.portal)?.origin !== portal
        ) {
          throw new Error('L’état du connecteur a changé.')
        }
        return api.requestConnector({ ...input, nextVersion: true })
      }}
      inspect={api.inspectConnectorCandidate}
      prefill={{ name, portal }}
    />
  )
}
