import * as z from 'zod'

export const pegolottiConnectorIdentity = {
  name: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[\p{L}\p{N}][\p{L}\p{N}\p{M} &.'\u2019()-]*$/u),
  origin: z
    .url()
    .max(240)
    .refine((value) => {
      const url = URL.parse(value)
      return (
        url !== null &&
        value === url.origin &&
        url.protocol === 'https:' &&
        !url.port &&
        /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(url.hostname) &&
        !/\.(?:local|localhost|internal|test|example|invalid)$/.test(url.hostname)
      )
    })
}
