// RA-857: a signed-in session ends after session.idleTimeoutMs without a
// request, and the user must then sign in again at the provider, not just
// pick up the provider's own session. The same design as
// epr-register-enrol-frontend's session-idle-timeout.js (RA-461).

const LAST_ACTIVITY_KEY = 'lastActivityAt'
const REAUTH_REQUIRED_KEY = 'reauthRequiredAt'

/**
 * Whether the session has gone idleTimeoutMs or longer without a request. A
 * session with no request recorded yet (the first one after sign-in) is not
 * idle.
 */
export function isSessionIdle(yar, idleTimeoutMs) {
  const lastActivityAt = yar.get(LAST_ACTIVITY_KEY)
  if (!lastActivityAt) {
    return false
  }
  return Date.now() - lastActivityAt >= idleTimeoutMs
}

export function touchLastActivity(yar) {
  yar.set(LAST_ACTIVITY_KEY, Date.now())
}

/**
 * End the session, and record in the new, empty one when it ended, so the
 * next sign-in makes the user enter their credentials again. Kept in the
 * session on the server, never in a URL, so it can't be stripped off.
 */
export function endIdleSession(yar) {
  yar.reset()
  yar.set(REAUTH_REQUIRED_KEY, Date.now())
}

/** When an idle session ended in this browser, if one did (ms). */
export const reauthRequiredAt = (yar) => yar.get(REAUTH_REQUIRED_KEY)
