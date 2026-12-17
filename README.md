# epr-register-enrol-admin

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_epr-register-enrol-admin&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_epr-register-enrol-admin)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_epr-register-enrol-admin&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_epr-register-enrol-admin)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_epr-register-enrol-admin&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_epr-register-enrol-admin)

Internal Admin UI for the EPR Registration and Accreditation delivery team, built on the Core Delivery Platform (CDP).

How we build this service (architecture, auth, testing, errors, monitoring, auditing and security) is in [AGENTS.md](AGENTS.md), written for people and AI agents alike. What runs in each environment is in [docs/environments.md](docs/environments.md).

## Requirements

- Node.js: the version in [`.nvmrc`](.nvmrc). With [nvm](https://github.com/nvm-sh/nvm), run `nvm use`.
- Docker, for the Compose stack.

## Running locally

```bash
npm install
STUB_INTERNAL_URL=http://localhost:3010 docker compose up -d epr-register-enrol-entra-stub
npm run dev
```

`STUB_INTERNAL_URL` tells the stub to give out its token endpoint on `localhost`, which the app on your machine can reach. Leave it out when running the whole stack with Compose.

The app runs on <http://localhost:3000> with vite serving front-end assets, sessions held in memory and readable logs.

### Signing in

Every page needs you to sign in. Locally you sign in through [`epr-register-enrol-entra-stub`](https://github.com/DEFRA/epr-register-enrol-entra-stub) on port 3010, which the command above starts. The password for every stub user is `pass`:

- `support.readonly@test.gov.uk` has the `Waste.SupportUser.ReadOnly` role and can use the service.
- `no.role@test.gov.uk` has no role and sees the "You do not have access" page.

The stub issues no refresh tokens, so you sign in again after about an hour.

The stub only knows this service once [DEFRA/epr-register-enrol-entra-stub#25](https://github.com/DEFRA/epr-register-enrol-entra-stub/pull/25) is released. Until then, build the stub from that branch and run it with `EPR_REGISTER_ENROL_ENTRA_STUB=<your tag> docker compose up …`. Who users sign in with in each environment, and the settings for it, are in [docs/environments.md](docs/environments.md#signing-in).

To sign in through real Entra ID on the Defra Dev tenant instead, with a Defra Dev account in `AG-EPR-SUPPORT`:

```bash
AUTH_PROVIDER=defra-dev \
ENTRA_TENANT_ID=<the Defra Dev tenant ID, as in cdp-app-config> \
ENTRA_CLIENT_ID=<the Defra Dev app registration's client ID> \
ENTRA_CLIENT_SECRET=<its client secret> \
npm run dev
```

The app registration you use must list `http://localhost:3000/auth/callback` as a redirect URI, so run on port 3000.

To run the production build with Redis sessions, closer to how it runs on CDP:

```bash
docker compose up --build
```

Compose starts Redis, the Entra ID stub and this service. If port 3000 is taken, set `ADMIN_PORT`, for example `ADMIN_PORT=3001 docker compose up --build`. It differs from CDP in a few ways so it works on a laptop: readable logs instead of ECS, cookies allowed over plain HTTP, and Redis without TLS or a cluster.

### Running against a local backend

The search page reads Legacy accreditation applications (the record type a `/search` URL with no `type` shows) from [`epr-register-enrol-backend`](https://github.com/DEFRA/epr-register-enrol-backend) (`GET /admin/accreditation-applications`, specified in its `docs/openapi/admin-api.yaml`). Run the backend from the [`epr-register-enrol`](https://github.com/DEFRA/epr-register-enrol) umbrella repo's Compose stack, which serves it on <http://localhost:8080>, the default `BACKEND_URL`, and run this service with `npm run dev`. Inside this repo's Compose stack, `localhost` is the admin container itself, so the default doesn't reach the backend.

The backend only answers clients it knows, and checks each call's HMAC signature, even locally. Give both sides the same secret:

- the backend: `ServiceClients__Clients__0__Name=admin`, `ServiceClients__Clients__0__ClientId=epr-register-enrol-admin` and `AUTH_SHARED_SECRET__ADMIN=<a local secret>` (use the next free client index if the stack already lists ReEx);
- this service, in `.env` or the shell: `BACKEND_API_SHARED_SECRET=<the same secret>`.

Without a backend, or with a mismatched secret, the search page stays up and shows "Legacy accreditation application data is unavailable right now", and the reason is logged at `error`.

The search page's record type choice also offers the Operator journey collections, from the same backend with the same secret: one search per type under `GET /admin/operator-journey/` (accreditations, applications, registrations, organisations and overseas sites), and the countries for the overseas sites' Country filter from `GET /admin/operator-journey/overseas-site-countries`. Without them the page shows a banner saying which data is unavailable. Applications are every application type (RA-824: Accreditation, ORS change, Tonnage change, New registration and Annual charge), filtered by `applicationType`; their Accreditation year filter is offered only while Accreditation is the only type ticked, and a year with any other choice is a form error, not a search. Material and nation are an application's registration's, so each also offers Not known, sent as `NotKnown`: for material, the applications with no current registration; for nation, those and the applications whose registration has no nation. Ticked with real values, it finds those as well, so no application is left out by either filter. A link from before RA-824, `/search?type=accreditation-applications&...` or `/operator-journey/accreditation-applications/{id}`, redirects to the same search of Accreditation applications or the same record.

It also offers "Migration conflicts" (RA-823): the conflicts the Operator journey migration recorded, from `GET /admin/operator-journey/migration-conflicts`, searched by an exact conflict, ReEx registration, registration, application or ORS ID and filtered by conflict kind. A conflict opens its conflict page, `/operator-journey/migration-conflicts/{id}`, which reads `GET /admin/operator-journey/migration-conflicts/{id}` (not versioned, as an organisation) and links the registration and applications it names to their record pages, its kept application listed as "Kept application". A conflict holds ids, ORS ids and site numbers only, so nothing on its pages is masked.

An Operator journey result opens its record's page, `/operator-journey/{type}/{id}` (RA-754), where `{id}` is the result's `id`. For accreditations, applications, registrations and overseas sites the page lists the record's versions with `GET /admin/operator-journey/{type}/{id}/versions`, reads the current version's document (and the earlier version asked for with `?version={number}`) with `GET /admin/operator-journey/{type}/{versionId}`, and looks up an accreditation's registration number and application reference, which only those records hold, with the types' own searches (`q={id}&searchFields=id`). An organisation is not versioned: its page reads `GET /admin/operator-journey/organisations/{id}` and has no Versions tab. Each page shows a banner saying what is unavailable when a call fails, and a 404 page for a record the backend has no document for.

| Variable                    | Default                    | What it is                                                                                                              |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `BACKEND_URL`               | `http://localhost:8080`    | Where `epr-register-enrol-backend` is. Set per environment in `cdp-app-config`. Required in every deployed environment. |
| `BACKEND_API_SHARED_SECRET` | empty (calls go unsigned)  | Secret. The HMAC secret the backend knows as `AUTH_SHARED_SECRET__ADMIN`. Required in every deployed environment.       |
| `BACKEND_API_CLIENT_ID`     | `epr-register-enrol-admin` | The `x-cdp-client-id` sent; matches the admin entry in the backend's `ServiceClients`.                                  |
| `BACKEND_API_TIMEOUT_MS`    | `12000`                    | How long to wait for the backend before showing the banner.                                                             |

Each record page (an Operator journey record, a Legacy application's Record page and a work item's page) has a Linked records panel under its core details (RA-755), listing the records one hop away, and links each id its document names to that record's page, marking an id no record has "Not found". The records it names are found with the searches above (`q={id}&searchFields=id`, or a number narrowed to an exact match), `GET /admin/accreditation-applications/{reference}` for a Legacy application, and management-be's `GET /work-items/{id}`; the records naming it with the Operator journey searches' exact-match filters (`registrationId`, `applicationId`, `overseasSiteId`, `proposedByApplicationId`, `interimSiteProposedByApplicationId`, `organisationId`, `reExOrganisationId`, `caseManagementWorkItemId`) and the work items naming it with management-be's exact `GET /work-items` filters, whatever the work item's type: `accreditationNumber` (`payload.accreditationId` or `payload.accreditationReference`) for an accreditation, `registrationNumber` (`payload.registrationNumber` or `payload.registrationReference`) for a registration and `operatorOrganisationId` for an organisation, every page of each up to the cap in [Platform notes](#platform-notes): a row with more says so ("1,234 records, showing the first 500"), and a number matching more records than that is "Unavailable". A list looked up one record at a time (each application's Legacy application, the ids an array in the document names) stops at the first `MOST_LOOKUPS_PER_LIST` (20), also in [Platform notes](#platform-notes): its row says so ("34 records, showing the first 20"), and the document leaves the ids past them as plain text, neither linked nor "Not found". A value the record holds that cannot be looked up (an id that is not one), and a lookup that fails, show "Unavailable" in the panel and a banner, and are logged at `error`; neither is ever shown as "Not found". A value the record does not hold (missing or blank) is "None".

The work items page (Case management) reads from [`epr-register-enrol-management-be`](https://github.com/DEFRA/epr-register-enrol-management-be) (`GET /work-items` and `GET /work-items/re-accreditation/states`), and checks each work item against Legacy with the backend's `GET /admin/accreditation-application-statuses` and `GET /admin/case-management-status-mapping`. Each work item's page (`/work-items/{id}`) reads `GET /work-items/{id}`, the state list and, for a re-accreditation, `GET /work-items/re-accreditation/{id}/prior-year`. The umbrella Compose stack serves management-be on <http://localhost:8085>, the default `MANAGEMENT_API_URL`. Run in Development, management-be accepts unsigned calls, which only a local Admin UI may send; to sign them, give management-be `AUTH_SHARED_SECRET__ADMIN_UI=<a local secret>` and this service `MANAGEMENT_API_SHARED_SECRET=<the same secret>`.

| Variable                       | Default                    | What it is                                                                                                                    |
| ------------------------------ | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `MANAGEMENT_API_URL`           | `http://localhost:8085`    | Where `epr-register-enrol-management-be` is. Set per environment in `cdp-app-config`. Required in every deployed environment. |
| `MANAGEMENT_API_SHARED_SECRET` | empty (calls go unsigned)  | Secret. The HMAC secret management-be knows as `AUTH_SHARED_SECRET__ADMIN_UI`. Required in every deployed environment.        |
| `MANAGEMENT_API_CLIENT_ID`     | `epr-register-enrol-admin` | The `x-cdp-client-id` sent; management-be's `Auth__AdminUiClientId`.                                                          |
| `MANAGEMENT_API_TIMEOUT_MS`    | `12000`                    | How long to wait for management-be before showing the banner.                                                                 |

See [docs/environments.md](docs/environments.md) for what each environment talks to.

## Checks

```bash
npm run git:pre-commit-hook
```

This runs the security audit (fails on high vulnerabilities), format check, lint, and the tests with coverage (100% required). The husky pre-commit hook runs it on every commit. CI runs the same checks, and also builds the front end, runs the SonarCloud scan and builds the Docker image.

All npm scripts are in [package.json](package.json); `npm run` lists them.

## CI and deployment

| Workflow                                                       | Runs                  | Does                                                                               |
| -------------------------------------------------------------- | --------------------- | ---------------------------------------------------------------------------------- |
| [Check Pull Request](.github/workflows/check-pull-request.yml) | Every PR to `main`    | Audit, build, format, lint, tests, coverage comment, SonarCloud scan, Docker build |
| [Publish](.github/workflows/publish.yml)                       | Every merge to `main` | Tests, builds and publishes the image CDP deploys, SonarCloud scan                 |
| [Publish Hot Fix](.github/workflows/publish-hotfix.yml)        | Started by hand       | As Publish, from a hotfix branch                                                   |

Deployments to each environment are made from the [CDP Portal](https://portal.cdp-int.defra.cloud). Dependabot raises grouped dependency updates weekly ([config](.github/dependabot.yml)).

## Platform notes

- **Sessions:** Redis when deployed, in memory locally. Override with `SESSION_CACHE_ENGINE` (`redis` or `memory`). Memory is not suitable for deployed environments: it is not shared between instances. A session ends four hours after the last request, or after `SESSION_IDLE_TIMEOUT` milliseconds (20 minutes by default) without one, whichever comes first; after an idle timeout the user is sent to sign in again, and whether Entra ID asks for their credentials is up to its own session (RA-857).
- **Outbound proxy:** CDP sets `HTTP_PROXY` when deployed. This service's `defaults.env` in [`cdp-app-config`](https://github.com/DEFRA/cdp-app-config) sets `NODE_USE_ENV_PROXY`, `HTTPS_PROXY` and `NO_PROXY`, so Node.js routes outbound requests through the proxy with no code. Change `NO_PROXY` there, not in the service.
- **Linked records limits (noisy neighbour):** each lookup behind a Record page's Linked records panel and document links is a query on the backends' stores, which are the platform's shared MongoDB, so one page view of a record with very many links must not send them an unbounded burst. Three named constants in `src/server/common/helpers/linked-records.js` bound it. `LOOKUPS_AT_ONCE` (5) is the most lookups one page view has in flight; the rest wait their turn, and since a lookup reads its pages one after another it is also the most backend calls in flight. `MOST_PAGES_PER_SEARCH` (5 pages of 100, so 500 records) is the most pages one linked-records search reads, each page being a count and a page query; past it the row shows the first 500 and says so ("1,234 records, showing the first 500", logged at `warn`), never as if the list were whole. A record number matched by more records than that is not linked: the panel or document shows it unavailable and the page logs it at `error`. `MOST_LOOKUPS_PER_LIST` (20) is the most records one list of links looks up one by one, one backend call each: the Legacy application of each application an organisation's or registration's applications search finds (up to 500 without it), and each id an array in the document names (an accreditation's overseas sites, an overseas site's interim sites' proposers, a migration conflict's applications). Past it the row shows the first 20 and says so ("34 records, showing the first 20", logged at `warn`), and the document links the same first 20 and leaves the rest as text. 20 is four rounds of `LOOKUPS_AT_ONCE`, so a slow backend holds a page for at most four of its timeouts a list. Together they bound the total a page view sends: at most `MOST_PAGES_PER_SEARCH` calls for each of its other links, which are a fixed set per record type (one call for a record found by its id), and `MOST_LOOKUPS_PER_LIST` for each list, of which a panel has at most two. So a page view of any record's current version makes at most 48 linked-records calls (an overseas site's: its two lists and four other links), where an organisation's could make over 500 before; one showing an earlier version can make up to 20 more for each list of ids its document names.
- **Dependency overrides:** `overrides` in `package.json` force patched versions of `joi` into `blankie` (which depends on the old `@hapi/joi`) and `hapi-pulse`, to fix high-severity advisories in the versions they ask for. Remove each one once that package depends on a patched `joi` itself.
- **Windows line endings:** if Prettier reports line-ending changes, run `git config --global core.autocrlf false`.

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
