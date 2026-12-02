import { Suspense, useEffect, useState } from 'react'
import { Activity } from 'lucide-react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { useHasBotItemOpenRequest } from '@/components/bots/items/bot-item-open'
import type { BotRef } from '@/lib/bot-hosts'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'

const BotActivityPanel = lazy(() => import('../bots/BotActivityPanel'))

export function PegolottiAssistantActivity({ bot }: { bot: BotRef }): React.JSX.Element {
  const pending = useHasBotItemOpenRequest(bot)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (pending) {
      setOpen(true)
    }
  }, [pending])

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button type="button" variant="outline" aria-label="Activité">
          <Activity aria-hidden="true" />
          <span className="@max-md/pego:hidden">Activité</span>
        </Button>
      </SheetTrigger>
      <SheetContent side="right" aria-describedby={undefined}>
        <SheetHeader className="border-b border-border px-4 py-4 pr-12">
          <SheetTitle>Activité</SheetTitle>
        </SheetHeader>
        <Suspense fallback={null}>
          <BotActivityPanel guided />
        </Suspense>
      </SheetContent>
    </Sheet>
  )
}
