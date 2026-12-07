/**
 * dsh-subagent-model-switch 的宿主半区。
 *
 * 注册内容：
 *  - `subagentModel` 服务（selectModel），把一次模型选择写进指定子代理会话的
 *    记录，浏览器影子座位经自有 Remote 命名空间调用它；
 *  - `agent/created` 监听：尽力为子代理补挂模型切换提示钩子（原生命令只在
 *    普通代理的组合里安装它），解析不到宿主内置模块时跳过并记日志。
 *
 * 宿主内置包不经静态 import：profile bundle 从自身目录解析裸说明符，够不到
 * 随安装携带的包，一律经安装锚点 createRequire 在运行时解析。
 *
 * @module dsh-subagent-model-switch
 */

import { createRequire } from 'node:module'
import path from 'node:path'

import { createSubagentModelService } from './host/service.js'

/** Loader 行 id 兼插件名。 */
export const name = 'subagent-model-switch'

/** 服务依赖的宿主服务：会话内存库、持久化、模型路由。 */
export const inject = ['sessions', 'sessionPersistence', 'llm']

/**
 * 拥有随安装携带包的 Harness 根：桌面构建打在应用归档内；CLI 安装在环境变量
 * 里指名包目录。
 * @returns {string[]} 候选根，近的在前
 */
function harnessRoots() {
  const roots = []
  const fromEnv = typeof process.env.DSH_INSTALL_DIR === 'string' ? process.env.DSH_INSTALL_DIR : ''
  if (fromEnv !== '') roots.push(fromEnv)
  if (typeof process.resourcesPath === 'string' && process.resourcesPath !== '') {
    roots.push(path.join(process.resourcesPath, 'app.asar', 'dsh'))
    roots.push(path.join(process.resourcesPath, 'dsh'))
  }
  return roots
}

/**
 * 从安装锚点解析一个宿主内置包；全部候选失败时返回 undefined。
 * @param {string} specifier 包说明符
 * @returns {object | undefined} 模块命名空间
 */
function loadInstalled(specifier) {
  for (const root of harnessRoots()) {
    try {
      const requireFromInstall = createRequire(path.join(root, 'package.json'))
      const loaded = requireFromInstall(specifier)
      if (loaded !== undefined && loaded !== null) return loaded
    } catch {
      /* 尝试下一个候选根 */
    }
  }
  return undefined
}

/**
 * 协议的 RemoteError；解析不到时用同形本地类——网关按 isDSHRemoteError 标记
 * 与 code 结构化判别，不依赖类身份。
 */
const RemoteError = (() => {
  const loaded = loadInstalled('@deepseek-ai/dsh-typert-protocol')?.RemoteError
  if (typeof loaded === 'function') return loaded
  return class RemoteError extends Error {
    constructor(code, message, details) {
      super(message)
      this.name = 'RemoteError'
      this.isDSHRemoteError = true
      this.code = code
      this.details = details
    }
  }
})()

/** cordis 的 Service 基类；缺失时服务退化为 ctx.provide 的普通类形态。 */
const CordisService = (() => {
  const loaded = loadInstalled('@deepseek-ai/cordis')?.Service
  return typeof loaded === 'function' ? loaded : undefined
})()

/** dsh-session 的序号品牌函数；缺失时恒等（序号值本身已是非负整数）。 */
const SessionSeq = (() => {
  const loaded = loadInstalled('@deepseek-ai/dsh-session')?.SessionSeq
  return typeof loaded === 'function' ? loaded : (value) => value
})()

/**
 * 惰性解析 dsh-agent 的模型切换提示钩子安装器。失败只意味着子代理会话里
 * 少一条切换提示消息，选择本身照常生效。
 * @returns {Function | undefined}
 */
function loadInstallModelSelection() {
  const loaded = loadInstalled('@deepseek-ai/dsh-agent')?.installModelSelection
  return typeof loaded === 'function' ? loaded : undefined
}

/**
 * 注册宿主半区。
 * @param {object} ctx 插件的 Cordis 上下文
 * @param {object} [options] 组合包开关
 */
export function apply(ctx, options) {
  let logger = console
  try {
    if (ctx.logger !== undefined && ctx.logger !== null) logger = ctx.logger
  } catch {
    /* 保留 console */
  }

  let active = true
  ctx.effect(() => () => { active = false })
  createSubagentModelService({
    ctx, Service: CordisService, RemoteError, SessionSeq,
    enabled: () => active && (options?.isEnabled() ?? true),
  })

  // 通知钩子增强（尽力而为）：子代理代理创建时补挂模型切换提示，让切换后的
  // 下一个回合在会话里留一条「模型已更换」的提示消息。插件或 Agent 退出时都
  // 回收监听，失败只降级，不影响选择写入本身。
  let install = loadInstallModelSelection()
  let installWarned = false
  const noticeDisposers = new Map()
  const disposeNotice = (agent) => {
    const dispose = noticeDisposers.get(agent?.id)
    if (dispose === undefined) return
    noticeDisposers.delete(agent.id)
    try { dispose() } catch { /* 尽力回收 Agent 监听 */ }
  }
  ctx.effect(() => () => {
    for (const dispose of noticeDisposers.values()) {
      try { dispose() } catch { /* 插件卸载时尽力回收 */ }
    }
    noticeDisposers.clear()
  }, 'subagent-model-switch: agent notices')
  ctx.on('agent/disposed', ({ agent }) => disposeNotice(agent))
  ctx.on('agent/created', ({ agent }) => {
    try {
      if (agent?.session?.header?.origin !== 'subagent') return
      if (install === undefined) {
        install = loadInstallModelSelection()
        if (install === undefined) {
          if (!installWarned) {
            installWarned = true
            logger?.warn?.('subagent-model-switch: cannot resolve installModelSelection from the installation; subagent model-switch notices are skipped')
          }
          return
        }
      }
      disposeNotice(agent)
      const dispose = install(agent.ctx)
      if (typeof dispose === 'function') noticeDisposers.set(agent.id, dispose)
    } catch (error) {
      logger?.warn?.(`subagent-model-switch: installing the model-switch notice for a subagent failed: ${messageOf(error)}`)
    }
  })
}

/** 去掉堆栈的错误文本。 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
