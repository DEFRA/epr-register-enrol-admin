import { auditSearch } from '#/server/common/helpers/audit.js'
import { getModelComparison } from '#/server/common/helpers/backend-api/backend-api.js'
import { LEGACY_VS_MODEL_PATH } from '#/server/common/helpers/legacy-vs-model.js'
import { errorByField } from '#/server/common/helpers/search-form.js'
import { statusCodes } from '#/server/common/constants/status-codes.js'
import {
  comparisonView,
  formFromRawQuery,
  identifierItems,
  identifierText,
  lookupErrors,
  lookupOf,
  lookupQuery
} from './legacy-vs-model.js'

const SEARCH_AUDIT = 'search-legacy-vs-model'
const TITLE = 'Legacy vs model'

const UNAVAILABLE =
  'Legacy and model comparison is unavailable right now. Try again later.'
const DOMAIN_MODEL_OFF =
  'The domain model is not switched on in this environment, so there is nothing to compare Legacy applications with.'

// Every answer the page gives can name an application and its values: never
// cached (AGENTS.md, Security).
const noStore = (response) => response.header('cache-control', 'no-store')

function lookupPage(h, { form = {}, errors = [], ...model }) {
  return noStore(
    h.view('legacy-vs-model/index', {
      pageTitle: errors.length ? `Error: ${TITLE}` : TITLE,
      heading: TITLE,
      breadcrumbs: [{ text: 'Search', href: '/search' }, { text: TITLE }],
      form,
      identifierItems: identifierItems(form.by),
      errors,
      errorByField: errorByField(errors),
      ...model
    })
  )
}

async function handler(request, h) {
  const lookup = lookupOf(request.query)
  if (!lookup) {
    return lookupPage(h, {})
  }

  auditSearch(SEARCH_AUDIT, request.auth.credentials.user, {
    lookupBy: lookup.by,
    lookupValue: lookup.value
  })

  const result = await getModelComparison(lookup, request.logger)
  const looked = {
    form: lookup,
    lookedUp: `${identifierText(lookup.by)} ${lookup.value}`
  }
  if (result.notFound) {
    return lookupPage(h, { ...looked, unavailable: [DOMAIN_MODEL_OFF] })
  }
  if (!result.ok) {
    return lookupPage(h, { ...looked, unavailable: [UNAVAILABLE] })
  }
  return lookupPage(h, {
    ...looked,
    comparison: comparisonView(result.comparison, request.logger)
  })
}

export const legacyVsModel = {
  plugin: {
    name: 'legacy-vs-model',
    register(server) {
      server.route({
        method: 'GET',
        path: LEGACY_VS_MODEL_PATH,
        options: {
          validate: {
            query: lookupQuery,
            // Show the form again with what was wrong; the backend is not
            // asked.
            failAction(request, h, error) {
              const form = formFromRawQuery(request.query)
              return lookupPage(h, {
                form,
                errors: lookupErrors(error, form)
              })
                .code(statusCodes.badRequest)
                .takeover()
            }
          }
        },
        handler
      })
    }
  }
}
