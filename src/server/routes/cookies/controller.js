import { config } from '#/config/config.js'
import { csrfCookieName } from '#/server/plugins/csrf.js'
import { publicRoute } from '#/server/plugins/auth.js'

const ONE_HOUR_MS = 3_600_000

export const cookiePolicyController = {
  method: 'GET',
  path: '/cookies',
  options: {
    auth: publicRoute
  },
  handler: function (_request, h) {
    return h.view('cookies/policy', {
      pageTitle: 'Cookies',
      sessionCookie: {
        name: config.get('session.cache.name'),
        hours: config.get('session.cookie.ttl') / ONE_HOUR_MS
      },
      csrfCookieName
    })
  }
}

export const cookies = {
  plugin: {
    name: 'cookies',
    register(server) {
      server.route(cookiePolicyController)
    }
  }
}
