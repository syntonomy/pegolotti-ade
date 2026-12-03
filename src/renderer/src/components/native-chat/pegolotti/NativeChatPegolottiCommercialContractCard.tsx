import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useState } from 'react'
import { FileUp } from 'lucide-react'
import type { PegolottiCommercialConditionsApi } from '../../../../../preload/api/pegolotti-commercial-conditions-api'
import type { PegolottiCommercialContractImportCard } from '../../../../../shared/pegolotti-declared-commercial-conditions'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { useTranslate } from '@/i18n/use-translate'

const importFailure = {
  'password-required': 'Le PDF est protégé par un mot de passe.',
  'text-missing': 'Ce contrat ne contient pas de texte lisible.',
  'too-large': 'Le contrat est trop volumineux.',
  unreadable: 'Le fichier n’a pas pu être lu.'
}

export function NativeChatPegolottiCommercialContractCard({
  result,
  importContract
}: {
  result: PegolottiCommercialContractImportCard
  importContract: NonNullable<PegolottiCommercialConditionsApi['importDeclaredCommercialContract']>
}): React.JSX.Element | null {
  const t = useTranslate()
  const { profileId, supplierId, expectedRevision, supplierName } = result
  const isCurrentProfile = (state: ReturnType<typeof useAppStore.getState>) =>
    state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  const current = useAppStore(isCurrentProfile)
  const mounted = useMountedRef()
  const owner = useNativeChatVisualOwner()
  const [pending, setPending] = useState(false)
  const [imported, setImported] = useState(false)
  const [notice, setNotice] = useState<string>()
  if (!current || owner?.target.kind !== 'local') {
    return null
  }

  async function choose(): Promise<void> {
    const active = () => mounted.current && isCurrentProfile(useAppStore.getState())
    if (!active()) {
      return
    }
    setPending(true)
    setNotice(undefined)
    return await finishPegolottiAction(
      async () => {
        try {
          const outcome = await importContract({ profileId, supplierId, expectedRevision })
          if (!active() || outcome.status === 'cancelled') {
            return
          }
          if (outcome.status === 'imported') {
            setImported(true)
          } else {
            setNotice(importFailure[outcome.status])
          }
        } catch {
          if (active()) {
            setNotice('L’import est indisponible. Demande à l’agent de relire les conditions.')
          }
        }
      },
      () => {
        if (mounted.current) {
          setPending(false)
        }
      }
    )
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardContent className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <p className="text-sm font-medium">
          {t('pegolotti.assistants.895f6021c8ba', 'Agreement for')} {supplierName}
        </p>
        {imported ? (
          <p role="status" className="text-sm">
            {t('pegolotti.assistants.a771046e4848', 'Agreement imported as a draft.')}
          </p>
        ) : (
          <Button size="xs" variant="outline" disabled={pending} onClick={() => void choose()}>
            <FileUp aria-hidden="true" />{' '}
            {pending
              ? t('pegolotti.assistants.6cd5459e2358', 'Reading…')
              : t('pegolotti.assistants.0fc63c085240', 'Choose agreement')}
          </Button>
        )}
        {notice && (
          <p role="alert" className="w-full text-sm text-destructive">
            {notice}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
