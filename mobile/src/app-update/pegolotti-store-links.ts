import Constants from 'expo-constants'
import * as z from 'zod'

const PegolottiStoreLinksSchema = z
  .object({
    ios: z.string().optional().catch(undefined),
    android: z.string().optional().catch(undefined),
    desktop: z.string().optional().catch(undefined)
  })
  .catch({})
const configured = PegolottiStoreLinksSchema.parse(Constants.expoConfig?.extra?.pegolottiStoreLinks)

function httpsLink(value: string | undefined, host?: string): string | null {
  if (!value) {
    return null
  }
  try {
    const url = new URL(value)
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      (!host || url.hostname === host)
      ? url.href
      : null
  } catch {
    return null
  }
}

export const pegolottiStoreLinks = {
  ios: httpsLink(configured.ios, 'apps.apple.com'),
  android:
    httpsLink(configured.android, 'play.google.com') ??
    'https://play.google.com/store/apps/details?id=com.pegolotti.ade.mobile',
  desktop: httpsLink(configured.desktop)
}
