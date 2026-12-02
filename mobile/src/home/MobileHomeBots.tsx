import { memo } from 'react'
import { View } from 'react-native'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useMobileColorScheme } from '../theme/use-mobile-color-scheme'
import type { HomeBotRow } from './bots/home-bot-rows'
import { MobileHomeBotRows } from './bots/MobileHomeBotRow'
import { homeListStyles } from './home-list-styles'
import { MobileHomeSectionHeading } from './MobileHomeSectionHeading'

// As many as Active shows; the Bots tab has the rest.
const BOT_ROWS_SHOWN = 3

function isPegolottiAssistant(row: HomeBotRow): boolean {
  return row.kind === 'bot' && row.bot.pegolottiManagedRole === 'main-assistant'
}

/** Keep each restaurant's assistant within reach of the same native bot list. */
export const MobileHomeBots = memo(function MobileHomeBots(props: {
  rows: readonly HomeBotRow[]
  onOpen: (row: HomeBotRow) => void
  onSeeAll: () => void
}) {
  const t = useMobileTranslation()
  useMobileColorScheme()
  if (props.rows.length === 0) {
    return null
  }
  const previewRows = [...props.rows]
    .sort((a, b) => Number(isPegolottiAssistant(b)) - Number(isPegolottiAssistant(a)))
    .slice(0, BOT_ROWS_SHOWN)
  const more = props.rows.length > BOT_ROWS_SHOWN
  return (
    <>
      <MobileHomeSectionHeading
        title={t('bots.section.title', 'Bots')}
        count={props.rows.length}
        aside={more ? t('home.bots.seeAll', 'See all bots') : undefined}
        onAsidePress={more ? props.onSeeAll : undefined}
        first
      />
      <View style={homeListStyles.group}>
        <MobileHomeBotRows rows={previewRows} grouped onOpen={props.onOpen} />
      </View>
    </>
  )
})
