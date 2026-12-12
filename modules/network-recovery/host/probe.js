/**
 * Whether the endpoint behind a failed model request answers at all, and
 * whether the device holds a routable interface while it does not.
 */
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'

const DNS_TIMEOUT_MS = 3_000

/**
 * Whether any non-loopback interface holds a routable address. Link-local
 * addresses appear while a link is still negotiating and do not count.
 * @param {NodeJS.Dict<import('node:os').NetworkInterfaceInfo[]>} [interfaces]
 * @returns {boolean} whether the device has a network
 */
export function hasRoutableInterface(interfaces = networkInterfaces()) {
  return Object.values(interfaces).some((addresses) =>
    (addresses ?? []).some((address) => !address.internal && !isLinkLocal(address.address)))
}

/** @param {string} address */
function isLinkLocal(address) {
  return address.startsWith('169.254.') || /^fe[89ab]/iu.test(address)
}

/**
 * @param {string} baseUrl - a provider base URL
 * @returns {{ origin: string, host: string, port: number } | undefined}
 */
export function networkEndpoint(baseUrl) {
  let url
  try {
    url = new URL(baseUrl)
  } catch {
    return undefined
  }
  const host = url.hostname.replace(/^\[|\]$/gu, '')
  if (!host || (url.protocol !== 'http:' && url.protocol !== 'https:')) return undefined
  return { origin: url.origin, host, port: url.port ? Number(url.port) : url.protocol === 'http:' ? 80 : 443 }
}

/**
 * One HEAD request through the same fetch the model requests use, so the probe
 * takes their route (system proxy, PAC, VPN). Any HTTP answer means online.
 * @param {{ origin: string, host: string, port: number }} endpoint
 * @param {{ timeoutMs?: number, signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<{ verdict: 'online' | 'offline', status?: number, reason?: string }>}
 */
export async function probeEndpoint(endpoint, options = {}) {
  const { timeoutMs = 15_000, signal, fetchImpl } = options
  const fetchFn = fetchImpl ?? globalThis.fetch
  // A cancelled caller needs no verdict; online keeps it out of any wait.
  if (signal?.aborted || typeof fetchFn !== 'function') return { verdict: 'online' }

  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  timer.unref?.()

  try {
    const response = await fetchFn(endpoint.origin, { method: 'HEAD', redirect: 'manual', signal: controller.signal })
    // The status says whether the endpoint is merely up or actually healthy.
    return { verdict: 'online', status: response.status }
  } catch (error) {
    if (signal?.aborted) return { verdict: 'online' }
    if (await endpointAnswered(error, endpoint)) return { verdict: 'online' }
    return { verdict: 'offline', reason: describeProbeError(error, timedOut) }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * A refused connection still proves the device reached the network, but only
 * when the refusing socket is the endpoint's own: a proxy that is not running
 * refuses from its own address, which means the route is down.
 * @param {any} error
 * @param {{ host: string, port: number }} endpoint
 * @returns {Promise<boolean>}
 */
async function endpointAnswered(error, endpoint) {
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    if (current.code === 'ECONNREFUSED') {
      // A connection over several addresses fails as an AggregateError whose
      // own code is ECONNREFUSED while each refused socket sits in `errors`.
      const sockets = Array.isArray(current.errors) && current.errors.length > 0
        ? current.errors.filter((child) => child?.code === 'ECONNREFUSED')
        : [current]
      for (const socket of sockets) {
        if (await isEndpointSocket(socket, endpoint)) return true
      }
      return false
    }
    current = current.cause
  }
  return false
}

/** @param {any} socket @param {{ host: string, port: number }} endpoint */
async function isEndpointSocket(socket, endpoint) {
  if (typeof socket.port === 'number' && socket.port !== endpoint.port) return false
  if (typeof socket.address !== 'string') return true
  if (isIP(endpoint.host)) return socket.address === endpoint.host
  try {
    const resolved = await withTimeout(lookup(endpoint.host, { all: true }), DNS_TIMEOUT_MS)
    return resolved.some((entry) => entry.address === socket.address)
  } catch {
    // A direct connect needs the name to resolve; the refusal came from elsewhere.
    return false
  }
}

/** @param {unknown} error @param {boolean} timedOut */
function describeProbeError(error, timedOut) {
  if (timedOut) return 'timeout'
  for (let current = error, depth = 0; current && depth < 4; depth += 1) {
    const code = current.code
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{1,63}$/u.test(code)) return code
    current = current.cause
  }
  return 'unreachable'
}

/** @param {Promise<any>} pending @param {number} ms */
async function withTimeout(pending, ms) {
  let timer
  const timeout = new Promise((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('dns lookup timed out')), ms)
  })
  try {
    return await Promise.race([pending, timeout])
  } finally {
    clearTimeout(timer)
  }
}
