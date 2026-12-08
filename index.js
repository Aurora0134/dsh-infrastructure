/**
 * dsh-subagent-allowlist-live
 *
 * 宿主把「本会话允许子智能体使用哪些 provider/model」记成一次性授权：在新会话创建
 * 时写入，之后设置怎么改都不再复读。本插件让这条授权跟着设置走——保存设置后，
 * 所有活动会话当场按新表判定，不必新建会话。
 *
 * @module dsh-subagent-allowlist-live
 */

import { reconcile } from './host/reconcile.js'
import { restoreFold } from './host/projection.js'

/** 插件名，与装载项 id 一致。 */
export const name = 'subagent-allowlist-live'

/** 缺这两个服务就没有可写的地方，等它们就绪再开始。 */
export const inject = ['sessions', 'sessionProjections']

/**
 * 把异常收成一行日志文本。
 * @param {unknown} error 抛出的值
 * @returns {string} 描述
 */
function describe(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

/**
 * 挂到宿主上：保存设置或创建代理后对一次账。
 * @param {object} ctx 插件上下文
 * @returns {void}
 */
export function apply(ctx) {
  let disposed = false
  let scheduled = null
  let announced = false
  const reported = new Set()

  /**
   * 同一类问题只说明一次，避免每个会话都刷一条。
   * @param {string} key 去重键
   * @param {'info' | 'warn'} level 日志级别
   * @param {string} message 文本
   * @returns {void}
   */
  const reportOnce = (key, level, message) => {
    if (reported.has(key)) return
    reported.add(key)
    ctx.logger[level](message)
  }

  /**
   * 跑一次对账并把结果折算成日志。
   * @returns {void}
   */
  const run = () => {
    scheduled = null
    if (disposed) return
    let result
    try {
      result = reconcile(ctx)
    } catch (error) {
      reportOnce('crash', 'warn', 'subagent allowlist: reconciliation failed: ' + describe(error))
      return
    }
    if (result.outcome === 'absent' || result.outcome === 'released') {
      reportOnce(result.outcome, 'info',
        'subagent allowlist: the host holds no live policy projection, so no conversation was updated.')
      return
    }
    if (result.outcome === 'unsupported') {
      reportOnce('unsupported', 'warn',
        'subagent allowlist: the host projection unit does not match the expected shape; keeping the host behavior.')
      return
    }
    if (result.outcome === 'no-setting') return
    if (result.failed > 0) {
      reportOnce('failed', 'warn',
        'subagent allowlist: ' + result.failed + ' conversation(s) refused the policy record'
        + (result.error === undefined ? '.' : ': ' + result.error))
    }
    if (result.unreadable > 0) {
      reportOnce('unreadable', 'warn',
        'subagent allowlist: could not read the folded policy of ' + result.unreadable + ' conversation(s).')
    }
    if (result.mismatched > 0) {
      reportOnce('mismatched', 'warn',
        'subagent allowlist: ' + result.mismatched + ' conversation(s) did not fold to the new policy;'
        + ' the projection contract may have changed.')
    }
    if (!announced && result.applied > 0) {
      announced = true
      ctx.logger.info('subagent allowlist: ' + result.applied
        + ' open conversation(s) now follow the current model selection.')
    }
  }

  /**
   * 合并同一轮里的多次触发：一次保存只会对一次账。
   * @returns {void}
   */
  const schedule = () => {
    if (disposed || scheduled !== null) return
    scheduled = setTimeout(run, 0)
    if (typeof scheduled.unref === 'function') scheduled.unref()
  }

  ctx.on('settings/document-updated', () => schedule())
  ctx.on('agent/created', () => schedule())
  ctx.effect(() => () => {
    disposed = true
    if (scheduled !== null) {
      clearTimeout(scheduled)
      scheduled = null
    }
    // 插件停用后宿主回到自己的折叠规则；已经折叠出来的状态要等重放才回退。
    let registry
    try {
      registry = ctx.get('sessionProjections')
    } catch {
      registry = undefined
    }
    restoreFold(registry)
  })
  schedule()
}
