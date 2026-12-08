/**
 * 把宿主当前的白名单设置对到每一个活动会话上。
 *
 * 判定只看宿主投影为本会话折叠出的路由表：它既是 subagent 工具每次委派时的判定
 * 依据，也与恢复、重放的结果一致。折叠值已经是目标值时一个字节都不写。
 *
 * @module dsh-subagent-allowlist-live/host/reconcile
 */

import { POLICY_EVENT, desiredRoutes, expectedFold, samePolicy } from './policy.js'
import { foldedRoutes, policyRegistration, takeOverFold } from './projection.js'
import { liveConfig } from './settings.js'

/**
 * 取一个可选服务。
 * @param {object} ctx 插件上下文
 * @param {string} name 服务名
 * @returns {object | undefined} 服务实例
 */
function service(ctx, name) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.get !== 'function') return undefined
  return ctx.get(name) ?? undefined
}

/**
 * 一次对账的结算。
 * @param {string} outcome 接管结果
 * @returns {object} 结算记录
 */
function empty(outcome) {
  return { outcome, applied: 0, failed: 0, mismatched: 0, unreadable: 0 }
}

/**
 * 把所有活动会话补到当前设置。
 * @param {object} ctx 插件上下文
 * @returns {{outcome: string, applied: number, failed: number, mismatched: number, unreadable: number, error?: string}} 结算记录
 */
export function reconcile(ctx) {
  const registry = service(ctx, 'sessionProjections')
  const outcome = takeOverFold(registry)
  if (outcome !== 'patched' && outcome !== 'already') return empty(outcome)

  const config = liveConfig(ctx)
  if (config === undefined) return empty('no-setting')
  const desired = desiredRoutes(config)
  if (desired === undefined) return empty('no-setting')
  const expected = expectedFold(desired)

  const registration = policyRegistration(registry)
  const sessions = service(ctx, 'sessions')
  const list = sessions !== null && typeof sessions === 'object' && typeof sessions.list === 'function'
    ? sessions.list()
    : []

  const result = empty(outcome)
  for (const session of Array.isArray(list) ? list : []) {
    if (session === null || typeof session !== 'object') continue
    const folded = foldedRoutes(registry, registration, session)
    if (folded === undefined) {
      // 读不到折叠值就不动这个会话：写入既无法确认是否必要，也无法确认是否生效。
      result.unreadable += 1
      continue
    }
    if (samePolicy(folded, expected)) continue
    try {
      session.append(POLICY_EVENT, { allowedModels: desired.map((route) => ({ ...route })) })
    } catch (error) {
      result.failed += 1
      result.error ??= error instanceof Error ? error.message : String(error)
      continue
    }
    result.applied += 1
    if (!samePolicy(foldedRoutes(registry, registration, session), expected)) result.mismatched += 1
  }
  return result
}
