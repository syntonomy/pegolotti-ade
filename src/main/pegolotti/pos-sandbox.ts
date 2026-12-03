import {
  posSandboxCommandRequest,
  type PegolottiPosSandboxCommandRequest,
  type PegolottiPosSandboxSnapshot
} from '../../shared/pegolotti-pos-sandbox'
import {
  posSandboxCsvRequest,
  posSandboxReportRequest,
  type PegolottiPosSandboxCsv,
  type PegolottiPosSandboxReport
} from '../../shared/pegolotti-pos-sandbox-report'
import { projectPosSandboxCsv, projectPosSandboxReport } from './pos-sandbox-report'
import type { PosSandboxScope } from './pos-sandbox-store'
import { openPosSandboxExecutor } from './database-worker/pos-sandbox-client'
import { readPosSandboxSnapshot } from './pos-sandbox-snapshot'

function money(cents: number, taxBasis: 'TTC' | null = null) {
  return { amount: { numerator: String(cents), denominator: '100' }, currency: 'EUR', taxBasis }
}

function executeCommand(
  execute: ReturnType<typeof openPosSandboxExecutor>,
  { revision, commandId, command }: PegolottiPosSandboxCommandRequest
): Promise<unknown> {
  const request = { revision, commandId }
  switch (command.kind) {
    case 'create-ticket':
      return execute('pos_import', {
        ...request,
        payload: {
          version: 1,
          environment: 'sandbox',
          id: commandId,
          tickets: [
            {
              externalId: commandId,
              number: `SIM-${commandId}`,
              date: command.date,
              channel: command.channel,
              service: command.service,
              payments: [],
              lines: command.lines.map((line, index) => ({
                externalArticle: `sandbox:${commandId}:${index}`,
                name: line.name,
                quantity: line.quantity,
                unit: money(line.unitTtcCents, 'TTC'),
                rate: line.taxRateBps
              }))
            }
          ]
        }
      })
    case 'pay':
      return execute('pos_pay', {
        ...request,
        payload: {
          ticket: command.ticketId,
          method: command.method,
          amount: money(command.amountCents),
          tip: money(command.tipCents ?? 0)
        }
      })
    case 'void':
      return execute('pos_void', {
        ...request,
        payload: { ticket: command.ticketId, reason: command.reason }
      })
    case 'refund':
      return execute('pos_refund', {
        ...request,
        payload: {
          ticket: command.ticketId,
          reason: command.reason,
          lines: command.lines.map(({ lineId, quantity }) => ({ line: lineId, quantity }))
        }
      })
    case 'move-cash':
      return execute('pos_cash', {
        ...request,
        payload: {
          session: command.sessionId,
          amount: money(command.amountCents),
          reason: command.reason
        }
      })
    case 'close':
      return execute('pos_close', {
        ...request,
        payload: {
          session: command.sessionId,
          counted: money(command.countedCents),
          reason: command.reason
        }
      })
  }
}

export function openPegolottiPosSandbox(scope: PosSandboxScope) {
  const execute = openPosSandboxExecutor(scope)
  function assertProfile(profileId: string): void {
    if (profileId !== scope.profileId) {
      throw new Error('Le profil Pegolotti a changé.')
    }
  }
  return {
    read: async (): Promise<PegolottiPosSandboxSnapshot> =>
      readPosSandboxSnapshot(await execute('get_pos', {})),
    report: async (input: unknown): Promise<PegolottiPosSandboxReport> => {
      const { profileId, filters } = posSandboxReportRequest.parse(input)
      assertProfile(profileId)
      return projectPosSandboxReport(await execute('report', filters), filters)
    },
    exportCsv: async (input: unknown): Promise<PegolottiPosSandboxCsv> => {
      const { profileId, filters, expectedRevision } = posSandboxCsvRequest.parse(input)
      assertProfile(profileId)
      return projectPosSandboxCsv(await execute('export_csv', filters), expectedRevision)
    },
    apply: async (input: unknown): Promise<PegolottiPosSandboxSnapshot> => {
      const request = posSandboxCommandRequest.parse(input)
      assertProfile(request.profileId)
      return readPosSandboxSnapshot(await executeCommand(execute, request))
    }
  }
}
