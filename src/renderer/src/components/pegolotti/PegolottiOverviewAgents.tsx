import { useEffect, useState } from 'react'
import { Card } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { Switch } from '@/components/ui/switch'
import { useTranslate } from '@/i18n/use-translate'
import {
  PEGOLOTTI_AUTO_WORK_AGENTS,
  type PegolottiAgentAutoWork,
  type PegolottiAutoWorkAgent
} from '../../../../shared/pegolotti-agent-auto-work'

type Loaded = { profileId: string; settings: PegolottiAgentAutoWork }

/** One "Automatic work" switch per agent Pegolotti starts on its own from supplier events. */
export function PegolottiOverviewAgents({
  profileId
}: {
  profileId: string | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const api = window.api.pegolotti
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [saving, setSaving] = useState<PegolottiAutoWorkAgent | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!profileId || !api) {
      return
    }
    let cancelled = false
    void api
      .agentAutoWork()
      .then((settings) => {
        if (!cancelled) {
          setLoaded({ profileId, settings })
          setFailed(false)
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFailed(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [api, profileId])

  if (!profileId || !api) {
    return null
  }
  const settings = loaded?.profileId === profileId ? loaded.settings : null
  const copy: Record<PegolottiAutoWorkAgent, { name: string; description: string }> = {
    conditions: {
      name: t('pegolotti.overview.autoWork.conditions', 'Conditions Agent'),
      description: t(
        'pegolotti.overview.autoWork.conditionsDescription',
        'Compares your declared conditions when an import changes a minimum, an order step or delivery fees.'
      )
    },
    purchasing: {
      name: t('pegolotti.overview.autoWork.purchasing', 'Purchasing Agent'),
      description: t(
        'pegolotti.overview.autoWork.purchasingDescription',
        'Checks your order preparation when the price of a product you buy changes.'
      )
    },
    suppliers: {
      name: t('pegolotti.overview.autoWork.suppliers', 'Suppliers Agent'),
      description: t(
        'pegolotti.overview.autoWork.suppliersDescription',
        'Restarts a catalogue older than 48 hours and, at most once a week, looks for missing delivery terms.'
      )
    },
    products: {
      name: t('pegolotti.overview.autoWork.products', 'Products Agent'),
      description: t(
        'pegolotti.overview.autoWork.productsDescription',
        'Reviews each store article, including those created from your purchases.'
      )
    }
  }

  function change(agent: PegolottiAutoWorkAgent, enabled: boolean): void {
    if (!profileId || !api) {
      return
    }
    setSaving(agent)
    setFailed(false)
    void api
      .setAgentAutoWork({ profileId, agent, enabled })
      .then((next) => setLoaded({ profileId, settings: next }))
      .catch(() => setFailed(true))
      .then(() => setSaving(null))
  }

  return (
    <div className="flex flex-col gap-2">
      <Card className="gap-0 py-0">
        <ul className="divide-y divide-border">
          {PEGOLOTTI_AUTO_WORK_AGENTS.map((agent) => {
            const id = `pegolotti-auto-work-${agent}`
            return (
              <li key={agent} className="flex items-center gap-3 px-4 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm">{copy[agent].name}</p>
                  <p id={`${id}-description`} className="text-xs text-muted-foreground">
                    {copy[agent].description}
                  </p>
                </div>
                <Label htmlFor={id} variant="settings">
                  {t('pegolotti.overview.autoWork.toggle', 'Automatic work')}
                </Label>
                {settings ? (
                  <Switch
                    id={id}
                    aria-describedby={`${id}-description`}
                    checked={settings[agent]}
                    disabled={saving !== null}
                    pending={saving === agent ? 'saving' : undefined}
                    onCheckedChange={(enabled) => change(agent, enabled)}
                  />
                ) : (
                  <LoadingSpinner />
                )}
              </li>
            )
          })}
        </ul>
      </Card>
      <p className="text-xs text-muted-foreground">
        {t(
          'pegolotti.overview.autoWork.limits',
          'At most one request per agent, supplier and day. Nothing starts while the AI usage limit is reached.'
        )}
      </p>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {t(
            'pegolotti.overview.autoWork.failed',
            'Automatic work settings could not be read or saved. Try again.'
          )}
        </p>
      )}
    </div>
  )
}
