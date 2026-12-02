import { Receipt } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { PegolottiPosSandboxApi } from '../../../../shared/pegolotti-pos-sandbox'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiPosSandbox } from './PegolottiPosSandbox'
import { PegolottiPosSandboxReport } from './PegolottiPosSandboxReport'

export function PegolottiPosPage({
  api,
  profileId
}: {
  api: PegolottiPosSandboxApi
  profileId: string
}) {
  return (
    <PegolottiPage aria-label="Caisse sandbox">
      <PegolottiPageHeader title="Caisse sandbox" icon={Receipt}>
        <Badge variant="outline">Simulation locale</Badge>
      </PegolottiPageHeader>
      <PegolottiPageContent>
        <Tabs defaultValue="simulation" className="space-y-3">
          <TabsList aria-label="Caisse sandbox">
            <TabsTrigger value="simulation">Simulation</TabsTrigger>
            <TabsTrigger value="report">Rapports</TabsTrigger>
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
