// RA-857: a signed-in session ends after session.idleTimeoutMs without a
// request, as in epr-register-enrol-frontend (RA-461). The user then signs in
// again; whether Entra ID asks for credentials is up to its own session.
const LAST_ACTIVITY_KEY = 'lastActivityAt'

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
