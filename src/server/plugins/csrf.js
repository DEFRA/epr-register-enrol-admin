// CSRF protection using @hapi/crumb.
//
// Crumb generates a unique token per request and validates it on POST
// submissions. This prevents cross-site request forgery attacks where
// a malicious site could trick a user's browser into submitting a form.
//
// HOW IT WORKS:
// 1. Crumb sets an httpOnly cookie containing the CSRF token
// 2. The token is made available in templates as {{ crumb }}
// 3. Forms include it as a hidden input: <input name="crumb" value="{{ crumb }}">
// 4. On POST, Crumb checks the submitted token matches the cookie
// 5. If they don't match, the request is rejected with 403 Forbidden

import Crumb from '@hapi/crumb'
import { config } from '#/config/config.js'

// The cookies page lists it by this name.
export const csrfCookieName = 'crumb'

export const csrf = {
  plugin: Crumb,
  options: {
    key: csrfCookieName,
    cookieOptions: {
      // Only set Secure flag in production (HTTPS).
      // In development (HTTP), Secure cookies won't be sent.
      isSecure: config.get('isProduction')
    }
  }
}
