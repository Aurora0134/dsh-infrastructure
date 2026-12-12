/**
 * Host half of this bundle's `network-recovery` module.
 *
 * A model request that fails because no working provider answered is kept
 * waiting inside the agent loop's request recovery instead of ending the turn.
 * The wait is bounded, the network coming back retries the same step at once,
 * and a failure the provider itself explained is left to the retry policy.
 *
 * The module is mounted only while its setting is on, so the setting reaches
 * `apply` as `{ isEnabled, onEnabledChange }` instead of a Loader row config.
 * `settings` on that object is the seam the tests use to shorten windows; the
 * bundle never sets it and the defaults below apply.
 *
 * The wait never depends on configuration: without a probe URL the retry
 * itself is the check, spaced by the same backoff.
 *
 * @module dsh-infrastructure-optimization/modules/network-recovery
 */
import { tryLoadInstalled } from '../../host/installed.js'
import { classifyFailure } from './host/classify.js'
import { hasRoutableInterface, networkEndpoint, probeEndpoint } from './host/probe.js'
import { backoffDelay, createWindowStore, pauseOnce, waitForNetwork } from './host/wait.js'
import { createProjectionUnit } from './host/projection.js'

const sessionApi = tryLoadInstalled('@deepseek-ai/dsh-session')
const zod = tryLoadInstalled('zod')

/** Module name, matching the module directory inside this bundle. */
export const name = 'network-recovery'

const WAITING_RECORD = 'plugin:network-recovery/waiting'
const SETTLED_RECORD = 'plugin:network-recovery/settled'

const DEFAULTS = {
  probeTimeoutMs: 15_000,
  maxOfflineWaitMs: 6 * 60 * 60 * 1_000,
  maxCongestedWaitMs: 15 * 60 * 1_000,
  pollBaseMs: 1_000,
  pollMaxMs: 30_000,
}

/**
 * @param {Record<string, any> | undefined} settings - overrides, tests only
 * @returns {typeof DEFAULTS & { probeUrls: Record<string, string> }} resolved settings
 */
function resolveSettings(settings) {
  const number = (value, fallback) => (Number.isFinite(value) && value > 0 ? Number(value) : fallback)
  const probeUrls = settings?.probeUrls && typeof settings.probeUrls === 'object' ? settings.probeUrls : {}
  return {
    probeUrls,
    probeTimeoutMs: number(settings?.probeTimeoutMs, DEFAULTS.probeTimeoutMs),
    maxOfflineWaitMs: number(settings?.maxOfflineWaitMs, DEFAULTS.maxOfflineWaitMs),
    maxCongestedWaitMs: number(settings?.maxCongestedWaitMs, DEFAULTS.maxCongestedWaitMs),
    pollBaseMs: number(settings?.pollBaseMs, DEFAULTS.pollBaseMs),
    pollMaxMs: number(settings?.pollMaxMs, DEFAULTS.pollMaxMs),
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
 * @param {any} ctx - plugin context
 * @param {ReturnType<typeof resolveSettings>} settings - resolved settings
 * @param {any} payload - the `agent/request-error` payload
 * @param {() => Promise<any>} next - the downstream recovery chain
 * @param {AbortSignal} lifetime - aborted when the module unloads
 * @param {ReturnType<typeof createWindowStore>} windows - per-step wait windows
 */
async function recover(ctx, settings, payload, next, lifetime, windows) {
  const failure = payload?.failure
  const failureClass = classifyFailure(failure)
  if (failureClass === undefined) return next()

  const signal = payload.signal ? AbortSignal.any([payload.signal, lifetime]) : lifetime
  const endpoint = settings.probeUrls[payload.provider] ?? settings.probeUrls.default
  const target = typeof endpoint === 'string' ? networkEndpoint(endpoint) : undefined
  const limits = { maxOfflineWaitMs: settings.maxOfflineWaitMs, maxCongestedWaitMs: settings.maxCongestedWaitMs }
  const agent = payload.agent
  const window = windows.for(`${agent?.id ?? 'unbound'}:${payload.turn}:${payload.step}`)
  const verdict = hasRoutableInterface() ? 'congested' : 'offline'
  window.start(verdict, Date.now())

  const detail = {
    provider: payload.provider,
    turn: payload.turn,
    step: payload.step,
    code: failure?.code,
    verdict,
  }
  const settle = (reason, resumed) => appendRecord(agent, SETTLED_RECORD, { ...detail, reason, resumed })
  // One record per step: the client keeps the line up across retry cycles and
  // the projection clears it on the first answer of the step.
  const announce = (state) => {
    if (window.announced) return
    window.announced = true
    appendRecord(agent, WAITING_RECORD, {
      ...detail,
      at: Date.now(),
      ...(state?.nextProbeAtMs === undefined ? {} : { probeAt: state.nextProbeAtMs }),
      ...(typeof failure?.message === 'string' ? { reason: failure.message } : {}),
    })
  }

  if (window.expired(verdict, Date.now(), limits)) {
    settle('expired', false)
    return next()
  }

  if (target !== undefined) {
    const result = await waitForNetwork({
      initial: verdict,
      window,
      probe: async () => {
        const answer = await probeEndpoint(target, { timeoutMs: settings.probeTimeoutMs, signal })
        if (answer.verdict === 'offline') return hasRoutableInterface() ? 'congested' : 'offline'
        // A gateway that still answers 5xx has not recovered, however reachable it is.
        if (failureClass === 'gateway') {
          return typeof answer.status === 'number' && answer.status < 500 ? 'online' : 'congested'
        }
        return 'online'
      },
      signal,
      hasNetwork: () => hasRoutableInterface(),
      limits,
      pollBaseMs: settings.pollBaseMs,
      pollMaxMs: settings.pollMaxMs,
      onWaiting: announce,
    })
    if (signal.aborted) {
      settle('aborted', false)
      return undefined
    }
    if (!result.resumed) {
      settle(result.reason, false)
      ctx.logger.info('network-recovery: gave up (%s) for provider "%s"', result.reason, payload.provider)
      return next()
    }
    // A gateway probe answers about the gateway, not about the model path, so
    // an "healthy" answer alone must not turn into a tight retry loop: gateway
    // retries pay the same growing backoff the probe-free path pays.
    if (failureClass === 'gateway' && window.lastAttemptAt !== undefined) {
      window.polls += 1
      const remaining = backoffDelay(window.polls, settings.pollBaseMs, settings.pollMaxMs)
        - (Date.now() - window.lastAttemptAt)
      if (remaining > 0) await pauseOnce(remaining, signal, () => hasRoutableInterface())
      if (signal.aborted) {
        settle('aborted', false)
        return undefined
      }
    }
    window.lastAttemptAt = Date.now()
    ctx.logger.info('network-recovery: retrying provider "%s" after %s', payload.provider, failureClass)
    return { kind: 'retry' }
  }

  // No probe URL: the retry itself checks the provider, spaced by the backoff.
  window.polls += 1
  const delayMs = backoffDelay(window.polls, settings.pollBaseMs, settings.pollMaxMs)
  announce({ nextProbeAtMs: Date.now() + delayMs, polls: window.polls })
  const slept = await pauseOnce(delayMs, signal, () => hasRoutableInterface())
  if (signal.aborted) {
    settle('aborted', false)
    return undefined
  }
  if (slept.woke) window.polls = 0
  if (slept.drift) {
    window.reset()
    window.polls = 0
  }
  window.lastAttemptAt = Date.now()
  ctx.logger.info('network-recovery: retrying provider "%s" after %d ms (%s)', payload.provider, delayMs, failureClass)
  return { kind: 'retry' }
}

/**
 * @param {any} ctx - plugin context
 * @param {{ isEnabled?: () => boolean, onEnabledChange?: (listener: (enabled: boolean) => void) => (() => void), settings?: Record<string, any> }} [feature] - the bundle's switch
 * @returns {void}
 */
export function apply(ctx, feature) {
  const settings = resolveSettings(feature?.settings)
  const lifetime = new AbortController()
  const active = new Set()
  const windows = createWindowStore()
  const idleLimitMs = Math.max(settings.maxOfflineWaitMs, settings.maxCongestedWaitMs) + 60 * 60 * 1_000

  // Prepended: an outage must be seen before the retry policy spends its
  // bounded attempts on a device that has no network to spend them on.
  ctx.on('agent/request-error', (payload, next) => {
    windows.sweep(idleLimitMs)
    const task = recover(ctx, settings, payload, next, lifetime.signal, windows)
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
    lifetime.abort(new Error('network-recovery disposed'))
    await Promise.allSettled([...active])
  }, 'network-recovery: abort and drain waits')
}
