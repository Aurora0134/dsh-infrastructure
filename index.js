/**
 * dsh-subagent-allowlist-live 的宿主半区。
 *
 * 宿主的子级模型白名单是「会话创建时定格」的授权记录：之后改设置只影响新会话。
 * 本插件不是推翻这条记录，而是让它在活动会话里跟随设置——把该投影单元的折叠
 * 规则从「首条授权事件获胜」换成「最后一条获胜」，再对每个活动会话追加一条新
 * 授权记录。读侧不动：宿主工具本来就在每次委派时现取这份折叠值。
 *
 * 全自动：保存设置即是生效时刻，不提供额外动作。关闭模型选择同样即时回收，
 * 写一条不可能命中的哨兵路由而不是空表（空表会让未装本插件的进程折叠报错）。
 *
 * 宿主内置包不做静态 import：profile 从自身目录解析裸说明符，够不到随安装
 * 携带的包。本插件的依赖全部经 ctx 取用，因此不解析任何包路径。
 *
 * @module dsh-subagent-allowlist-live
 */

import { reconcile } from './host/reconcile.js'

/** Loader 行 id 兼插件名。 */
export const name = 'subagent-allowlist-live'

/**
 * 取一个可用的日志器。
 * @param {object} ctx 插件上下文
 * @returns {object} 具备 warn/info 的日志器
 */
function pickLogger(ctx) {
  try {
    const logger = ctx.logger
    if (logger !== undefined && logger !== null) return logger
  } catch {
    /* 落到 console */
  }
  return console
}

/**
 * 注册宿主半区。
 * @param {object} ctx 插件的 Cordis 上下文
 */
export function apply(ctx) {
  const logger = pickLogger(ctx)
  let scheduled = false
  let running = false
  let disposed = false
  let announced = false
  const reported = new Set()

  /**
   * 只在首次出现某类诊断时说话，避免每次委派都刷屏。
   * @param {string} key 诊断标识
   * @param {string} message 内容
   */
  const reportOnce = (key, message) => {
    if (reported.has(key)) return
    reported.add(key)
    logger.warn(message)
  }

  /** 跑一次对账并把异常挡在宿主事件之外。 */
  const run = () => {
    if (disposed || running) return
    running = true
    try {
      const result = reconcile(ctx)
      if (result.outcome === 'patched' && !announced) {
        announced = true
        logger.info('subagent allowlist: following settings in every open conversation')
      }
      if (result.outcome === 'unsupported') {
        reportOnce('unsupported', 'subagent allowlist: this DSH build exposes no policy fold to update; allowlist edits keep applying to new conversations only')
      }
      if (result.failed > 0) {
        reportOnce('append', 'subagent allowlist: ' + String(result.failed) + ' conversation(s) could not record the new allowlist' + (result.error === undefined ? '' : ': ' + result.error))
      }
      if (result.mismatched > 0) {
        reportOnce('mismatch', 'subagent allowlist: recorded allowlist did not reach the policy fold; this DSH build may have changed the projection contract')
      }
    } catch (error) {
      reportOnce('crash', 'subagent allowlist: ' + (error instanceof Error ? error.message : String(error)))
    } finally {
      running = false
    }
  }

  /** 合并同一轮里的多次触发，避免连写多次对账。 */
  const schedule = () => {
    if (disposed || scheduled) return
    scheduled = true
    const timer = setTimeout(() => {
      scheduled = false
      run()
    }, 0)
    if (typeof timer.unref === 'function') timer.unref()
  }

  ctx.effect(() => () => {
    disposed = true
  })

  // 设置保存与配置重载都会经由设置文档的变化通知出来。
  ctx.on('settings/document-updated', () => schedule())
  // 新建、恢复、fork 出来的会话都从这里经过，补扫同时覆盖插件重载后的漏网会话。
  ctx.on('agent/created', () => schedule())

  schedule()
}
