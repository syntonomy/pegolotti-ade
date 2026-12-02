import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { usePegolottiCommercialAccess } from '@/app-shell/use-pegolotti-commercial-modules'
import { Button } from '@/components/ui/button'
import type {
  PegolottiBasketResult,
  PegolottiBasketStockTarget
} from '../../../../shared/pegolotti-basket'

const stockUnits = { m3: 'm³', pallet: 'palette(s)', kg: 'kg' }

export function PegolottiBasketStockLinks({
  profileId,
  uses,
  targets,
  onOpened
}: {
  profileId?: string
  uses?: Extract<PegolottiBasketResult, { suppliers: unknown }>['stockUses']
  targets?: readonly PegolottiBasketStockTarget[]
  onOpened?: () => void
}) {
  const { stocks } = usePegolottiCommercialAccess(
    Boolean(profileId && (uses?.length || targets?.length))
  )
  function link(target: PegolottiBasketStockTarget) {
    if (!profileId || !stocks) {
      return null
    }
    const label = target.kind === 'zone' ? 'Voir la capacité' : 'Voir l’encombrement'
    return (
      <Button
        type="button"
        variant="outline"
        size="xs"
        aria-label={`${label} · ${target.name}`}
        onClick={() => {
          if (requestPegolottiNavigation({ destination: 'stocks', focus: { profileId, target } })) {
            onOpened?.()
          }
        }}
      >
        {label} <ArrowRight aria-hidden="true" />
      </Button>
    )
  }

  return (
    <>
      {uses && uses.length > 0 && (
        <section className="space-y-1">
          <h3 className="font-medium">Capacité utilisée</h3>
          <ul className="space-y-1">
            {uses.map(({ zone, zoneId, quantity, unit }) => (
              <li key={zoneId ?? `${zone}:${unit}`} className="flex flex-wrap items-center gap-2">
                {zone} · {quantity.toLocaleString('fr-FR')} {stockUnits[unit]}
                {zoneId && link({ kind: 'zone', zoneId, name: zone })}
              </li>
            ))}
          </ul>
        </section>
      )}
      {profileId && stocks && targets && targets.length > 0 && (
        <details className="space-y-1">
          <summary className="cursor-pointer font-medium">
            {uses?.length ? 'Encombrement des colis' : 'Stocks à vérifier'}
          </summary>
          <ul className="space-y-1">
            {targets.map((target) => (
              <li key={JSON.stringify(target)} className="flex flex-wrap items-center gap-2">
                {target.name} {link(target)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </>
  )
}
