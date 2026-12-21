# Architecture

How the Admin UI fits together on CDP: who uses it, what it calls, and where
its data and logs go. How it is built is in [AGENTS.md](../AGENTS.md#architecture),
and what it talks to in each environment is in
[environments.md](environments.md).

```mermaid
flowchart LR
  user["Support staff<br/>Defra laptop, on the CDP VPN"]
  entra["Microsoft Entra ID<br/>Defra tenant"]

  subgraph cdp["CDP"]
    subgraph task["epr-register-enrol-admin (ECS task, one per instance)"]
      nginx["nginx sidecar<br/>TLS termination"]
      app["Admin UI<br/>Node.js, hapi, Nunjucks"]
      proxy["Outbound proxy sidecar"]
      fluent["Fluent Bit sidecar"]
    end
    redis[("Redis, shared<br/>sessions only, 4 hour TTL")]
    backend["epr-register-enrol-backend<br/>Accreditation API, /admin/*"]
    mgmt["epr-register-enrol-management-be<br/>Case Management API"]
    mongo[("MongoDB, shared<br/>each backend has its own database")]
    logs["CDP logging<br/>OpenSearch and the audit store"]
  end

  user -- "HTTPS, *.cdp-int.defra.cloud" --> nginx --> app
  user -. "signs in" .-> entra
  app -- "OpenID Connect, PKCE" --> proxy --> entra
  app -- "session read and write" --> redis
  app -- "GET only, HMAC-signed as the service" --> backend --> mongo
  app -- "GET only, HMAC-signed for the signed-in user" --> mgmt --> mongo
  app -- "stdout: ECS logs and audit events" --> fluent --> logs
```

## What each part does

| Part                             | What it does for the Admin UI                                                                                                                                            |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Microsoft Entra ID               | Signs users in. Only users with the app role `Waste.SupportUser.ReadOnly` (group `AG-EPR-SUPPORT`) get in. Dev and test sign in through the Entra stub instead.          |
| Redis                            | Holds the session: who is signed in and the sign-in state. Nothing else is cached. Sessions expire after 4 hours, or 20 minutes idle.                                    |
| epr-register-enrol-backend       | Accreditations, accreditation applications (operator journey and Legacy), registrations, organisations, overseas sites and payments, from its `/admin/*` read endpoints. |
| epr-register-enrol-management-be | Case management work items, read on behalf of the signed-in user.                                                                                                        |
| CDP logging                      | Application logs in ECS format, with personal data redacted. Who viewed which record goes to CDP's audit store through `@defra/cdp-auditing`.                            |

## Properties that matter on CDP

- **Read-only.** Every route is a `GET`, and the Admin UI only reads from the
  backends. It has no database of its own.
- **Stateless.** All session state is in Redis, so any instance can serve any
  request and the service runs on several instances with no sticky sessions.
- **Internal only.** It is reachable over the CDP VPN only, and every page but
  `/health` needs sign-in.
- **Calls are bounded.** Every backend call has a 12 second timeout, and a
  record page makes at most 5 lookups at once.
- **Outbound traffic** to Entra ID goes through the CDP proxy. Calls to the
  two backends stay inside CDP.
