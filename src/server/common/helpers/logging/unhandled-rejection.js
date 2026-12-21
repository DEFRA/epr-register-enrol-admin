/**
 * What to log for a promise rejection that nothing caught. Not the error
 * itself, nor its message: a failed fetch's message can hold the full URL,
 * and so a search term or an application reference. The error's type, its
 * code and its stack frames (files and lines, without the message) are enough
 * to find where it came from.
 *
 * @param {unknown} reason what the promise was rejected with
 * @returns {{ error: { type: string, code?: string, stack_trace?: string } }}
 */
export function unhandledRejectionFields(reason) {
  if (!(reason instanceof Error)) {
    return { error: { type: typeof reason } }
  }

  const code = reason.code ?? reason.cause?.code
  const frames = (reason.stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line))

  return {
    error: {
      type: reason.name,
      ...(code ? { code: String(code) } : {}),
      ...(frames.length ? { stack_trace: frames.join('\n') } : {})
    }
  }
}
