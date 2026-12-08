/**
 * 读取宿主当前的白名单设置。
 *
 * 优先读宿主服务持有的 volatile 配置引用——设置保存时 Loader 原地替换它，不重建
 * 插件，因此这里读到的永远是当前值。读不到时退回设置文档，按命名空间挑选。
 *
 * @module dsh-subagent-allowlist-live/host/settings
 */

/** 该设置在宿主里的装载项 id，同时是设置文档的命名空间。 */
const PREFERRED_NAMESPACE = 'model-selection'

/**
 * 从任意候选里取出本插件认识的形状。
 * @param {unknown} value 候选配置
 * @returns {{enabled: boolean, allowedModels: unknown} | undefined} 设置视图
 */
function shape(value) {
  if (value === null || typeof value !== 'object') return undefined
  const enabled = value.enabled
  const allowedModels = value.allowedModels
  if (typeof enabled !== 'boolean' || allowedModels === undefined) return undefined
  return { enabled, allowedModels }
}

/**
 * 直接问宿主服务要当前配置。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown} | undefined} 设置视图
 */
function fromService(ctx) {
  const service = ctx.get('subagentModelSelection')
  if (service === null || typeof service !== 'object') return undefined
  return shape(service.config)
}

/**
 * 设置文档里的候选条目。
 * @param {unknown} document 设置文档
 * @returns {object[]} 条目列表
 */
function entriesOf(document) {
  if (Array.isArray(document)) return document
  if (document === null || typeof document !== 'object') return []
  for (const key of ['entries', 'sections', 'items']) {
    const list = document[key]
    if (Array.isArray(list)) return list
  }
  return []
}

/**
 * 从设置文档里认出本设置。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown} | undefined} 设置视图
 */
function fromDocument(ctx) {
  const settings = ctx.get('settings')
  if (settings === null || typeof settings !== 'object' || typeof settings.describe !== 'function') return undefined
  let entries
  try {
    entries = entriesOf(settings.describe())
  } catch {
    return undefined
  }
  let fallback
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue
    const value = shape(entry.value ?? entry.config ?? entry.current)
    if (value === undefined) continue
    const namespace = typeof entry.ns === 'string' ? entry.ns : entry.id
    if (typeof namespace === 'string' && namespace.includes(PREFERRED_NAMESPACE)) return value
    if (fallback === undefined) fallback = value
  }
  return fallback
}

/**
 * 取当前设置；拿不到就返回 undefined，本插件据此完全不介入。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown} | undefined} 设置视图
 */
export function liveConfig(ctx) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.get !== 'function') return undefined
  const direct = fromService(ctx)
  if (direct !== undefined) return direct
  return fromDocument(ctx)
}
