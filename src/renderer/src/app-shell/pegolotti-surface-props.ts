import type { ProductPage } from './pegolotti-navigation-intent'
import type { usePegolottiNavigation } from './use-pegolotti-navigation'

export type PegolottiNavigation = ReturnType<typeof usePegolottiNavigation>

export type PegolottiSurfaceProps = {
  api: NonNullable<Window['api']['pegolotti']>
  page: ProductPage
  navigation: PegolottiNavigation
  activeProfileId: string | null
  expertMode: boolean
}
