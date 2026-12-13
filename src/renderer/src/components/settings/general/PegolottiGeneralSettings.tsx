import { PegolottiBackgroundCollection } from '@/components/pegolotti/PegolottiBackgroundCollection'
import { matchesSettingsSearch } from '../search/settings-search'
import { SettingsGroup } from '../section-layout/SettingsGroup'
import { getPegolottiBackgroundCollectionSearchEntry } from './general-search'
import { PegolottiExpertModeSetting } from './PegolottiExpertModeSetting'

function PegolottiBackgroundCollectionSetting({ query }: { query: string }) {
  const entry = getPegolottiBackgroundCollectionSearchEntry()
  if (!window.api?.pegolotti || !matchesSettingsSearch(query, entry)) {
    return null
  }
  return (
    <SettingsGroup title={entry.title}>
      <PegolottiBackgroundCollection />
    </SettingsGroup>
  )
}

export function PegolottiGeneralSettings({ query }: { query: string }): React.JSX.Element {
  return (
    <>
      <PegolottiExpertModeSetting query={query} />
      <PegolottiBackgroundCollectionSetting query={query} />
    </>
  )
}
