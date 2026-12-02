import { Card } from '@/components/ui/card'
import type { PegolottiMaintenanceMetrics as Metrics } from '../../../../shared/pegolotti-logs'

function formatDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000)
  const seconds = Math.floor(milliseconds / 1000) % 60
  return minutes ? `${minutes} min ${seconds} s` : `${seconds} s`
}

export function PegolottiMaintenanceMetrics({ metrics }: { metrics?: Metrics }) {
  return (
    <Card className="gap-3 p-4">
      <h2 className="font-semibold">Suivi de la maintenance</h2>
      {metrics ? (
        <>
          <dl className="grid gap-3 @md/pego:grid-cols-2 @xl/pego:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">Délai médian de diagnostic</dt>
              <dd className="font-medium tabular-nums">
                {metrics.diagnostics?.medianMs == null
                  ? 'Indisponible'
                  : formatDuration(metrics.diagnostics.medianMs)}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Candidats validés</dt>
              <dd className="font-medium tabular-nums">{metrics.verifiedCandidates}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Reprises de mission réussies</dt>
              <dd className="font-medium tabular-nums">
                {metrics.diagnostics?.retries ?? 'Indisponible'}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Redémarrages après mise à jour</dt>
              <dd className="font-medium tabular-nums">{metrics.installed}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">Retours arrière réussis</dt>
              <dd className="font-medium tabular-nums">{metrics.restored}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                Incidents réapparus après mise à jour
              </dt>
              <dd className="font-medium tabular-nums">
                {metrics.reappearances.trackedInstalls > 0
                  ? metrics.reappearances.count
                  : 'Non mesurable'}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">
            {metrics.incidentCount} incidents dans le journal filtré.
            {metrics.diagnostics &&
              ` Durée attestée pour ${metrics.diagnostics.timed} sur ${metrics.diagnostics.completed} diagnostics aboutis de l’Agent Développeur.`}{' '}
            Réapparitions vérifiables pour {metrics.reappearances.trackedInstalls} sur{' '}
            {metrics.installed} mises à jour.
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Indicateurs indisponibles.</p>
      )}
    </Card>
  )
}
