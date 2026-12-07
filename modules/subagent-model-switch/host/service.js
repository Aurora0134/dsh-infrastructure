/**
 * 宿主服务 `subagentModel`：浏览器影子座位唯一需要的操作。
 *
 * `selectModel` 把一次模型选择写进指定子代理会话的记录：live 会话直接追加
 * 事件并冲刷持久化；cold 会话取得写句柄后追加、冲刷、关闭。两条路都只写该
 * 会话自己的记录——不写全局默认模型，子代理的下一次模型请求自然读到新选择。
 *
 * 本包不携带生成的 `./typert` 产物，因此以源码模式声明协议装饰器写下的同类
 * 类元数据：原型上的版本化描述符，以及 Cordis Service 构造器发布的
 * `typertRemote` 绑定。网关对方法做源码级参数解析，所以 `selectModel` 的形参
 * 必须是普通标识符（禁解构/默认值/rest）。
 *
 * @module dsh-subagent-model-switch/host/service
 */

/**
 * 协议在类原型上存放 Remote 标记的属性名。用稳定字符串而非 symbol，另一份
 * 协议包副本也能读到同一条记录；这份源码模式标记与 `@Remote()` 追加的内容
 * 完全一致，只是少了编译器生成的反射信息。
 */
const REMOTE_METHOD_DESCRIPTOR = '@deepseek-ai/dsh-typert-protocol/remote-methods'

/** Cordis 服务键，同时也是线格式命名空间。 */
export const SERVICE_KEY = 'subagentModel'

/**
 * 把源码模式 Remote 标记挂到服务原型上。
 * @param {object} prototype 服务类原型
 * @param {string[]} methods 公开实例方法名，按声明顺序
 */
function markRemoteMethods(prototype, methods) {
  const existing = Object.getOwnPropertyDescriptor(prototype, REMOTE_METHOD_DESCRIPTOR)
  const descriptors = Array.isArray(existing?.value?.methods) ? [...existing.value.methods] : []
  for (const method of methods) {
    if (descriptors.some((marker) => marker.method === method)) continue
    descriptors.push(Object.freeze({ method, invocation: Object.freeze({ kind: 'direct' }) }))
  }
  Object.defineProperty(prototype, REMOTE_METHOD_DESCRIPTOR, {
    configurable: true,
    value: Object.freeze({ version: 1, methods: Object.freeze(descriptors) }),
  })
}

/**
 * 结构化识别跨模块/跨 realm 的 RemoteError：判别永远看标记与 code，
 * 不做 instanceof。
 * @param {unknown} value 捕获到的值
 * @returns {boolean} 是否为 Remote 失败
 */
function isRemoteError(value) {
  return typeof value === 'object' && value !== null
    && value.isDSHRemoteError === true
    && typeof value.code === 'string'
}

/** 去掉堆栈的错误文本。 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * 创建 `subagentModel` 服务实例。
 * @param {object} options
 * @param {object} options.ctx 插件的 Cordis 上下文
 * @param {Function | undefined} options.Service 安装锚点解析到的 cordis Service
 *   基类；缺失时退化为普通类 + ctx.provide（对网关发现等价）
 * @param {Function} options.RemoteError 协议包的 RemoteError 构造器（或同形本地替代）
 * @param {Function} options.SessionSeq dsh-session 的序号品牌函数（或恒等替代）
 * @param {() => boolean} [options.enabled] 是否仍接受新的模型选择
 * @param {{ warn?: Function, info?: Function }} [options.logger]
 * @returns {object} 注册完成的服务实例
 */
export function createSubagentModelService({ ctx, Service, RemoteError, SessionSeq, enabled = () => true }) {
  const requireEnabled = () => {
    if (!enabled()) throw new RemoteError('gateway/not-found', 'Subagent model switching is disabled.', {})
  }
  const Base = typeof Service === 'function' ? Service : class {}

  class SubagentModelService extends Base {
    /** @param {object} context 所属的 Cordis 上下文 */
    constructor(context) {
      // Service 基类在此完成注册（provide 随 fiber 卸载）；空基类忽略参数。
      super(context, SERVICE_KEY)
      this.ctx = context
      this.name = SERVICE_KEY
      // 网关的源码模式发现读这个可见绑定而非装饰器类元数据；service 必须是
      // 这个实例本身。
      this.typertRemote = Object.freeze({ service: this, serviceKey: SERVICE_KEY, namespace: SERVICE_KEY })
      /** 同一会话的选择串行化：cold 写占用写句柄，并发写入必然互撞。 */
      this.tails = new Map()
    }

    /**
     * 校验并记录一次子代理会话的模型选择。
     * @param {object} request `{ sessionId, provider, model, reasoningEffort? }`
     * @returns {Promise<{ selected: object }>} 记入会话的规范化选择
     */
    async selectModel(request) {
      const asked = request !== null && typeof request === 'object' ? request : {}
      const sessionId = typeof asked.sessionId === 'string' ? asked.sessionId : ''
      const provider = typeof asked.provider === 'string' ? asked.provider : ''
      const model = typeof asked.model === 'string' ? asked.model : ''
      const hasReasoningEffort = Object.hasOwn(asked, 'reasoningEffort')
      const reasoningEffort = typeof asked.reasoningEffort === 'string' && asked.reasoningEffort !== ''
        ? asked.reasoningEffort
        : undefined
      if (sessionId === '' || provider === '' || model === ''
        || (hasReasoningEffort && reasoningEffort === undefined)) {
        throw new RemoteError('gateway/input-invalid', 'selectModel requires sessionId, provider and model.', {
          endpoint: 'subagentModel/selectModel',
          field: 'request',
        })
      }
      const selection = { provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) }
      const previous = this.tails.get(sessionId) ?? Promise.resolve()
      const result = previous.then(() => this.applySelection(sessionId, selection))
      const tail = result.then(() => undefined, () => undefined)
      this.tails.set(sessionId, tail)
      return result.finally(() => {
        if (this.tails.get(sessionId) === tail) this.tails.delete(sessionId)
      })
    }

    /**
     * 串行队列里的一次完整选择：先校验模型可用，再按 live/cold 双路写入。
     * @param {string} sessionId 目标会话
     * @param {object} selection 规范化后的选择
     * @returns {Promise<{ selected: object }>}
     */
    async applySelection(sessionId, selection) {
      requireEnabled()
      // 1. 模型可用性校验（照原生 selectModel 的 resolveCallConfig 一步裁剪）。
      try {
        await ctx.llm.resolveCallConfig(selection)
      } catch (error) {
        if (isRemoteError(error)) throw error
        throw new RemoteError('session/model-unavailable', messageOf(error), {
          provider: selection.provider,
          model: selection.model,
        })
      }

      // 2. live 路：会话在内存里时直接追加并冲刷。
      requireEnabled()
      const live = ctx.sessions.get(sessionId)
      if (live !== undefined) {
        if (live.header?.origin !== 'subagent') {
          throw new RemoteError('session/not-subagent', 'Model switching here is available only for subagent conversations.', {
            reason: 'model switching is only available for subagent conversations',
          })
        }
        live.append('model/selection', { ...selection })
        if (!(await ctx.sessions.flush(live))) {
          throw new RemoteError('gateway/internal', 'The model selection could not be saved. Try again.', {})
        }
        return { selected: { ...selection } }
      }

      // 3. cold 路：取写句柄，核对子代理身份，追加后冲刷关闭。
      const handle = await this.openStored(sessionId)
      try {
        if (handle.header?.origin !== 'subagent') {
          throw new RemoteError('session/not-subagent', 'Model switching here is available only for subagent conversations.', {
            reason: 'model switching is only available for subagent conversations',
          })
        }
        const { events } = await handle.read()
        requireEnabled()
        await handle.append([{ type: 'model/selection', data: { ...selection }, seq: SessionSeq(events.length), time: Date.now() }])
        await handle.flush()
      } finally {
        await handle.close()
      }
      return { selected: { ...selection } }
    }

    /**
     * 打开一个已落盘会话的写句柄，把存储层错误翻译成稳定 Remote 码。
     * @param {string} sessionId 目标会话
     * @returns {Promise<object>} 写句柄
     */
    async openStored(sessionId) {
      let snapshot
      try {
        snapshot = await ctx.sessionPersistence.stat(sessionId)
      } catch (error) {
        if (error?.name === 'SessionPersistenceNotFoundError') {
          throw new RemoteError('session/not-found', 'This conversation no longer exists.', { sessionId })
        }
        throw error
      }
      if (snapshot === undefined) {
        throw new RemoteError('session/not-found', 'This conversation no longer exists.', { sessionId })
      }
      try {
        return await ctx.sessionPersistence.open(sessionId, 'write')
      } catch (error) {
        const name = error?.name
        if (name === 'SessionAlreadyOwnedError') {
          throw new RemoteError('session/writer-held', 'This conversation is currently in use. Try again once it is idle.', { sessionId })
        }
        if (name === 'SessionPersistenceNotFoundError') {
          throw new RemoteError('session/not-found', 'This conversation no longer exists.', { sessionId })
        }
        throw error
      }
    }
  }

  markRemoteMethods(SubagentModelService.prototype, ['selectModel'])
  const service = new SubagentModelService(ctx)
  if (typeof Service !== 'function') {
    // 无 cordis 基类时的等价注册路径（session-rollback 形态）。
    ctx.provide(SERVICE_KEY, service)
  }
  return service
}
