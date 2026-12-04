import { expect, it } from 'vitest'
import { ORCHESTRATION_SEND_METHODS } from '../messaging/send-methods'
import { guardOrchestrationWorkerDoneMutation } from './orchestration-method-access'

it('refuses to approve a replacement handler carrying another handler’s access declaration', () => {
  const [send] = ORCHESTRATION_SEND_METHODS
  const forged = { ...send!, handler: async () => undefined }

  expect(() => guardOrchestrationWorkerDoneMutation(forged, () => {})).toThrow(Error)
})
