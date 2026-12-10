/**
 * Host half of the dsh-network-recovery bundle.
 *
 * A model request that fails because the device lost its network is kept
 * waiting inside the agent loop's request recovery instead of ending the turn.
 * The wait is bounded, the network coming back retries the same step at once,
 * and a failure the endpoint itself answered is left to the retry policy.
 */
import { tryLoadInstalled } from './src/installed.js'
import { isNetworkFailure } from './src/classify.js'
import { hasRoutableInterface, networkEndpoint, probeEndpoint } from './src/probe.js'
import { waitForNetwork } from './src/wait.js'
import { createProjectionUnit } from './src/projection.js'

const Schema = tryLoadInstalled('@deepseek-ai/schemastery')
const sessionApi = tryLoadInstalled('@deepseek-ai/dsh-session')
const zod = tryLoadInstalled('zod')

export const name = 'dsh-network-recovery'

const DEFAULTS = {
  probeTimeoutMs: 15_000,
  maxOfflineWaitMs: 6 * 60 * 60 * 1_000,
  maxCongestedWaitMs: 15 * 60 * 1_000,
  pollBaseMs: 1_000,
  pollMaxMs: 30_000,
}

/** Undefined outside the desktop installation, where no schema can be resolved. */
export const Config = Schema === undefined ? undefined : Schema.object({
  enabled: Schema.boolean().default(true),
  probeUrls: Schema.dict(Schema.string()).default({}),
  probeTimeoutMs: Schema.number().default(DEFAULTS.probeTimeoutMs),
  maxOfflineWaitMs: Schema.number().default(DEFAULTS.maxOfflineWaitMs),
  maxCongestedWaitMs: Schema.number().default(DEFAULTS.maxCongestedWaitMs),
  pollBaseMs: Schema.number().default(DEFAULTS.pollBaseMs),
  pollMaxMs: Schema.number().default(DEFAULTS.pollMaxMs),
})

/**
 * @param {Record<string, any>} config - resolved plugin configuration
 */
function resolveSettings(config) {
  const number = (value, fallback) => (Number.isFinite(value) && value > 0 ? Number(value) : fallback)
  const probeUrls = config?.probeUrls && typeof config.probeUrls === 'object' ? config.probeUrls : {}
  return {
    enabled: config?.enabled !== false,
    probeUrls,
    probeTimeoutMs: number(config?.probeTimeoutMs, DEFAULTS.probeTimeoutMs),
    maxOfflineWaitMs: number(config?.maxOfflineWaitMs, DEFAULTS.maxOfflineWaitMs),
    maxCongestedWaitMs: number(config?.maxCongestedWaitMs, DEFAULTS.maxCongestedWaitMs),
    pollBaseMs: number(config?.pollBaseMs, DEFAULTS.pollBaseMs),
    pollMaxMs: number(config?.pollMaxMs, DEFAULTS.pollMaxMs),
  }
}

/**
 * @param {any} agent - the agent whose session receives the record
 * @param {string} type - a `plugin:` record name
 * @param {Record<string, unknown>} data - JSON payload
 */
function appendRecord(agent, type, data) {
  try {
    const session = agent?.session
    if (session && sessionApi) sessionApi.appendPluginRecord(session, type, data)
  } catch {
    // Observability only: a rejected record must not change how the wait ends.
  }
}

/**
 * @param {any} probe - endpoint probe, or undefined when no URL is configured
 * @returns {Promise<'online' | 'offline' | 'congested'>}
 */
async function classify(probe) {
  if (probe === undefined) return hasRoutableInterface() ? 'online' : 'offline'
  const { verdict } = await probe()
  if (verdict === 'online') return 'online'
  // The device holds a routable interface yet the endpoint does not answer:
  // the route is congested rather than absent, so the wait stays short.
  return hasRoutableInterface() ? 'congested' : 'offline'
}

/**
 * @param {any} ctx - plugin context
 * @param {ReturnType<typeof resolveSettings>} settings
 * @param {any} payload - the `agent/request-error` payload
 * @param {() => Promise<any>} next - the downstream recovery chain
 * @param {AbortSignal} lifetime - aborted when the plugin unloads
 */
async function recover(ctx, settings, payload, next, lifetime) {
  const failure = payload?.failure
  if (!settings.enabled || !isNetworkFailure(failure)) return next()

  const signal = payload.signal ? AbortSignal.any([payload.signal, lifetime]) : lifetime
  const endpoint = settings.probeUrls[payload.provider] ?? settings.probeUrls.default
  const target = typeof endpoint === 'string' ? networkEndpoint(endpoint) : undefined
  const probe = target === undefined
    ? undefined
    : () => probeEndpoint(target, { timeoutMs: settings.probeTimeoutMs, signal })

  const first = await classify(probe)
  if (signal.aborted) return undefined
  if (first === 'online') return next()

  const agent = payload.agent
  const detail = {
    provider: payload.provider,
    turn: payload.turn,
    step: payload.step,
    code: failure?.code,
    verdict: first,
  }
  const startedAt = Date.now()
  let announced = false
  const result = await waitForNetwork({
    initial: first,
    probe: () => classify(probe),
    signal,
    hasNetwork: () => hasRoutableInterface(),
    limits: { maxOfflineWaitMs: settings.maxOfflineWaitMs, maxCongestedWaitMs: settings.maxCongestedWaitMs },
    pollBaseMs: settings.pollBaseMs,
    pollMaxMs: settings.pollMaxMs,
    onWaiting: (state) => {
      ctx.logger.debug('network-recovery: waiting for the network (%o)', state)
      // One record per wait: the client flips to the reconnecting copy at
      // `probeAt` on its own clock, so later probes need no record.
      if (announced) return
      announced = true
      appendRecord(agent, 'plugin:network-recovery/waiting', {
        ...detail,
        at: startedAt,
        probeAt: state.nextProbeAtMs,
        reason: typeof failure?.message === 'string' ? failure.message : undefined,
      })
    },
  })

  const waitedMs = Date.now() - startedAt
  appendRecord(agent, 'plugin:network-recovery/settled', {
    ...detail,
    resumed: result.resumed,
    reason: result.reason,
    waitedMs,
  })
  ctx.logger.info('network-recovery: %s after %d ms for provider "%s"',
    result.resumed ? 'retrying' : `gave up (${result.reason})`, waitedMs, payload.provider)

  if (signal.aborted) return undefined
  return result.resumed ? { kind: 'retry' } : next()
}

/**
 * @param {any} ctx - plugin context
 * @param {Record<string, any>} [config] - resolved plugin configuration
 */
export function apply(ctx, config = {}) {
  const settings = resolveSettings(config)
  const lifetime = new AbortController()
  const active = new Set()

  // Prepended: an outage must be seen before the retry policy spends its
  // bounded attempts on a device that has no network to spend them on.
  ctx.on('agent/request-error', (payload, next) => {
    const task = recover(ctx, settings, payload, next, lifetime.signal)
    active.add(task)
    task.finally(() => active.delete(task))
    return task
  }, { prepend: true })

  // The client half reads the wait through this projection; without a schema
  // source it stays host-only and the notice simply never appears.
  if (zod !== undefined && typeof ctx.inject === 'function') {
    ctx.inject(['sessionProjections'], (scoped) => {
      try {
        scoped.sessionProjections.register(createProjectionUnit(zod))
      } catch (error) {
        ctx.logger.warn('network-recovery: the client projection could not be registered: %o', error)
      }
    })
  }

  ctx.effect(() => async () => {
    lifetime.abort(new Error('dsh-network-recovery disposed'))
    await Promise.allSettled([...active])
  }, 'network-recovery: abort and drain waits')
}
