/**
 * 把宿主当前的白名单设置对到活动会话上。
 *
 * 判定只看宿主投影为本会话折叠出的路由表：它既是 subagent 工具每次委派时的判定
 * 依据，也与恢复、重放的结果一致。折叠值已经是目标值时一个字节都不写。
 *
 * @module dsh-infrastructure-optimization/modules/subagent-allowlist-live/host/reconcile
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
  return { outcome, applied: 0, failed: 0, mismatched: 0, unreadable: 0, stuck: 0 }
}

/**
 * 父会话先于子会话：子会话的授权在宿主里由父会话继承而来，
 * 先补齐父会话可以缩短两者不一致的窗口。
 * @param {object} session 会话
 * @returns {number} 排序权重
 */
function rank(session) {
  const header = session === null || typeof session !== 'object' ? undefined : session.header
  return header !== undefined && header !== null && header.origin === 'subagent' ? 1 : 0
}

/**
 * 把活动会话补到当前设置。
 * @param {object} ctx 插件上下文
 * @param {{memory?: {stuck: WeakMap}, owner?: unknown, sessions?: object[]}} [options] 选项：跨轮记忆、接管属主、限定会话
 * @returns {{outcome: string, applied: number, failed: number, mismatched: number, unreadable: number, stuck: number, error?: string}} 结算记录
 */
export function reconcile(ctx, options = {}) {
  const memory = options.memory ?? { stuck: new WeakMap() }
  const registry = service(ctx, 'sessionProjections')
  const outcome = takeOverFold(registry, options.owner)
  if (outcome !== 'patched' && outcome !== 'already' && outcome !== 'shared') return empty(outcome)

  const config = liveConfig(ctx)
  if (config === undefined) return empty('no-setting')
  const desired = desiredRoutes(config)
  if (desired === undefined) return empty('no-setting')
  const expected = expectedFold(desired)

  const registration = policyRegistration(registry)
  const sessions = service(ctx, 'sessions')
  const list = Array.isArray(options.sessions)
    ? options.sessions
    : (sessions !== null && typeof sessions === 'object' && typeof sessions.list === 'function' ? sessions.list() : [])

  const result = empty(outcome)
  for (const session of (Array.isArray(list) ? [...list] : []).sort((a, b) => rank(a) - rank(b))) {
    if (session === null || typeof session !== 'object') continue
    // 追加过但折叠没跟上：本会话不再重复写，等设置变了再说。
    const stuck = memory.stuck.get(session)
    if (stuck !== undefined && samePolicy(stuck, expected)) {
      result.stuck += 1
      continue
    }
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
    if (samePolicy(foldedRoutes(registry, registration, session), expected)) {
      memory.stuck.delete(session)
    } else {
      result.mismatched += 1
      memory.stuck.set(session, expected)
    }
  }
  return result
}
