import path from 'node:path'
import { readFileSync } from 'node:fs'

import { config } from '#/config/config.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { hasRequiredRole } from '#/server/common/helpers/auth/user-session.js'
import { RECORD_PATH } from '#/server/common/helpers/legacy-application.js'
import { WORK_ITEMS_PATH } from '#/server/common/helpers/case-management.js'

const PAYMENTS_TYPE = 'payments'

const logger = createLogger()
const assetPath = config.get('assetPath')
const manifestPath = path.join(
  config.get('root'),
  '.public/.vite/manifest.json'
)

const googleTagManagerKey = config.get('googleAnalytics.googleTagManagerKey')
if (!googleTagManagerKey && config.get('isProduction')) {
  logger.warn('Analytics googleTagManagerKey not set')
}

let viteManifest

export function context(request) {
  if (config.get('isProduction') && !viteManifest) {
    try {
      viteManifest = JSON.parse(readFileSync(manifestPath, 'utf-8'))
    } catch (error) {
      logger.error(`Vite ${path.basename(manifestPath)} not found`)
    }
  }

  return {
    assetPath: `${assetPath}/assets`,
    serviceName: config.get('serviceName'),
    serviceUrl: '/',
    cookieName: config.get('cookieConsent.name'),
    googleTagManagerKey,
    breadcrumbs: [],
    // Only what the header shows: never tokens.
    user: request?.auth?.credentials?.user && {
      name: request.auth.credentials.user.name,
      email: request.auth.credentials.user.email
    },
    // Only for someone who can use the pages it links to.
    navigation: hasRequiredRole(request?.auth?.credentials?.user)
      ? [
          {
            href: '/search',
            text: 'Operator journey',
            current:
              (request.path === '/search' &&
                request.query?.type !== PAYMENTS_TYPE) ||
              request.path.startsWith(`${RECORD_PATH}/`)
          },
          // RA-834 spike: the payments search, a record type of /search.
          {
            href: `/search?type=${PAYMENTS_TYPE}`,
            text: 'Payments',
            current:
              request.path === '/search' &&
              request.query?.type === PAYMENTS_TYPE
          },
          {
            href: WORK_ITEMS_PATH,
            text: 'Case management',
            current: request.path === WORK_ITEMS_PATH
          }
        ]
      : [],
    getAssetPath(asset) {
      if (!config.get('isProduction')) {
        return `${assetPath}/${asset}`
      }

      const viteAssetPath = viteManifest?.[asset]?.file
      return `${assetPath}/${viteAssetPath ?? asset}`
    }
  }
}
