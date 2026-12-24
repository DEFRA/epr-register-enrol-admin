# Architecture

How the Admin UI fits together on CDP: who uses it, what it calls, and where
its data and logs go. How it is built is in [AGENTS.md](../AGENTS.md#architecture),
and what it talks to in each environment is in
[environments.md](environments.md).

```mermaid
flowchart LR
  user["Support staff<br/>Defra laptop, on the CDP VPN"]
  entra["Microsoft Entra ID<br/>Defra tenant in prod,<br/>Defra Dev tenant in ext-test"]

  subgraph cdp["CDP"]
    ingress["CDP nginx proxy<br/>shared"]
    subgraph task["epr-register-enrol-admin<br/>ECS task, one per instance"]
      ssl["SSL sidecar<br/>nginx"]
      app["Admin UI<br/>Node.js, hapi, Nunjucks"]
      forwarder["Forwarder proxy sidecar<br/>localhost:3128"]
      logging["Logging sidecar"]
    end
    squid["Squid proxy<br/>shared, domain allowlist"]
    stub["epr-register-enrol-entra-stub<br/>dev, test and perf-test"]
    redis[("Redis, shared<br/>sessions only, 4 hour TTL")]
    backend["epr-register-enrol-backend<br/>Accreditation API, /admin/*"]
    mgmt["epr-register-enrol-management-be<br/>Case Management API"]
    mongo[("MongoDB, shared<br/>each backend has its own database")]
    opensearch["OpenSearch<br/>application logs"]
    audit[("Audit S3 bucket<br/>through Firehose, for SOC")]
  end

  user -- "HTTPS, *.cdp-int.defra.cloud" --> ingress --> ssl --> app
  user -. "signs in" .-> entra
  app -- "OpenID Connect, PKCE" --> forwarder --> squid --> entra
  app -. "OpenID Connect, PKCE" .-> stub
  app -- "session read and write" --> redis
  app -- "GET only, HMAC-signed as the service" --> backend --> mongo
  app -- "GET only, HMAC-signed for the signed-in user" --> mgmt --> mongo
  app -- "stdout" --> logging
  logging -- "ECS logs" --> opensearch
  logging -- "audit events" --> audit
```

## What each part does

| Part                             | What it does for the Admin UI                                                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CDP nginx proxy and SSL sidecar  | Every request passes through CDP's shared nginx proxy, then the SSL sidecar in the task, before it reaches the Admin UI.                                                                                                                                                                                                                       |
| Microsoft Entra ID               | Signs users in. Only users with the app role `Waste.SupportUser.ReadOnly` (group `AG-EPR-SUPPORT`) get in. Prod uses the Defra tenant and ext-test the Defra Dev tenant. Dev, test and perf-test sign in through the Entra stub instead, which the Admin UI calls inside CDP, not through the proxy.                                           |
| Redis                            | Holds the session: who is signed in and the sign-in state. Nothing else is cached. Sessions expire after 4 hours, or 20 minutes idle.                                                                                                                                                                                                          |
| epr-register-enrol-backend       | Accreditations, accreditation applications (operator journey and Legacy), registrations, organisations, overseas sites and payments, from its `/admin/*` read endpoints.                                                                                                                                                                       |
| epr-register-enrol-management-be | Case management work items, read on behalf of the signed-in user.                                                                                                                                                                                                                                                                              |
| Forwarder proxy and Squid proxy  | Calls to Entra ID go to the forwarder sidecar on `localhost:3128`, which passes them to CDP's shared Squid proxy. Squid lets through only allowed domains. `login.microsoftonline.com` is on CDP's default list, so the Admin UI's own list in `cdp-tenant-config` is empty.                                                                   |
| Logging sidecar                  | Reads the Admin UI's stdout. Application logs, in ECS format with personal data redacted, go to OpenSearch. Audit events from `@defra/cdp-auditing` (sign-ins, sign-outs, refused requests, searches and record views) go through Firehose to an S3 audit bucket for SOC, never to OpenSearch. That bucket cannot be read in ext-test or prod. |

## Properties that matter on CDP

- **Read-only.** Every route is a `GET`, and the Admin UI only reads from the
  backends. It has no database of its own.
- **Stateless.** All session state is in Redis, so any instance can serve any
  request and the service runs on several instances with no sticky sessions.
- **Internal only.** It is reachable over the CDP VPN only. Every page needs
  sign-in except `/health`, static assets, the home redirect, the sign-in and
  sign-out pages and the cookies page, as `route-protection.test.js` lists.
- **Calls are bounded.** Every backend call has a 12 second timeout, and a
  record page makes at most 5 lookups at once.
- **Outbound traffic** to Entra ID goes through the forwarder sidecar and the
  Squid proxy: `NODE_USE_ENV_PROXY` and `HTTPS_PROXY` are set in
  `cdp-app-config`, so no code is needed. Calls to the two backends and the
  Entra stub are on `*.cdp-int.defra.cloud`, which is in `NO_PROXY`, so they go
  direct and stay inside CDP.
