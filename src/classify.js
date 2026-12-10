/**
 * Which model-request failures mean the device lost its network, rather than
 * the endpoint answering with a refusal the retry policy should own.
 */

/** Failure codes that only happen when no HTTP answer arrived. */
const NETWORK_FAILURE_CODES = new Set(['TRANSPORT', 'TIMEOUT'])

/**
 * Transport shapes an adapter may report without mapping to a failure code.
 * Applied only when no HTTP status exists, so a 4xx/5xx never matches.
 */
const TRANSPORT_MESSAGE = /fetch failed|socket hang up|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR|network error|timed out/i

/**
 * @param {{ code?: string, status?: number, message?: string } | undefined} failure
 * @returns {boolean} whether the failure is a network or timeout failure
 */
export function isNetworkFailure(failure) {
  if (failure === null || typeof failure !== 'object') return false
  if (NETWORK_FAILURE_CODES.has(String(failure.code ?? ''))) return true
  if (failure.status !== undefined) return false
  return typeof failure.message === 'string' && TRANSPORT_MESSAGE.test(failure.message)
}
