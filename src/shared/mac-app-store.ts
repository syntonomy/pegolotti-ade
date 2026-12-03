import { distributionChannel } from './distribution/distribution-policy'

export const isMacAppStoreBuild = distributionChannel === 'mac-app-store'
