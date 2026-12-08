/**
 * 接管宿主投影单元的折叠规则。
 *
 * 宿主把「本会话授权的子级路由」折叠成一个投影单元，规则是首条授权事件获胜：
 * 之后再写授权事件对状态零影响。这正是设置改动只对新会话生效的机制来源。
 *
 * 本模块把那个单元的折叠函数换成「最后一条授权事件获胜」，于是追加授权事件就能
 * 让活动会话当场变更授权范围。折叠仍然是日志的纯函数：重放同一条日志得到同一个
 * 结果，与内存里的临时状态无关。插件卸载时把原折叠还回去。
 *
 * @module dsh-infrastructure-optimization/modules/subagent-allowlist-live/host/projection
 */

import { POLICY_EVENT, POLICY_KEY, isDenied } from './policy.js'

/**
 * 标记「这个单元被谁接管」的稳定符号。用 Symbol.for 而非模块内 symbol：
 * 宿主重载后新建的单元对象不会带着旧标记，而同一进程内的重复接管要能识别出来。
 */
const TAKEN_OVER = Symbol.for('dsh-subagent-allowlist-live.taken-over')

/** 接管前的原折叠函数，卸载时用它还原。 */
const ORIGINAL_APPLY = Symbol.for('dsh-subagent-allowlist-live.original-apply')

/** 没指定属主时的默认令牌。 */
const DEFAULT_OWNER = Symbol.for('dsh-subagent-allowlist-live.default-owner')

/**
 * 取宿主投影表里登记本键的单元。
 * @param {object | undefined} registry 宿主投影注册表
 * @returns {object | undefined} 登记项
 */
export function policyRegistration(registry) {
  if (registry === null || typeof registry !== 'object') return undefined
  const registrations = registry.registrations
  if (!(registrations instanceof Map)) return undefined
  return registrations.get(POLICY_KEY)
}

/**
 * 按宿主自己的口径校验一份授权路由表：非空、字段恰好两个、无重复。
 * 与宿主折叠同口径，避免把一条本该被拒的记录解释成别的授权状态。
 * @param {unknown} payload 事件里的 allowedModels
 * @returns {{provider: string, model: string}[] | undefined} 合法路由；不合法返回 undefined
 */
function exactRoutes(payload) {
  if (!Array.isArray(payload) || payload.length === 0) return undefined
  const seen = new Set()
  const routes = []
  for (const candidate of payload) {
    if (candidate === null || typeof candidate !== 'object') return undefined
    const keys = Object.keys(candidate)
    if (keys.length !== 2 || !keys.includes('provider') || !keys.includes('model')) return undefined
    const { provider, model } = candidate
    if (typeof provider !== 'string' || provider === '') return undefined
    if (typeof model !== 'string' || model === '') return undefined
    const key = provider + '\u0000' + model
    if (seen.has(key)) return undefined
    seen.add(key)
    routes.push({ provider, model })
  }
  return routes
}

/**
 * 最后一条授权事件获胜的折叠：其余事件原样返回同一引用，不产生下游工作。
 * @param {unknown} previous 已折叠到的状态
 * @param {object} event 一条已提交的会话事件
 * @returns {unknown} 下一个状态
 */
export function lastPolicyWins(previous, event) {
  if (event === null || typeof event !== 'object' || event.type !== POLICY_EVENT) return previous
  const data = event.data === null || event.data === undefined ? undefined : event.data
  const routes = exactRoutes(data === undefined ? undefined : data.allowedModels)
  // 载荷不合法时保持原状：伪造出一条授权比维持现状更糟。
  if (routes === undefined) return previous
  return isDenied(routes) ? null : routes
}

/**
 * 把宿主单元的折叠函数换成 {@link lastPolicyWins}。
 * @param {object | undefined} registry 宿主投影注册表
 * @param {unknown} owner 本次接管的属主令牌
 * @returns {'patched' | 'already' | 'shared' | 'absent' | 'released' | 'unsupported'} 接管结果
 */
export function takeOverFold(registry, owner = DEFAULT_OWNER) {
  const registration = policyRegistration(registry)
  if (registration === undefined) return 'absent'
  if (registration.refs === 0) return 'released'
  const definition = registration.def
  if (definition === null || typeof definition !== 'object') return 'unsupported'
  const marker = definition[TAKEN_OVER]
  if (marker !== undefined) {
    if (marker !== owner) return 'shared'
    // 属主还是自己：折叠没被别人换掉就不必重打。
    if (definition.apply === lastPolicyWins) return 'already'
  }
  if (typeof definition.apply !== 'function') return 'unsupported'
  try {
    if (!(ORIGINAL_APPLY in definition)) {
      Object.defineProperty(definition, ORIGINAL_APPLY, {
        value: definition.apply,
        configurable: true,
        writable: true,
      })
    }
    definition.apply = lastPolicyWins
    Object.defineProperty(definition, TAKEN_OVER, { value: owner, configurable: true })
  } catch {
    // 冻结的定义对象挂不上标记：保持宿主原行为比强行改写更安全。
    return 'unsupported'
  }
  return 'patched'
}

/**
 * 把原折叠还回宿主单元：只有当初接管它的属主才能还原。
 * @param {object | undefined} registry 宿主投影注册表
 * @param {unknown} owner 本次接管的属主令牌
 * @returns {boolean} 是否确实还原了
 */
export function restoreFold(registry, owner = DEFAULT_OWNER) {
  const registration = policyRegistration(registry)
  const definition = registration === undefined ? undefined : registration.def
  if (definition === null || typeof definition !== 'object') return false
  const marker = definition[TAKEN_OVER]
  const original = definition[ORIGINAL_APPLY]
  if (marker !== owner || typeof original !== 'function') return false
  definition.apply = original
  Reflect.deleteProperty(definition, TAKEN_OVER)
  Reflect.deleteProperty(definition, ORIGINAL_APPLY)
  return true
}

/**
 * 读出宿主投影当前为本会话折叠出的路由表。
 * 交给宿主的 cellFor 推进单元，而不是直接读可能落后的缓存状态。
 * @param {object | undefined} registry 宿主投影注册表
 * @param {object | undefined} registration 登记项
 * @param {object} session 活动会话
 * @returns {{provider: string, model: string}[] | null | undefined} 折叠值；null 表示没有授权记录，undefined 表示读不到
 */
export function foldedRoutes(registry, registration, session) {
  if (registration === undefined || registration === null) return undefined
  let cell
  if (registry !== null && typeof registry === 'object' && typeof registry.cellFor === 'function') {
    try {
      cell = registry.cellFor(registration, session)
    } catch {
      return undefined
    }
  } else {
    const cells = registration.cells
    if (!(cells instanceof WeakMap)) return undefined
    cell = cells.get(session)
  }
  if (cell === undefined || cell === null) return undefined
  return Array.isArray(cell.state) ? cell.state.map((route) => ({ provider: route.provider, model: route.model })) : null
}
