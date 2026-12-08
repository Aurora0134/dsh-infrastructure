/**
 * 子代理可选模型即时生效：本 bundle 的 `subagent-allowlist-live` 模块。
 *
 * 宿主把「本会话允许子智能体使用哪些 provider/model」记成一次性授权：在新会话创建
 * 时写入，之后设置怎么改都不再复读。本插件让这条授权跟着设置走——保存设置后，
 * 所有活动会话当场按新表判定，不必新建会话。
 *
 * @module dsh-infrastructure-optimization/modules/subagent-allowlist-live
 */

import { reconcile } from './host/reconcile.js'
import { restoreFold } from './host/projection.js'

/** 模块名，与合并包内的装载 id 一致。 */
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
  const owner = {}
  const memory = { stuck: new WeakMap() }
  const reported = new Set()
  let disposed = false
  let scheduled = null
  let announced = false
  let targets = null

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
    const only = targets
    targets = null
    let result
    try {
      result = reconcile(ctx, { memory, owner, sessions: only === null ? undefined : [...only] })
    } catch (error) {
      reportOnce('crash', 'warn', 'subagent allowlist: reconciliation failed: ' + describe(error))
      return
    }
    if (result.outcome === 'absent') {
      reportOnce('absent', 'info',
        'subagent allowlist: the host registered no model-selection projection, so no conversation was updated.')
      return
    }
    if (result.outcome === 'released') {
      reportOnce('released', 'info',
        'subagent allowlist: the model-selection projection is released, so no conversation was updated.')
      return
    }
    if (result.outcome === 'unsupported') {
      reportOnce('unsupported', 'warn',
        'subagent allowlist: the host projection unit does not match the expected shape; keeping the host behavior.')
      return
    }
    if (result.outcome === 'no-setting') {
      reportOnce('no-setting', 'info',
        'subagent allowlist: found no model-selection setting to follow.')
      return
    }
    if (result.failed > 0) {
      const detail = result.error === undefined ? '' : ': ' + result.error
      reportOnce('failed' + detail, 'warn',
        'subagent allowlist: ' + result.failed + ' conversation(s) refused the policy record' + (detail === '' ? '.' : detail))
    }
    if (result.unreadable > 0) {
      reportOnce('unreadable', 'warn',
        'subagent allowlist: could not read the folded policy of ' + result.unreadable + ' conversation(s).')
    }
    if (result.mismatched > 0) {
      reportOnce('mismatched', 'warn',
        'subagent allowlist: ' + result.mismatched + ' conversation(s) did not fold to the new policy;'
        + ' the projection contract may have changed, and they will not be written again.')
    }
    if (!announced && result.applied > 0) {
      announced = true
      ctx.logger.info('subagent allowlist: ' + result.applied
        + ' open conversation(s) now follow the current model selection.')
    }
  }

  /**
   * 合并同一轮里的多次触发：一次保存只会对一次账。
   * 带上会话时只对这条会话对账，否则全量扫一遍。
   * @param {object} [session] 目标会话
   * @returns {void}
   */
  const schedule = (session) => {
    if (disposed) return
    if (session === undefined) targets = null
    else if (targets !== null) targets.add(session)
    if (scheduled !== null) return
    scheduled = setTimeout(run, 0)
    if (typeof scheduled.unref === 'function') scheduled.unref()
  }

  ctx.on('settings/document-updated', () => schedule())
  ctx.on('agent/created', (payload) => {
    const session = payload === null || payload === undefined || payload.agent === undefined
      ? undefined
      : payload.agent.session
    schedule(session)
  })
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
    restoreFold(registry, owner)
  })
  schedule()
}
