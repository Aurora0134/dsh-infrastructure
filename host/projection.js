/**
 * 接管宿主投影单元的折叠规则。
 *
 * 宿主把「本会话授权的子级路由」折叠成一个投影单元，规则是首条授权事件获胜：
 * 之后再写授权事件对状态零影响。这正是设置改动只对新会话生效的机制来源。
 *
 * 本模块把那个单元的折叠函数换成「最后一条授权事件获胜」，于是追加授权事件
 * 就能让活动会话当场变更授权范围。折叠仍然是日志的纯函数：重放同一条日志得到
 * 同一个结果，与内存里的临时状态无关。
 *
 * @module dsh-subagent-allowlist-live/host/projection
 */

import { POLICY_EVENT, POLICY_KEY, normalizeRoutes } from './policy.js'

/**
 * 标记「这个单元已被本插件接管」的稳定符号。
 * 用 Symbol.for 而非模块内 symbol：宿主重载后新建的单元对象不会带着旧标记，
 * 而同一进程内重复接管需要能识别出来。
 */
const TAKEN_OVER = Symbol.for('dsh-subagent-allowlist-live.taken-over')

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
 * 最后一条授权事件获胜的折叠：其余事件原样返回同一引用，不产生下游工作。
 * @param {unknown} previous 已折叠到的状态
 * @param {object} event 一条已提交的会话事件
 * @returns {unknown} 下一个状态
 */
export function lastPolicyWins(previous, event) {
  if (event === null || typeof event !== 'object' || event.type !== POLICY_EVENT) return previous
  const routes = normalizeRoutes(event.data === undefined ? undefined : event.data.allowedModels)
  return routes.length === 0 ? null : routes
}

/**
 * 把宿主单元的折叠函数换成 {@link lastPolicyWins}。
 * @param {object | undefined} registry 宿主投影注册表
 * @returns {'patched' | 'already' | 'absent' | 'unsupported'} 接管结果
 */
export function takeOverFold(registry) {
  const registration = policyRegistration(registry)
  if (registration === undefined) return 'absent'
  const definition = registration.def
  if (definition === null || typeof definition !== 'object') return 'unsupported'
  if (definition[TAKEN_OVER] === true) return 'already'
  if (typeof definition.apply !== 'function') return 'unsupported'
  definition.apply = lastPolicyWins
  Object.defineProperty(definition, TAKEN_OVER, { value: true, configurable: true })
  return 'patched'
}

/**
 * 读出宿主投影当前为本会话折叠出的路由表，用于追加后的自检。
 * @param {object | undefined} registration 登记项
 * @param {object} session 活动会话
 * @returns {{provider: string, model: string}[] | undefined} 折叠值；无法读取时 undefined
 */
export function foldedRoutes(registration, session) {
  if (registration === undefined || registration === null) return undefined
  const cells = registration.cells
  if (!(cells instanceof WeakMap)) return undefined
  const cell = cells.get(session)
  if (cell === undefined || cell === null) return undefined
  return Array.isArray(cell.state) ? normalizeRoutes(cell.state) : undefined
}
