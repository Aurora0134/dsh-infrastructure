/**
 * The wait as the client sees it: one session projection value, published only
 * while a request is waiting for the network.
 *
 * The wait lives in this process's memory and no client channel reads host
 * memory, so the host folds the plugin records it already writes into a
 * projection unit and hands the client a finished value. Records are ignorable
 * and never enter the model-visible surface.
 */

/** Projection key read by the client half. */
export const PROJECTION_KEY = 'network-recovery'

const WAITING_RECORD = 'plugin:network-recovery/waiting'
const SETTLED_RECORD = 'plugin:network-recovery/settled'

/**
 * @param {any} zod - the host's zod instance
 * @returns {any} a projection unit for `sessionProjections.register`
 */
export function createProjectionUnit(zod) {
  const stateSchema = zod.object({
    provider: zod.string().optional(),
    probeAt: zod.number().optional(),
    reason: zod.string().optional(),
  }).nullable()

  const viewSchema = zod.object({
    status: zod.union([zod.literal('waiting'), zod.literal('probing')]),
    probeAt: zod.number().optional(),
    reason: zod.string().optional(),
  }).nullable()

  // The drive compares consecutive views with Object.is, so one state must
  // always produce the same object.
  const views = new WeakMap()

  return {
    key: PROJECTION_KEY,
    stateVersion: 1,
    stateSchema,
    init: () => null,
    apply: (state, event) => {
      if (event.type === WAITING_RECORD) {
        const data = event.data ?? {}
        return {
          ...(typeof data.provider === 'string' ? { provider: data.provider } : {}),
          ...(typeof data.probeAt === 'number' ? { probeAt: data.probeAt } : {}),
          ...(typeof data.reason === 'string' ? { reason: data.reason } : {}),
        }
      }
      // A settled wait, an answer, or a step that ended leaves nothing to show.
      if (event.type === SETTLED_RECORD) return null
      if (event.type === 'turn/end' || event.type === 'step/end' || event.type === 'assistant/message') return null
      return state
    },
    wire: {
      viewSchema,
      view: (state) => {
        if (state === null) return null
        const cached = views.get(state)
        if (cached !== undefined) return cached
        const value = {
          status: 'waiting',
          ...(state.probeAt === undefined ? {} : { probeAt: state.probeAt }),
          ...(state.reason === undefined ? {} : { reason: state.reason }),
        }
        views.set(state, value)
        return value
      },
      summary: false,
    },
  }
}
