import { loadInstalled } from './host/installed.js'
import * as creator from './modules/creator-overlay/index.js'
import * as team from './modules/team-slot-reclaim/index.js'
import * as subagent from './modules/subagent-model-switch/index.js'
import * as compaction from './modules/idle-model-switch/index.js'
import * as rollback from './modules/session-rollback/index.js'
import * as allowlist from './modules/subagent-allowlist-live/index.js'
import * as recovery from './modules/network-recovery/index.js'

const Schema = loadInstalled('@deepseek-ai/schemastery')
const enabledByDefault = () => Schema.boolean().default(true).volatile()

export const name = 'dsh-infrastructure'
export const Config = Schema.object({
  creatorOverlay: enabledByDefault(),
  subagentModelSwitching: enabledByDefault(),
  directCommands: enabledByDefault(),
  idleCompactionModel: enabledByDefault(),
  teamMemberRemoval: enabledByDefault(),
  sessionRollback: enabledByDefault(),
  subagentAllowlistLive: enabledByDefault(),
  networkRecovery: enabledByDefault(),
})

/** Keep a feature fiber for as long as its own field is enabled. */
function mountWhileEnabled(ctx, feature, options) {
  const stop = () => {
    const previous = active
    active = undefined
    return previous?.dispose()
  }
  let active
  let tail = Promise.resolve()
  let disposed = false
  ctx.effect(() => {
    const unsubscribe = options.onEnabledChange((enabled) => {
      tail = tail.then(async () => {
        if (disposed || enabled !== options.isEnabled()) return
        if (!enabled) {
          await stop()
        } else if (active === undefined) {
          active = ctx.plugin(feature, options)
          try {
            await active
          } catch (error) {
            await stop()
            throw error
          }
        }
      }).catch(error => ctx.logger.error(error))
    })
    return async () => {
      disposed = true
      unsubscribe()
      await tail
      await stop()
    }
  }, feature.name)
}

export function apply(ctx, config) {
  const watchers = new Map()
  function options(field) {
    const isEnabled = () => config[field].get() === true
    return {
      isEnabled,
      onEnabledChange(callback) {
        let set = watchers.get(field)
        if (set === undefined) watchers.set(field, set = new Set())
        let last = isEnabled()
        const sync = () => {
          const enabled = isEnabled()
          if (enabled === last) return
          last = enabled
          callback(enabled)
        }
        callback(last)
        set.add(sync)
        return () => set.delete(sync)
      },
    }
  }

  ctx.on('loader/volatile-update', paths => {
    for (const [field] of paths) {
      for (const sync of watchers.get(field) ?? []) {
        try { sync() } catch (error) { ctx.logger.error(error) }
      }
    }
  })
  ctx.inject(['settings'], settingsCtx => {
    settingsCtx.effect(() => settingsCtx.settings.configure({ auto: false }, ctx.fiber))
  })

  ctx.plugin(creator, options('creatorOverlay'))
  ctx.plugin(team, options('teamMemberRemoval'))
  mountWhileEnabled(ctx, subagent, options('subagentModelSwitching'))
  mountWhileEnabled(ctx, compaction, options('idleCompactionModel'))
  mountWhileEnabled(ctx, rollback, options('sessionRollback'))
  mountWhileEnabled(ctx, allowlist, options('subagentAllowlistLive'))
  mountWhileEnabled(ctx, recovery, options('networkRecovery'))
  ctx.provide('dshInfrastructureShellOptions', options('directCommands'))
}
