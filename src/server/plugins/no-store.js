// Pages show who is signed in and carry a CSRF token and a CSP nonce, so the
// browser must not keep a copy: not in its cache, and not in the back/forward
// cache, where the Back button would bring it back after sign-out.
export const noStore = {
  plugin: {
    name: 'no-store',
    register(server) {
      server.ext('onPreResponse', (request, h) => {
        if (request.response.variety === 'view') {
          request.response.header('cache-control', 'no-store')
        }
        return h.continue
      })
    }
  }
}
