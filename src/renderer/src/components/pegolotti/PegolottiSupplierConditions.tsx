import { useAppStore } from '@/store'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { PegolottiDeclaredSupplierConditions } from './PegolottiDeclaredSupplierConditions'

export function PegolottiSupplierConditions({
  supplierId,
  onOpenChat
}: {
  supplierId: PegolottiLiveSupplierId
  onOpenChat?: () => void
}): React.JSX.Element {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const api = window.api?.pegolotti
  return (
    <section aria-label="Conditions d’achat" className="space-y-3 text-sm">
      <h3 className="font-semibold">Conditions d’achat</h3>
      {profileId && api && onOpenChat ? (
        <PegolottiDeclaredSupplierConditions
          key={`${profileId}:${supplierId}`}
          api={api}
          profileId={profileId}
          supplierId={supplierId}
          onOpenChat={onOpenChat}
        />
      ) : (
        <p role="status" className="text-muted-foreground">
          Les conditions de ce fournisseur sont momentanément indisponibles.
        </p>
      )}
    </section>
  )
}
