import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import type { PegolottiSurfaceProps } from './pegolotti-surface-props'

const PegolottiCatalogueGraph = lazy(() =>
  import('../components/pegolotti/catalogue-graph/PegolottiCatalogueGraph').then(
    ({ PegolottiCatalogueGraph }) => ({ default: PegolottiCatalogueGraph })
  )
)

export function CatalogueGraphScreen({
  api,
  activeProfileId
}: PegolottiSurfaceProps): React.JSX.Element | null {
  return activeProfileId ? (
    <PegolottiCatalogueGraph key={activeProfileId} api={api} profileId={activeProfileId} />
  ) : null
}
