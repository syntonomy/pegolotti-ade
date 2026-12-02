import { useTranslate } from '@/i18n/use-translate'
import { BotSharedLinksList } from '../../bots/sharing/BotSharedLinksList'
import { SkillSharedLinksView } from '../../skills/sharing/SkillSharedLinksView'
import { useOwnedSkillShares } from '../../skills/sharing/use-owned-skill-shares'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'

/** Settings → Shared links: every link the owner published, bots beside skills. */
export function SharedLinksSettingsPane(): React.JSX.Element {
  const t = useTranslate()
  const skillShares = useOwnedSkillShares()
  const manageLegacy = useAppStore(
    (state) => state.orcaProfileAuthStatus?.cloudSharing === 'manage'
  )
  const openArtifactsPage = useAppStore((state) => state.openArtifactsPage)
  return (
    <div className="space-y-6">
      {manageLegacy ? (
        <Button variant="outline" onClick={openArtifactsPage}>
          {t('settings.sharedLinks.artifacts', 'Manage published reports')}
        </Button>
      ) : null}
      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">
          {t('settings.sharedLinks.bots', 'Bots')}
        </h3>
        <BotSharedLinksList revokeOnly={manageLegacy} />
      </section>
      <section className="space-y-2">
        <h3 className="text-xs font-medium text-muted-foreground">
          {t('settings.sharedLinks.skills', 'Skills')}
        </h3>
        <SkillSharedLinksView query="" shares={skillShares} />
      </section>
    </div>
  )
}
