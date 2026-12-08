/**
 * 读取宿主当前的白名单设置。
 *
 * 宿主把这份设置的两个字段声明为 volatile：Loader 保存时原地替换引用，不重建插件，
 * 因此读服务持有的引用就是读当前值。服务不可用时退回设置文档，只认它自己的命名
 * 空间——别的插件碰巧有同名字段也不该被当成本设置。
 *
 * @module dsh-infrastructure-optimization/modules/subagent-allowlist-live/host/settings
 */

/** 该设置在宿主里的装载项 id，同时是设置文档的命名空间。 */
const SETTINGS_NAMESPACE = 'subagent-model-selection-settings'

/**
 * 取出 volatile 引用的当前值；普通值原样返回。
 * @param {unknown} value 字段
 * @returns {unknown} 当前值
 */
function readValue(value) {
  if (value === null || typeof value !== 'object') return value
  if (typeof value.get !== 'function') return value
  try {
    return value.get()
  } catch {
    return undefined
  }
}

/**
 * 把候选收成设置视图。
 * @param {unknown} value 候选配置
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置视图
 */
function shape(value) {
  if (value === null || typeof value !== 'object') return undefined
  const enabled = readValue(value.enabled)
  const allowedModels = readValue(value.allowedModels)
  if (typeof enabled !== 'boolean' || !Array.isArray(allowedModels)) return undefined
  return { enabled, allowedModels }
}

/**
 * 直接问宿主服务要当前配置。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置视图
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
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置视图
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
  for (const entry of entries) {
    if (entry === null || typeof entry !== 'object') continue
    const namespace = typeof entry.ns === 'string' ? entry.ns : entry.id
    if (typeof namespace !== 'string') continue
    if (namespace !== SETTINGS_NAMESPACE && !namespace.endsWith('model-selection-settings')) continue
    return shape(entry.value ?? entry.config ?? entry.current)
  }
  return undefined
}

/**
 * 取当前设置；拿不到就返回 undefined，本插件据此完全不介入。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置视图
 */
export function liveConfig(ctx) {
  if (ctx === null || typeof ctx !== 'object' || typeof ctx.get !== 'function') return undefined
  const direct = fromService(ctx)
  if (direct !== undefined) return direct
  return fromDocument(ctx)
}
