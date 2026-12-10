/**
 * Which failures a turn should wait out, and which belong to the retry policy.
 *
 * Two shapes are worth holding the turn for:
 * - no answer: the request never reached the provider, or it timed out;
 * - gateway: a proxy or aggregator in front of the provider answered 502, 503
 *   or 504, which means no working upstream saw the request.
 * Everything the provider itself answered — authentication, quota, rate limit,
 * content policy, plain 4xx and 5xx — stays with the retry policy.
 */

/** Failure codes that only happen when no HTTP answer arrived. */
const NO_ANSWER_CODES = new Set(['TRANSPORT', 'TIMEOUT'])

/** Statuses a gateway answers with when no upstream is reachable. */
const GATEWAY_STATUSES = new Set([502, 503, 504])

/**
 * Transport shapes an adapter may report without mapping to a failure code.
 * Applied only when no HTTP status exists, so a 4xx/5xx never matches.
 */
const TRANSPORT_MESSAGE = /fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR|network error|timed out/i

/**
 * @param {{ code?: string, status?: number, message?: string } | undefined} failure
 * @returns {'no-answer' | 'gateway' | undefined} the class a wait applies to
 */
export function classifyFailure(failure) {
  if (failure === null || typeof failure !== 'object') return undefined
  if (NO_ANSWER_CODES.has(String(failure.code ?? ''))) return 'no-answer'
  const status = statusOf(failure)
  if (status !== undefined && GATEWAY_STATUSES.has(status)) return 'gateway'
  if (failure.status !== undefined) return undefined
  if (typeof failure.message === 'string' && TRANSPORT_MESSAGE.test(failure.message)) return 'no-answer'
  return undefined
}

/**
 * An adapter may drop `status` and keep only the text, so the leading status
 * of a message counts when the field is absent.
 * @param {{ status?: number, message?: string }} failure
 * @returns {number | undefined}
 */
function statusOf(failure) {
  if (typeof failure.status === 'number') return failure.status
  const match = /^\s*(\d{3})\b/u.exec(String(failure.message ?? ''))
  return match === null ? undefined : Number(match[1])
}
