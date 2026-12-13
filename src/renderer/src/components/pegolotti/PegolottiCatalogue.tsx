import { type Api, type CatalogueFocus, CatalogueForSupplier } from './PegolottiSupplierCatalogue'

import { PackageOpen } from 'lucide-react'
import { useState } from 'react'

import { useAppStore } from '@/store'

import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'

import type { PegolottiCatalogueView } from './PegolottiCatalogueToolbar'

import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { usePegolottiSupplierDirectoryState } from './use-pegolotti-supplier-directory'

import { useTranslate } from '@/i18n/use-translate'

export function PegolottiCatalogue({
  api,
  initialSupplier,
  initialFocus,
  onOpenChat
}: {
  api: Api
  initialSupplier?: PegolottiLiveSupplierId
  initialFocus?: CatalogueFocus
  onOpenChat?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const [preferredSupplier, chooseSupplier] = useState(initialSupplier)
  const activeProfileId = useAppStore((state) => state.activeOrcaProfileId)
  const { suppliers, status, activationPending } = usePegolottiSupplierDirectoryState(api)
  const [view, setView] = useState<PegolottiCatalogueView>('list')
  const [focus, setFocus] = useState(initialFocus)
  const preferred = preferredSupplier && suppliers.find(({ id }) => id === preferredSupplier)
  const supplier = (preferred || suppliers[0])?.id
  if (!supplier || (!preferred && preferredSupplier && focus)) {
    return (
      <PegolottiPage>
        <PegolottiPageHeader
          title={t('pegolotti.catalogue.40f7f9873b47', 'Catalogue')}
          icon={PackageOpen}
        />
        <PegolottiPageContent>
          <p role="status" className="text-sm text-muted-foreground">
            {status === 'loading'
              ? t('pegolotti.catalogue.47833ac7e168', 'Loading suppliers…')
              : status === 'failed'
                ? t('pegolotti.catalogue.390c45a149d3', 'Could not load suppliers.')
                : activationPending
                  ? t('pegolotti.suppliers.f47983e39304', 'Checking')
                  : preferredSupplier && focus
                    ? t(
                        'pegolotti.catalogue.cfa48e7ebefe',
                        'This supplier is unavailable in this profile.'
                      )
                    : t(
                        'pegolotti.catalogue.79ab6cd8c1c0',
                        'Add a supplier to browse its catalogue.'
                      )}
          </p>
        </PegolottiPageContent>
      </PegolottiPage>
    )
  }
  return (
    <CatalogueForSupplier
      key={JSON.stringify([activeProfileId, supplier])}
      api={api}
      profileId={activeProfileId}
      supplier={supplier}
      suppliers={suppliers}
      focus={focus}
      chooseSupplier={(id, nextFocus) => {
        chooseSupplier(id)
        setFocus(nextFocus)
      }}
      view={view}
      onViewChange={setView}
      onOpenChat={onOpenChat}
    />
  )
}
