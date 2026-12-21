import process from 'node:process'

import { startServer } from '#/server/common/helpers/start-server.js'
import { createLogger } from '#/server/common/helpers/logging/logger.js'
import { unhandledRejectionFields } from '#/server/common/helpers/logging/unhandled-rejection.js'

export const server = await startServer()

process.on('unhandledRejection', (reason) => {
  createLogger().error(unhandledRejectionFields(reason), 'Unhandled rejection')
  process.exitCode = 1
})
