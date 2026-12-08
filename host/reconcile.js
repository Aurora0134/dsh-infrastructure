/**
 * 一次对账：把宿主当前的白名单设置推到每一个活动会话。
 *
 * 幂等：会话日志里最后一条授权记录已经等于目标值时不再追加，因此重复触发
 * （新建会话、设置保存、插件重载后的补扫）都不会堆积事件。
 *
 * @module dsh-subagent-allowlist-live/host/reconcile
 */

import { POLICY_EVENT, desiredRoutes, lastRecordedRoutes, sameRoutes } from './policy.js'
import { foldedRoutes, policyRegistration, takeOverFold } from './projection.js'
import { liveConfig } from './settings.js'

/**
 * 取宿主服务，缺失时返回 undefined。
 * @param {object} ctx 插件上下文
 * @param {string} name 服务名
 * @returns {object | undefined} 服务实例
 */
function service(ctx, name) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.get !== 'function') return undefined
  try {
    return ctx.get(name) ?? undefined
  } catch {
    return undefined
  }
}

/**
 * 列出全部活动会话。
 * @param {object} ctx 插件上下文
 * @returns {object[]} 活动会话
 */
function liveSessions(ctx) {
  const sessions = service(ctx, 'sessions')
  if (sessions === undefined || typeof sessions.list !== 'function') return []
  const list = sessions.list()
  return Array.isArray(list) ? list : []
}

/**
 * 跑一次对账。
 * @param {object} ctx 插件上下文
 * @returns {{outcome: string, applied: number, failed: number, mismatched: number, error?: string}} 本次结果
 */
export function reconcile(ctx) {
  const registry = service(ctx, 'sessionProjections')
  const outcome = takeOverFold(registry)
  if (outcome === 'absent') return { outcome, applied: 0, failed: 0, mismatched: 0 }
  if (outcome === 'unsupported') return { outcome, applied: 0, failed: 0, mismatched: 0 }

  const config = liveConfig(ctx)
  const desired = config === undefined ? undefined : desiredRoutes(config)
  if (desired === undefined) return { outcome: 'no-setting', applied: 0, failed: 0, mismatched: 0 }

  const registration = policyRegistration(registry)
  let applied = 0
  let failed = 0
  let mismatched = 0
  let firstError

  for (const session of liveSessions(ctx)) {
    try {
      const recorded = lastRecordedRoutes(session)
      if (sameRoutes(recorded, desired)) continue
      session.append(POLICY_EVENT, { allowedModels: desired.map((route) => ({ ...route })) })
      applied += 1
      const folded = foldedRoutes(registration, session)
      if (!sameRoutes(folded, desired)) mismatched += 1
    } catch (error) {
      failed += 1
      firstError = firstError ?? (error instanceof Error ? error.message : String(error))
    }
  }

  return { outcome, applied, failed, mismatched, ...(firstError === undefined ? {} : { error: firstError }) }
}
