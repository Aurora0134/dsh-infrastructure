/**
 * How long one model request waits out an outage, and what ends the wait.
 *
 * The window is measured on the wall clock, so a system sleep does not spend
 * it. Offline and congested verdicts keep separate timelines; only a system
 * wake resets them, while the network coming back cuts the current pause short.
 *
 * Two waits share that window:
 * - `waitForNetwork` polls a probe until the endpoint is healthy again, which
 *   costs no model request;
 * - `pauseOnce` sleeps one backoff step and lets the caller retry, which is the
 *   only signal available when no probe URL is configured.
 */

const ONLINE_EDGE_TICK_MS = 1_000

/** A pause that lands this much later than scheduled marks a system wake. */
const SYSTEM_WAKE_GAP_MS = 30_000

/**
 * Backoff before poll number `polls` (1-based), capped at `maxMs`.
 * @param {number} polls - 1 for the first poll of a cycle
 * @param {number} baseMs - first step
 * @param {number} maxMs - ceiling
 * @returns {number} delay in milliseconds
 */
export function backoffDelay(polls, baseMs, maxMs) {
  return Math.min(maxMs, baseMs * 2 ** (polls - 1))
}

/**
 * @param {{ now?: () => number }} [options]
 * @returns {{ start: (verdict: string, at?: number) => void, reset: () => void, expired: (verdict: string, at: number, limits: { maxOfflineWaitMs: number, maxCongestedWaitMs: number }) => boolean }}
 */
export function createWaitWindow(options = {}) {
  const now = options.now ?? Date.now
  const started = new Map()
  return {
    start(verdict, at = now()) {
      if (!started.has(verdict)) started.set(verdict, at)
    },
    reset() {
      started.clear()
    },
    expired(verdict, at, limits) {
      const since = started.get(verdict)
      if (since === undefined) return false
      const limit = verdict === 'congested' ? limits.maxCongestedWaitMs : limits.maxOfflineWaitMs
      return at - since > limit
    },
  }
}

/**
 * One window per turn step, because a pause-and-retry cycle re-enters the same
 * step: without a shared window each retry would start the wait over.
 * @param {{ now?: () => number }} [options]
 */
export function createWindowStore(options = {}) {
  const now = options.now ?? Date.now
  const windows = new Map()
  return {
    /** @param {string} key - one turn step */
    for(key) {
      let entry = windows.get(key)
      if (entry === undefined) {
        entry = { ...createWaitWindow({ now }), touched: now(), announced: false, polls: 0, lastAttemptAt: undefined }
        windows.set(key, entry)
      }
      entry.touched = now()
      return entry
    },
    /** @param {number} maxIdleMs - drop windows nobody came back to */
    sweep(maxIdleMs) {
      const cutoff = now() - maxIdleMs
      for (const [key, entry] of windows) {
        if (entry.touched < cutoff) windows.delete(key)
      }
    },
    size() {
      return windows.size
    },
  }
}

/**
 * Poll until the endpoint is healthy, the window expires or the turn stops.
 * @param {{
 *   initial: 'offline' | 'congested',
 *   probe: () => Promise<'online' | 'offline' | 'congested'>,
 *   signal?: AbortSignal,
 *   hasNetwork?: () => boolean,
 *   window: { start: (verdict: string, at?: number) => void, reset: () => void, expired: (verdict: string, at: number, limits: { maxOfflineWaitMs: number, maxCongestedWaitMs: number }) => boolean },
 *   limits: { maxOfflineWaitMs: number, maxCongestedWaitMs: number },
 *   pollBaseMs: number,
 *   pollMaxMs: number,
 *   now?: () => number,
 *   onWaiting?: (state: { verdict: string, delayMs: number, nextProbeAtMs: number, polls: number }) => void,
 *   onResolved?: (reason: 'online' | 'expired' | 'aborted') => void,
 * }} input
 * @returns {Promise<{ resumed: boolean, reason: 'online' | 'expired' | 'aborted' }>}
 */
export async function waitForNetwork(input) {
  const now = input.now ?? Date.now
  const window = input.window
  const limits = input.limits
  window.start(input.initial, now())
  let polls = 0

  for (;;) {
    if (input.signal?.aborted) {
      input.onResolved?.('aborted')
      return { resumed: false, reason: 'aborted' }
    }

    let verdict
    try {
      verdict = await input.probe()
    } catch {
      verdict = input.initial
    }
    if (input.signal?.aborted) {
      input.onResolved?.('aborted')
      return { resumed: false, reason: 'aborted' }
    }
    if (verdict === 'online') {
      input.onResolved?.('online')
      return { resumed: true, reason: 'online' }
    }

    window.start(verdict, now())
    if (window.expired(verdict, now(), limits)) {
      input.onResolved?.('expired')
      return { resumed: false, reason: 'expired' }
    }

    polls += 1
    const delayMs = backoffDelay(polls, input.pollBaseMs, input.pollMaxMs)
    const startedAt = now()
    input.onWaiting?.({ verdict, delayMs, nextProbeAtMs: startedAt + delayMs, polls })

    const slept = await pauseOnce(delayMs, input.signal, input.hasNetwork)
    if (input.signal?.aborted) {
      input.onResolved?.('aborted')
      return { resumed: false, reason: 'aborted' }
    }
    // The network came back: probe now instead of finishing the backoff.
    if (slept.woke) polls = 0
    // A system wake opens a fresh window; the old one measured a sleeping device.
    if (slept.drift) {
      window.reset()
      polls = 0
    }
  }
}

/**
 * Sleep for `delayMs`, cut short when the device regains a network.
 * @param {number} delayMs
 * @param {AbortSignal | undefined} signal
 * @param {(() => boolean) | undefined} hasNetwork
 * @returns {Promise<{ woke: boolean, drift: boolean }>}
 */
export function pauseOnce(delayMs, signal, hasNetwork) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve({ woke: false, drift: false })
      return
    }
    const startedAt = Date.now()
    let settled = false
    let edgeTimer
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (edgeTimer !== undefined) clearInterval(edgeTimer)
      signal?.removeEventListener('abort', onAbort)
      resolve(result)
    }
    const onAbort = () => finish({ woke: false, drift: false })
    const timer = setTimeout(() => {
      // Timers stop while the system sleeps and the wall clock does not.
      finish({ woke: false, drift: Date.now() - startedAt > delayMs + SYSTEM_WAKE_GAP_MS })
    }, delayMs)
    timer.unref?.()

    if (hasNetwork) {
      let hadNetwork = hasNetwork()
      edgeTimer = setInterval(() => {
        const has = hasNetwork()
        const returned = has && !hadNetwork
        hadNetwork = has
        if (returned) finish({ woke: true, drift: false })
      }, ONLINE_EDGE_TICK_MS)
      edgeTimer.unref?.()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
