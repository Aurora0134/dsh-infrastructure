/**
 * 读取宿主侧当前生效的子级模型白名单设置。
 *
 * 两项设置都是 volatile 字段：设置页保存后由 Loader 原地提交进运行中的引用，
 * 不重启插件，因此这里读到的一定是最新值。首选宿主服务的配置引用；特征不匹配
 * 时退回设置文档，两处都读不到就不介入。
 *
 * @module dsh-subagent-allowlist-live/host/settings
 */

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
 * 读一个可能是 Volatile 引用的配置字段。
 * @param {unknown} value 字段值
 * @returns {unknown} 解引用后的值
 */
function unwrap(value) {
  if (value === null || typeof value !== 'object') return value
  return typeof value.get === 'function' ? value.get() : value
}

/**
 * 把字段收成本插件认识的形状。
 * @param {unknown} enabled 开关字段
 * @param {unknown} allowedModels 路由字段
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 规范化设置
 */
function shape(enabled, allowedModels) {
  if (enabled === undefined && allowedModels === undefined) return undefined
  return {
    enabled: unwrap(enabled) === true,
    allowedModels: Array.isArray(unwrap(allowedModels)) ? unwrap(allowedModels) : [],
  }
}

/**
 * 从宿主服务的配置引用读设置。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置
 */
function fromService(ctx) {
  const owner = service(ctx, 'subagentModelSelection')
  const config = owner === undefined ? undefined : owner.config
  if (config === null || typeof config !== 'object') return undefined
  return shape(config.enabled, config.allowedModels)
}

/**
 * 从设置文档反查设置：值里同时带布尔开关与路由数组的条目就是它。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置
 */
function fromDocument(ctx) {
  const settings = service(ctx, 'settings')
  if (settings === undefined || typeof settings.describe !== 'function') return undefined
  let descriptors
  try {
    descriptors = settings.describe()
  } catch {
    return undefined
  }
  if (!Array.isArray(descriptors)) return undefined
  for (const descriptor of descriptors) {
    const value = descriptor === null || descriptor === undefined ? undefined : descriptor.value
    if (value === null || typeof value !== 'object' || Array.isArray(value)) continue
    if (!Object.hasOwn(value, 'enabled') || !Object.hasOwn(value, 'allowedModels')) continue
    if (typeof value.enabled !== 'boolean' || !Array.isArray(value.allowedModels)) continue
    return { enabled: value.enabled, allowedModels: value.allowedModels }
  }
  return undefined
}

/**
 * 读当前生效的白名单设置。
 * @param {object} ctx 插件上下文
 * @returns {{enabled: boolean, allowedModels: unknown[]} | undefined} 设置；undefined 表示读不到
 */
export function liveConfig(ctx) {
  return fromService(ctx) ?? fromDocument(ctx)
}
