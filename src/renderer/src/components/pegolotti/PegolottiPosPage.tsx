import { Receipt } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { PegolottiPosSandboxApi } from '../../../../shared/pegolotti-pos-sandbox'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiPosSandbox } from './PegolottiPosSandbox'
import { PegolottiPosSandboxReport } from './PegolottiPosSandboxReport'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiPosPage({
  api,
  profileId
}: {
  api: PegolottiPosSandboxApi
  profileId: string
}) {
  const t = useTranslate()
  return (
    <PegolottiPage aria-label={t('pegolotti.desktop.3da1bf25fe14', 'Sandbox checkout')}>
      <PegolottiPageHeader
        title={t('pegolotti.desktop.3da1bf25fe14', 'Sandbox checkout')}
        icon={Receipt}
      >
        <Badge variant="outline">{t('pegolotti.desktop.cff789341dfa', 'Local simulation')}</Badge>
      </PegolottiPageHeader>
      <PegolottiPageContent>
        <Tabs defaultValue="simulation" className="space-y-3">
          <TabsList aria-label={t('pegolotti.desktop.3da1bf25fe14', 'Sandbox checkout')}>
            <TabsTrigger value="simulation">
              {t('pegolotti.desktop.e6527a13d109', 'Simulation')}
            </TabsTrigger>
            <TabsTrigger value="report">
              {t('pegolotti.desktop.2844dd9006ac', 'Reports')}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="simulation">
            <PegolottiPosSandbox api={api} profileId={profileId} />
          </TabsContent>
          <TabsContent value="report">
            <PegolottiPosSandboxReport api={api} profileId={profileId} />
          </TabsContent>
        </Tabs>
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
