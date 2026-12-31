# Agent and contributor guide

`epr-register-enrol-admin` is the internal Admin UI for the EPR Registration and
Accreditation (Reg-Accred) delivery team. It helps the team support the live
service (find accreditations, organisations, registrations and case management
work items) without direct database access.

This file is the single source of guidance for AI agents and people alike.
`CLAUDE.md` imports it.

## CDP platform first

This is a [Core Delivery Platform (CDP)](https://github.com/DEFRA/cdp-documentation)
tenant service. CDP provides logging, auditing, metrics, alerting, secrets,
the outbound proxy, service-to-service auth patterns and test suites.

Before adding any platform-shaped feature, read the matching CDP page and
follow it. The docs repo is often cloned beside this one at
`../cdp-documentation`; otherwise read it on GitHub.

| Working on                     | Read                                                   |
| ------------------------------ | ------------------------------------------------------ |
| Admin service setup, auth      | `how-to/admin-services.md`                             |
| Audit events                   | `how-to/auditing.md`, `faq/soc-audit-logging.md`       |
| Logging, personal data in logs | `how-to/logging.md`, `how-to/pii-exposure-in-logs.md`  |
| Dashboards, alerts             | `how-to/monitoring.md`, `faq/monitoring-alerting.md`   |
| Custom metrics                 | `how-to/custom-metrics.md`                             |
| Calling another service        | `how-to/service-to-service-auth.md`, `how-to/proxy.md` |
| Secrets and config             | `how-to/secrets.md`, `faq/config-and-secrets.md`       |
| Journey or performance tests   | `how-to/testing/testing.md`                            |
| General standards              | `how-to/software-standards.md`                         |

Reach for the CDP library before writing your own: `@defra/cdp-auditing`,
`@defra/cdp-metrics`, `@defra/hapi-tracing`, `@defra/hapi-secure-context`.
Auditing is the model to copy: one library call, and the platform does the
routing.

When this repo and the CDP docs disagree, raise it in the PR rather than
picking one silently.

## Architecture

The diagram is in [docs/architecture.md](docs/architecture.md).

- Server-side rendered hapi frontend: Nunjucks views, GOV.UK Frontend, sessions
  in Redis. No client-side app.
- It reads from two Reg-Accred backends. More may follow.
  - **Accreditation API**: `DEFRA/epr-register-enrol-backend` (operator journey
    data). The client is `src/server/common/helpers/backend-api/` (RA-740).
  - **Case Management API**: `DEFRA/epr-register-enrol-management-be` (case
    management work items). The client is
    `src/server/common/helpers/backend-api/management-api.js` (RA-751).
- Internal only: served on `*.cdp-int.defra.cloud` URLs, reachable over the
  CDP VPN. There is no public route.
- Users hold SC clearance. That is a people and process control; the code
  must enforce sign-in and Entra group membership (below).

### Read-only in production

The Admin UI reads. Write behaviour (changing data in a backend) is allowed in
non-production environments only, to help testing and support rehearsals.
Every write path is:

1. behind a config flag that defaults to off, and
2. guarded server-side so it refuses in production whatever the flag says
   (decided from CDP's `ENVIRONMENT`, never `NODE_ENV`), and
3. audited.

Each of the three has a test. The full rules are in
[docs/environments.md](docs/environments.md).

### New data needs

The data this app needs may not be exposed by any endpoint yet. When that
happens, add the endpoint to the backend that owns the data, designed as a
general read endpoint that other consumers can use later. Name it for what it
returns, not for the Admin UI.

An endpoint that only internal tooling such as this one should call (for
example, one returning records as stored, personal data included) goes under
`/admin/` on the backend, with its own OpenAPI spec, apart from the API other
services use. `epr-register-enrol-backend`'s is `docs/openapi/admin-api.yaml`.

### The Regulator view is a copy of management-fe's

A work item's Regulator view (RA-752 AC09) shows a work item laid out as
Case management shows it, so it reuses
[`DEFRA/epr-register-enrol-management-fe`](https://github.com/DEFRA/epr-register-enrol-management-fe)'s
view code. There is no shared package to import it from, so it is a copy, of
management-fe `origin/main` at **`0bd3b85`**:

- `src/server/routes/work-items/regulator-view/`: every file but
  `regulator-view.js`, `work-item-types.js` and `assignment.js`, which are
  built from several management-fe files (each header names them), and
  `regulator-view.test.js`, which is the Admin UI's own;
- `src/server/common/components/case-header/` and `case-tabs/`;
- `src/server/common/templates/partials/work-items/summary-macros.njk`, and
  `regulator-view.njk`, built from several management-fe templates;
- `src/config/nunjucks/filters/format-date.js` and its test;
- `src/client/images/defra-logo-wide.svg`, the logo in management-fe's
  header;
- `test-helpers/real-operator-submission-payload.js`, which the ported tests
  read.

RA-947 ported, partially, the pieces the other in-year change types'
case header and Application summary need from management-fe `origin/main`
at **`da42f75`**, not `0bd3b85`. These files track `da42f75` wholly:

- the request type label: `request-type-label.js`, `ors-request-type.js`;
- the new and withdraw ORS summaries (`add-new-` and
  `withdraw-overseas-site-summary.js`), and each ORS type's summary
  template (`partials/work-items/*-overseas-site-summary.njk`);
- Upgrade tonnage's header, summary and template
  (`upgrade-tonnage-band-case-header.js`, `upgrade-tonnage-band-summary.js`,
  `partials/work-items/upgrade-tonnage-band-summary.njk`).

The Update ORS summary, `update-overseas-site-summary.js`, tracks
management-fe `origin/main` at **`b0f9774`** (RA-935) wholly: an update
that adds recycling operations, Basel codes or conditions of export to an
approved ORS that held none compares them as changes. The rest of RA-935
(the operator's response to a query) is not ported: the Admin UI shows no
query responses.

These files track `0bd3b85`, with the parts named here from `da42f75`:

- `ors-case-header.js`: add-ORS's `add-overseas-site/case-header.js` from
  `0bd3b85`, with `work-items/ors-case-header.js`'s `charged` and
  `registrationOnly` options from `da42f75`; add-ORS uses it directly, as
  the Admin UI has no copy of `da42f75`'s add-ORS header wrapper;
- `ors-summary-rows.js`: add-ORS's summary rows from `0bd3b85`, shared as
  `da42f75`'s `work-items/ors-summary-rows.js` shares them;
- `add-overseas-site-summary.js`: `validFromEntry` exported, as in `da42f75`;
- `application-summary.js`: `firstLineOr` exported, as in `da42f75`;
- `case-header.js`: `decorateForCaseHeader` names the type by its request
  type label, as in `da42f75`;
- `summary-macros.njk`: the `orsEffectiveDate` and `orsInterimSites`
  macros, from `da42f75`'s `work-items/ors-valid-from.njk` and
  `work-items/ors-interim-sites.njk`;
- `work-item-types.js` and `regulator-view.njk`, built from several files:
  the in-year change types' entries and summaries are from `da42f75`.

Each header names its source and the commit each part tracks.

The Regulator view styles in `src/client/stylesheets/components/_work-item.scss`
follow management-fe's, in its colours, but are written again, not copied:
compare them by class name.

The Regulator view is read-only. It shows management-fe's header (the Defra
logo and the service navigation, with "Work items" and "Sign out" as text, not
links), the case header and tabs, and the right-hand panels' text only: who
the work item is assigned to, the closed line, and the Outcome panel. It
leaves out everything that changes a work item: every action, button, form
and link in the right-hand panels (assigning, the due date, the decision and
contact steps, Query, Withdraw), and the actions panel itself while the work
item is open. `regulator-view.njk`'s header lists all of it.

Each file's header names its management-fe source and lists every change the
Admin UI makes to it, besides import paths. Comments copied from
management-fe describe management-fe: a file or layer named in one is
management-fe's unless the comment says otherwise. Issue-tracker ids are
left out of the copy.

To bring the copy up to date with management-fe:

1. Fetch management-fe and list what changed in each source file since the
   commit the copy (or that part of it) tracks:
   `git -C <management-fe> diff <commit> origin/main -- <source path>`, with
   `<commit>` `0bd3b85`, `da42f75` or `b0f9774` as above (the paths and commits are
   in the headers).
2. Apply each change to the copy, keeping the changes its header lists.
3. Diff each copy against its source,
   `diff <(git -C <management-fe> show origin/main:<source path>) <copy>`,
   and check that every difference other than an import path is in its
   header.
4. Change `0bd3b85`, `da42f75` and `b0f9774` to the new commit in every header and
   here, and run the tests.

## Auth: user auth and service-to-service auth are separate

Keep the two apart in code, config and conversation.

- **User auth** answers "who is using the Admin UI?". Microsoft Entra ID
  sign-in, app role `Waste.SupportUser.ReadOnly`, group `AG-EPR-SUPPORT`.
  Every route must require an authenticated user with the role; access is denied
  by default. The only exceptions are the reviewed public list in
  `src/server/plugins/route-protection.test.js`: platform needs (`/health`,
  static assets, the favicon), home (which only redirects), the sign-in and
  sign-out pages, and the cookie pages.
- **Service-to-service auth** answers "is this caller the Admin UI?". The
  Admin UI calls each backend as itself, using a client ID and an HMAC
  signature, with read-only credentials in production. The user's Entra token
  stays inside the Admin UI. When a backend needs to know which person acted
  (for its own audit trail), send the user's identity as a separate, named
  value.

HMAC is the agreed choice for this service (epic RA-639). CDP's
service-to-service guide also describes AWS web identity tokens, and its
admin-services guide lists forwarding the user's Entra token to the backend.
We have chosen HMAC deliberately, so the backends never have to accept or
validate a user token.

**User auth is built** (RA-738):

- `openid-client` runs the sign-in (authorisation code with PKCE, state and
  nonce) and token refresh. It checks the ID token; the user's roles come
  from its `roles` claim.
- The session lives in Redis through yar. `src/server/plugins/auth.js` makes
  every route need the role by default.
- `AUTH_PROVIDER` picks the stub, the Defra Dev tenant or the Defra tenant;
  see [docs/environments.md](docs/environments.md).
- A new route needs nothing to be protected. Making one public means
  `auth: false` (or `publicRoute`, to show who is signed in) plus an entry,
  with its reason, in `route-protection.test.js`.

Reuse what the team already has rather than writing a second version that will
drift: HMAC request signing and the backend client in
`epr-register-enrol-management-fe`, `src/server/common/helpers/backend-api/`
(`sign-request.js`, `backend-api.js`).

**Service-to-service auth is built** for both backends, in
`src/server/common/helpers/backend-api/`: one signer (`sign-request.js`) and
one signed GET (`signed-get.js`) that each backend's client
(`backend-api.js`, `management-api.js`) calls with its own URL, secret and
trust headers. The signing follows management-fe's. It signs the six-line v3
payload when a call sends no role or nation, and the eight-line one (role and
nation after the user name) when it sends either, as management-be's
`ClientIdAuthenticationHandler.ComputeSignature` chooses (its ADR-0007).

- `epr-register-enrol-backend` is called as the Admin UI alone: client ID,
  empty user lines, six-line form, as its `ServiceClientAuthenticationHandler`
  checks.
- `epr-register-enrol-management-be` is called on behalf of the signed-in
  user: client ID, the user's ID and name (trimmed and URI-encoded, since a
  header carries only Latin-1 and loses outer spaces; signed as sent), the role
  `Waste.SupportUser.ReadOnly` and no nation header (the nation line is
  signed empty), eight-line form. management-be knows this caller as
  `Auth__AdminUiClientId` and lets it read `GET /work-items`,
  `GET /work-items/re-accreditation/states` (RA-751), `GET /work-items/{id}`
  and `GET /work-items/re-accreditation/{id}/prior-year` (RA-752) only.

`sign-request.test.js` pins each backend's own known signature.

## Errors: tell the user, keep them on the page

Load is low, so every error matters and every error is visible.

- When a backend call fails, render the page with a GOV.UK notification banner
  that says what failed in plain words ("Case management data is unavailable
  right now"), and keep the rest of the page working. The user stays where
  they are.
- Log every failure at `error` level, with the upstream service named and the
  trace ID carried by `@defra/hapi-tracing`. A failure shown in a banner still
  returns a 200, so CDP's default metric alerts (status codes, response time,
  tasks, CPU, memory) won't see it. An OpenSearch alert matching `error` logs
  is what catches it; that alert is built in Grafana (see below), not
  automatic.
- Banners and error pages show our own wording only: stack traces and upstream
  response bodies stay in the logs.
- The catch-all error handler (`src/server/common/helpers/errors.js`) handles
  every error response. A 401 goes to sign-in, coming back to the page
  afterwards. A 403 for a signed-in user without the role is the access-denied
  page. Anything else (404s, other 403s, CSRF 400s and, as a last resort,
  unhandled exceptions) renders the error page. A 5xx reaching it is a bug to
  fix.

## Monitoring and alerting

Any error, 5xx, upstream failure or timeout should reach the team.

- Dashboards and alerts live in CDP Grafana, not in this repo. Build them in
  the dev `Playground/epr-register-enrol-admin-monitoring` folder and ask
  `#cdp-support` to promote them. Check the CDP monitoring docs before adding
  anything alerting-related to the repo.
- Alerts go to the team's shared Slack channels,
  `epr-register-enrol-team-alerts-non-prod` and
  `epr-register-enrol-team-alerts-prod`, as for the other `epr-register-enrol-*`
  services. They are set in `cdp-tenant-config`, not in this repo.
- Custom metrics are unlikely to be needed. If they are, use `request.metrics`
  from `@defra/cdp-metrics` with low-cardinality dimensions (route, outcome),
  never user or record IDs.

## Auditing

Use `audit()` from `@defra/cdp-auditing`. Audit events go to the CDP SOC
pipeline, not OpenSearch, and can be read from CDP Terminal in dev, test and
perf-test only.

Audit these events:

- sign-in, sign-out and access denied
- every record view: who viewed which record
- every search
- every write (non-production only)

Search terms and record contents can contain personal data. Record identifiers
and the minimum context needed; agree any personal data with SOC first.

## Testing

### Coverage: 100%

Unit test coverage is 100% for statements, branches, functions and lines, and
the build fails below that. There are no coverage exclusions for source code:
code that cannot be run by a test is dead, and gets deleted.

Coverage comes from tests that would fail if the code were wrong. Every test
asserts an outcome someone relies on: what the user sees, what is logged or
audited, what is sent to another service. A test that only runs a line
(checking a listener exists, that a call doesn't throw, or that a config value
is set when nothing reads it) is not a test. Write a real assertion, or, if the
code has no observable effect, delete the code. Name each test for the
behaviour it checks.

### Test behaviour from the user's view

Test what a user sees and does. Drive a route with `server.inject()`, parse the
HTML with `cheerio`, and assert on what the user would see: headings, table
rows, links, banners, and what an unauthorised user gets. This applies to
browser-side scripts too: test them in a jsdom environment.

Build the server with `createServer()` then `server.initialize()`.
`server.inject()` needs no open port, so tests run alongside anything else on
the machine.

Save assertions about internal functions for complex logic, such as search
parsing or record linking, where the algorithm itself is the behaviour.

### Mock at the app boundary

Mock only what lies outside this application, and mock it at the outermost
layer:

- Outbound HTTP (backend APIs, Entra ID): mock at the network with `msw`, so
  our own client code runs in every test. The shared server is
  `test-helpers/msw-server.js`, and any request a test hasn't set up fails the
  test. For sign-in, `test-helpers/fake-entra.js` serves a fake provider and
  `signIn()` signs a user in through the real routes.
- `@defra/cdp-auditing`, `@defra/cdp-metrics`, Redis: mock the dependency
  itself.

msw, not a `fetch` mock, because it also catches requests made with Node's
`http` module, which some libraries use instead of `fetch`.

Every module inside this repo runs for real in new tests. If one genuinely
cannot, mock it and leave a comment saying why. Some tests that came with the
CDP template mock in-repo modules (`context.test.js`, `cache-engine.test.js`,
`start-server.test.js`); don't copy them, and bring them into line when you
touch them.

> **Deliberate contradiction:** `epr-register-enrol-frontend`'s `CLAUDE.md`
> tells agents to mock `apiClient` with `vi.spyOn`. This repo does not follow
> that convention. Mocking at the HTTP layer tests the real request building,
> error handling and response parsing.

### Test against deployed services

Prefer real integrations wherever an environment has them. What the Admin UI
talks to changes by environment (stubs locally, real backends from dev, and
the Entra stub everywhere but ext-test, which signs in through the Defra Dev
tenant). See [docs/environments.md](docs/environments.md).

## Security

- Personal data stays out of logs, metrics dimensions and error messages. If
  it leaks into OpenSearch, follow CDP's `how-to/pii-exposure-in-logs.md`.
- Pages that show personal data send `Cache-Control: no-store`.
- Validate every input (query, params, payload) with Joi.
- Keep the template's CSRF protection (`@hapi/crumb`) and Content Security
  Policy (`blankie`) on every route.
- Secrets come from CDP secrets as environment variables; config files hold
  names and defaults only.
- Production credentials for backends are read-only.

### Mask personal data by default

Personal data is masked on screen. Unmasking a field later is easy; a leak
cannot be taken back, so masking is the default until a field is explicitly
cleared for display.

- Personal data means anything about an individual: names, email addresses,
  phone numbers, personal or home addresses, dates of birth, and any free text
  that might contain them. When unsure whether a field is personal, mask it.
- Mask on the server, before rendering. The full value never reaches the HTML,
  hidden fields, data attributes, browser-side scripts or the session.
- **Exception: the signed-in user's own name and email.** They are kept in the
  session and shown unmasked in the header and on the access-denied page
  (RA-738, AC06 and AC08), because they tell users which account they are
  using and need no protection from the person they belong to.
- **Exception: who changed each version, on the Operator journey Record
  page's Versions tab.** Its "Changed by" column shows each version's
  `lastChange.changedBy` as stored (RA-754: AC08 over AC11, PO decision, Adam
  Slack, 2026-12-03), because support staff need to know who made a change.
  The route takes that one field, by name, from the stored versions list;
  everything else on the page is masked, and `changedBy` stays masked in every
  document and on every other page.
- **Exception: Companies House company data.** Company data on Companies
  House, a public record, is not personal information, so it is shown in
  full on every page (Tom's decision, reversing RA-753's for organisation
  names): the organisation's name (`organisationName` in any document, and
  the top-level `name` of an Operator journey organisation document) and its
  registered office address and postcode (`registeredAddress`,
  `formattedRegisteredAddress`, `companyRegisteredAddress`,
  `companyRegisterAddressPostcode`). A section masked whole (an Operator
  journey application's `details`) stays masked, company data included. The
  shared helper holds the rule. People's names stay masked, even those
  Companies House publishes (partners under `partnership`, users, contacts),
  and so do every other `name`, `tradingName`, site addresses and an
  organisation's own `address`.
- Links unmask nothing. The ids a page links (RA-755's Linked records and
  the ids in a document) are read from the masked document, so an id inside
  a masked section (an Operator journey application's `details`) is neither
  linked nor looked up, and a link's text is the record's reference or id,
  never a name.
- All masking goes through one shared helper, used by views and by anything
  that logs or audits a value, so the rules live in one place and are tested
  there.
- Showing a personal field unmasked is a deliberate, reviewed change: name the
  field and the reason in the PR. The question of masking stays open on epic
  RA-639; until it is settled, masking applies everywhere, prod and non-prod,
  but for the exceptions above.

## Quality gates

Before pushing, run `npm run git:pre-commit-hook` (security audit, format
check, lint, tests with coverage). CI also builds the front end, runs the
SonarCloud scan and builds the Docker image. The husky pre-commit hook runs
it on every commit. While working, `npm run test:quick` runs the tests
without coverage, which is faster.
