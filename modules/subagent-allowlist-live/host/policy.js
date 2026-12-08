/**
 * 白名单的规范化、目标值推导与比较。
 *
 * 本模块不碰宿主内部结构：它只回答「这个会话现在应该允许哪些 provider/model」，
 * 以及「这个折叠值是否已经等于目标」。
 *
 * @module dsh-infrastructure-optimization/modules/subagent-allowlist-live/host/policy
 */

/** 宿主记录授权路由的会话事件类型，由 dsh-tool-subagent 定义并折叠。 */
export const POLICY_EVENT = 'subagent/model-selection-policy'

/** 该事件在宿主投影表里的键。 */
export const POLICY_KEY = 'subagentModelSelectionPolicy'

/**
 * 表示「收回授权」的哨兵路由。
 *
 * 投影的事件载荷要求至少一条路由：空数组会让没有安装本插件的进程在折叠同一条
 * 日志时报错，因此关闭模型选择时写一条不可能被任何适配器命中的路由。本插件在
 * 折叠时把它解释成「没有授权记录」，与宿主关闭该功能时的语义一致。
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
 * 这组路由是否就是「收回授权」的哨兵。
 * @param {{provider: string, model: string}[]} routes 路由表
 * @returns {boolean} 是否为哨兵
 */
export function isDenied(routes) {
  return Array.isArray(routes)
    && routes.length === 1
    && routes[0].provider === DENIED_ROUTE.provider
    && routes[0].model === DENIED_ROUTE.model
}

/**
 * 由宿主当前设置推导本会话应当记录的授权路由。
 * @param {{enabled?: unknown, allowedModels?: unknown} | undefined} config 设置来源
 * @returns {{provider: string, model: string}[] | undefined} 要写入日志的路由；undefined 表示本插件不介入
 */
export function desiredRoutes(config) {
  if (config === undefined) return undefined
  const routes = normalizeRoutes(config.allowedModels)
  if (config.enabled !== true || routes.length === 0) return [{ ...DENIED_ROUTE }]
  return routes
}

/**
 * 同一个目标在折叠之后应当呈现的值：收回授权折叠成「没有记录」。
 * @param {{provider: string, model: string}[]} desired 要写入日志的路由
 * @returns {{provider: string, model: string}[] | null} 折叠目标
 */
export function expectedFold(desired) {
  return isDenied(desired) ? null : desired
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
 * 折叠值是否已经是目标值。
 * @param {{provider: string, model: string}[] | null} folded 当前折叠值
 * @param {{provider: string, model: string}[] | null} expected 目标折叠值
 * @returns {boolean} 是否已经到位
 */
export function samePolicy(folded, expected) {
  if (expected === null) return folded === null
  return sameRoutes(folded, expected)
}
