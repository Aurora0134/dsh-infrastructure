/**
 * 白名单的规范化、目标值推导与比较。
 *
 * 本模块不碰宿主内部结构：它只回答「这个会话现在应该允许哪些
 * provider/model」，以及「会话日志里最后记录的是哪一份」。
 *
 * @module dsh-subagent-allowlist-live/host/policy
 */

/** 宿主记录授权路由的会话事件类型，由 dsh-tool-subagent 定义并折叠。 */
export const POLICY_EVENT = 'subagent/model-selection-policy'

/** 该事件在宿主投影表里的键。 */
export const POLICY_KEY = 'subagentModelSelectionPolicy'

/**
 * 表示「一条都不允许」的哨兵路由。
 *
 * 投影的事件载荷要求至少一条路由：空数组会让没有安装本插件的进程在折叠
 * 同一条日志时报错，因此关闭模型选择时改写一条不可能被任何适配器命中的
 * 路由，而不是空表。
 */
export const DENIED_ROUTE = Object.freeze({ provider: 'none', model: 'none' })

/**
 * 把任意输入收成去重后的精确路由表。
 * @param {unknown} input 候选路由表
 * @returns {{provider: string, model: string}[]} 合法路由，保持首次出现顺序
 */
export function normalizeRoutes(input) {
  if (!Array.isArray(input)) return []
  const seen = new Set()
  const routes = []
  for (const candidate of input) {
    if (typeof candidate !== 'object' || candidate === null) continue
    const { provider, model } = candidate
    if (typeof provider !== 'string' || typeof model !== 'string') continue
    if (provider === '' || model === '') continue
    const key = provider + '\u0000' + model
    if (seen.has(key)) continue
    seen.add(key)
    routes.push({ provider, model })
  }
  return routes
}

/**
 * 由宿主当前设置推导本会话应当记录的授权路由。
 * @param {{enabled?: unknown, allowedModels?: unknown} | undefined} config 设置来源
 * @returns {{provider: string, model: string}[] | undefined} 目标路由；undefined 表示本插件不介入
 */
export function desiredRoutes(config) {
  if (config === undefined) return undefined
  const routes = normalizeRoutes(config.allowedModels)
  if (config.enabled !== true || routes.length === 0) return [{ ...DENIED_ROUTE }]
  return routes
}

/**
 * 两张路由表是否等价（顺序无关）。
 * @param {{provider: string, model: string}[] | undefined} left 一侧
 * @param {{provider: string, model: string}[] | undefined} right 另一侧
 * @returns {boolean} 是否等价
 */
export function sameRoutes(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false
  if (left.length !== right.length) return false
  const keys = new Set(left.map((route) => route.provider + '\u0000' + route.model))
  if (keys.size !== right.length) return false
  return right.every((route) => keys.has(route.provider + '\u0000' + route.model))
}

/**
 * 读出会话日志里最后一条授权记录。
 * @param {object} session 活动会话
 * @returns {{provider: string, model: string}[] | undefined} 最后记录的路由；没有记录时 undefined
 */
export function lastRecordedRoutes(session) {
  const first = Number(session.firstLiveSeq ?? 0)
  const end = Number(session.seq) - 1
  for (let seq = end; seq >= first; seq--) {
    const event = session.eventAt(seq)
    if (event === undefined) break
    if (event.type === POLICY_EVENT) return normalizeRoutes(event.data === undefined ? undefined : event.data.allowedModels)
  }
  return undefined
}
