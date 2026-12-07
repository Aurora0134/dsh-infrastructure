/**
 * dsh-subagent-model-switch 的浏览器半区：会话输入框模型座位的影子条目。
 *
 * 原生座位（dsh-client-ui-model-selection）对子代理会话返回 available:false，
 * 因为 Agent 绑定 RPC 会在直接父子续传路径之外激活持久化历史。本插件用一条
 * 自有 Remote（subagentModel.selectModel，写会话记录、不激活代理）取而代之：
 * 同名座位以 priority:-1 影子注册（最低者优先渲染），主会话原样委托原生
 * 条目，子代理会话改用自有的会话级 ModelDirectory——复用原生组件，外观与
 * 交互完全一致。
 *
 * 宿主契约（均从安装的运行时核实）：
 *  - window.__ModuleLoader__.load({ id, factory })；id 必须等于包名。factory 的
 *    require 只够到冻结基线模块表；非基线包经 dsh.client.external 声明后可
 *    require('<pkg>/client')。
 *  - ctx.slots.register 同名座位同 priority 注册会抛错，必须显式 priority:-1；
 *    不得重新声明 children（重复声明抛错），因此没有 renderSlot prop，用替身
 *    (key, owner, opts) => opts?.fallback ?? null。
 *  - ctx.slots.entries(name) 取条目（options.priority / component），
 *    ctx.slots.subscribe(name, fn) 等原生条目就位。
 *  - ModelDirectory 构造序（asar directory.ts:60-98）：(sessions, sessionId,
 *    available, catalog, projected, isBlank, track?)。
 */

window.__ModuleLoader__.load({
  id: 'dsh-subagent-model-switch',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 基线表里的快照商店工厂；缺失时整个插件降级为不注册。 */
    const createSnapshotStore = safeRequire(require, '@deepseek-ai/dsh-client-store')?.createSnapshotStore
    /** 非基线包（dsh.client.external 声明）：复用其 ModelDirectory。 */
    const ModelDirectory = safeRequire(require, '@deepseek-ai/dsh-client-ui-model-selection/client')?.ModelDirectory

    /** 包名兼模块表 id。 */
    const PACKAGE = 'dsh-subagent-model-switch'
    /** 影子座位目标：输入框模型座位（single/session）。 */
    const SLOT = 'conversation.input.model'
    /** 影子条目的优先级：最低者渲染；同 priority 重名注册会抛错。 */
    const SHADOW_PRIORITY = -1

    /** 自有 Remote 贡献（源码模式，无 zod、无生成物；编解码仅做恒等透传）。 */
    const passthrough = () => ({ parse: (value) => value })
    const CONTRIBUTION = {
      package: PACKAGE,
      descriptors: [{
        id: PACKAGE + '#subagentModel/selectModel',
        service: 'subagentModel',
        namespace: 'subagentModel',
        method: 'selectModel',
        invocation: { kind: 'direct' },
        parameters: [{
          name: 'request',
          wire: 'request',
          source: 'json',
          codec: { mode: 'strict', typeSymbol: PACKAGE + '/types#SubagentModelSelectRequest', create: passthrough },
        }],
        result: { mode: 'strict', typeSymbol: PACKAGE + '/types#SubagentModelSelectResult', create: passthrough },
      }],
    }

    /** 插件词典仅提供与模型选择器原生 wording 相同的持久化失败提示。 */
    const LOCALE = 'subagentModelSwitch'
    const zh = {
      'error.saveFailed': '模型选择未能保存，请重试。',
    }
    const en = {
      'error.saveFailed': 'The model selection could not be saved. Try again.',
    }
    const ERROR_LOCALE_KEYS = {
      'gateway/internal': 'error.saveFailed',
    }

    /** 字符串标记可安全穿过 React createElement 的 props 复制。 */
    const DELEGATE = '__dshSubagentModelSwitchDelegateSessionId'
    const SUBAGENT_FACE = '__dshSubagentModelSwitchFace'
    /** 空目录快照：占位面需要合法 store，但永远不会被真正渲染读取。 */
    const EMPTY_DIRECTORY_STATE = Object.freeze({
      current: null, routable: null, groups: [], failures: [], status: 'idle', pending: null, error: null,
    })

    function safeRequire(req, name) {
      try {
        return req(name)
      } catch {
        return undefined
      }
    }

    /** 去掉堆栈的错误文本。 */
    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    /** 完整选择相等：provider/model/effort 三者一致（缺省 effort 视为同一值）。 */
    function sameSelection(left, right) {
      if (left === null || left === undefined || right === null || right === undefined) return left === right
      return left.provider === right.provider && left.model === right.model
        && left.reasoningEffort === right.reasoningEffort
    }

    /**
     * 最小模型目录面（按 asar catalog.ts 重实现）：一个共享快照、一次性加载、
     * 推理元数据查询。数据走 session.modelCatalog（无权限门槛）。
     * @param {object} ctx 插件上下文（携带 remote.session）
     */
    function createCatalogShim(ctx) {
      const store = createSnapshotStore({ value: null, status: 'idle', error: null })
      const reasoning = new Map()
      let generation = 0
      let inflight
      const load = () => {
        const state = store.getSnapshot()
        if (state.status === 'ready' && state.value !== null) return Promise.resolve(state.value)
        if (inflight !== undefined) return inflight
        const gen = generation
        store.update((draft) => { draft.status = 'loading'; draft.error = null })
        const operation = ctx.remote.session.modelCatalog().then((response) => {
          if (response === undefined || response === null || response.ok !== true) {
            const code = response?.error?.code ?? 'gateway/internal'
            const message = response?.error?.message ?? 'model catalog load failed'
            throw new Error(code + ': ' + message)
          }
          if (gen === generation) {
            for (const group of response.value.groups ?? []) {
              for (const model of group.models ?? []) {
                reasoning.set(JSON.stringify([group.id, model.id]), model.reasoning)
              }
            }
            store.set({ value: response.value, status: 'ready', error: null })
          }
          return response.value
        }).catch((error) => {
          if (gen === generation) {
            store.update((draft) => { draft.status = 'error'; draft.error = messageOf(error) })
          }
          throw error
        }).finally(() => {
          if (gen === generation && inflight === operation) inflight = undefined
        })
        inflight = operation
        return operation
      }
      return {
        store,
        load,
        reasoningFor: (selection) => reasoning.get(JSON.stringify([selection.provider, selection.model])),
        /** 宿主侧模型输入变化后失效并重载（沿用上一代值，避免闪烁）。 */
        refresh() {
          generation += 1
          inflight = undefined
          store.set({ value: store.getSnapshot().value, status: 'idle', error: null })
          load().catch(() => { /* 错误由选择器呈现 */ })
        },
        /** 连接重置后清空宿主代际相关值并重载。 */
        resetGeneration() {
          reasoning.clear()
          generation += 1
          inflight = undefined
          store.set({ value: null, status: 'idle', error: null })
          load().catch(() => { /* 错误由选择器呈现 */ })
        },
      }
    }

    /**
     * 投影覆盖层：包装会话的 modelSelection 投影面。插件 RPC 成功后立即发布
     * 新选择（cold 写入后经控制流追平需要一拍），真投影追上同一选择后撤销
     * 覆盖，此后完全透传。
     * @param {object} face binding.session.projections.faceOf('modelSelection')
     */
    function createProjectedOverlay(face) {
      let override
      const listeners = new Set()
      const notify = () => { for (const listener of [...listeners]) listener() }
      const unsubscribe = face.subscribe(() => {
        if (override !== undefined) {
          const view = face.getSnapshot()
          if (sameSelection(view?.next ?? null, override)) override = undefined
        }
        notify()
      })
      return {
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        getSnapshot() {
          const view = face.getSnapshot()
          if (override === undefined) return view
          return { lastUsed: view?.lastUsed ?? null, next: { ...override } }
        },
        publish(selection) {
          // RPC 返回前投影可能已先追平；先比一次，避免覆盖永久挂住。
          const view = face.getSnapshot()
          override = sameSelection(view?.next ?? null, selection) ? undefined : { ...selection }
          notify()
        },
        dispose() {
          unsubscribe()
          listeners.clear()
          override = undefined
        },
      }
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'remote', 'remote.session'],
      apply(ctx) {
        if (typeof createSnapshotStore !== 'function' || typeof ModelDirectory !== 'function') {
          console.warn('[subagent-model-switch] required browser modules are unavailable; the subagent model seat stays off')
          return
        }

        // 自有 Remote 命名空间；随插件 fiber 卸载。
        ctx.plugin((owner) => owner.remote.$mount(CONTRIBUTION))

        ctx.effect(() => ctx.locale.register(LOCALE, { zh, en }), 'subagent-model-switch: dictionaries')
        const tSwitch = ctx.locale.bind(LOCALE)
        const catalog = createCatalogShim(ctx)
        // 原生目录也在初始化时预载，使触发器立即显示该会话的当前模型。
        catalog.load().catch(() => { /* 错误由选择器打开后的重试提示呈现 */ })
        /** 目录以 SessionBinding 身份缓存，换代 binding 自动卸载旧实例。 */
        const directories = new WeakMap()
        const liveDirectories = new Set()

        /**
         * 取某子代理会话的共享目录（惰性创建）。会话没有 live 绑定时返回
         * undefined，座位隐藏到下一次注入。
         */
        const directoryFor = (sessionId) => {
          const binding = ctx.sessions.binding(sessionId)
          if (binding === undefined) {
            console.warn('[subagent-model-switch] session has no live binding; the model seat stays hidden for', sessionId)
            return undefined
          }
          const cached = directories.get(binding)
          if (cached !== undefined) return cached.directory
          const face = binding.session.projections.faceOf('modelSelection')
          const overlay = createProjectedOverlay(face)
          let selectionGeneration = 0
          const directory = new ModelDirectory(
            {
              selectModel: (request) => {
                const generation = ++selectionGeneration
                return ctx.remote.subagentModel.selectModel(request).then((result) => {
                  if (result !== undefined && result !== null && result.ok === true) {
                    // 只发布最新选择，避免晚到的旧回复覆盖新投影
                    if (generation === selectionGeneration) {
                      overlay.publish({
                        provider: request.provider,
                        model: request.model,
                        ...(request.reasoningEffort === undefined ? {} : { reasoningEffort: request.reasoningEffort }),
                      })
                    }
                    return { ok: true, value: undefined }
                  }
                  return result
                })
              },
            },
            sessionId,
            () => true,
            catalog,
            overlay,
            () => false,
          )
          const entry = {
            directory,
            overlay,
            invalidateSelection: () => { selectionGeneration += 1 },
            disposed: false,
            dispose() {
              if (this.disposed) return
              this.disposed = true
              selectionGeneration += 1
              directory.dispose()
              overlay.dispose()
            },
          }
          directories.set(binding, entry)
          liveDirectories.add(entry)
          // 会话 scope 销毁时回收；注册失败则由插件卸载统一清理
          try {
            const sessionScope = ctx.sessions.scope(sessionId)
            if (sessionScope === undefined) throw new Error('session scope unavailable')
            sessionScope.effect(() => () => {
              directories.delete(binding)
              liveDirectories.delete(entry)
              entry.dispose()
            }, 'subagent-model-switch: directory')
          } catch {
            directories.delete(binding)
            liveDirectories.delete(entry)
            entry.dispose()
            return undefined
          }
          return directory
        }

        /** 占位面用的共享空目录（永不加载、永不选择）。 */
        const emptyDirectory = createSnapshotStore({ ...EMPTY_DIRECTORY_STATE })
        const resolveText = (text) => ctx.locale.resolveText(text)
        const unavailableSelect = () => Promise.resolve(undefined)
        const noop = () => {}

        /** 读取 StoredEntry 或 register options 上的 inject 面。 */
        const entryInject = (entry) => {
          if (typeof entry?.inject === 'function') return entry.inject
          if (typeof entry?.options?.inject === 'function') return entry.options.inject
          return undefined
        }

        /** 找原生座位条目：priority 非 -1（本插件的影子条目）且带组件的活条目。 */
        const findNativeEntry = () => {
          if (typeof ctx.slots.entries !== 'function') return undefined
          let list
          try {
            list = ctx.slots.entries(SLOT)
          } catch {
            return undefined
          }
          if (!Array.isArray(list)) return undefined
          return list.find((entry) => {
            const priority = entry?.options?.priority ?? entry?.priority
            return priority !== SHADOW_PRIORITY && typeof entry?.component === 'function'
          })
        }

        /**
         * 座位注入面：主会话原样委托原生条目；子代理会话换成本插件的目录。
         * @param {string} sessionId 座位所属会话
         */
        const injectFace = (sessionId) => {
          if (ctx.sessions.subagentAddress(sessionId) === undefined) {
            const native = findNativeEntry()
            const inject = entryInject(native)
            if (native !== undefined && inject !== undefined) return inject(sessionId)
            // 原生条目尚未就位：占位面带委托标记，Wrapper 渲染期再取真正面
            return {
              [DELEGATE]: sessionId,
              available: false,
              directory: emptyDirectory,
              load: noop,
              resolveText,
              select: unavailableSelect,
            }
          }
          const directory = directoryFor(sessionId)
          if (directory === undefined) {
            return { [SUBAGENT_FACE]: true, available: false, directory: emptyDirectory, load: noop, resolveText, select: unavailableSelect }
          }
          return {
            [SUBAGENT_FACE]: true,
            available: true,
            directory: directory.store,
            load: () => { directory.load().catch(() => { /* 错误落在目录 store 上 */ }) },
            resolveText,
            select: (selection) => directory.select(selection),
          }
        }

        /**
         * 影子条目组件：渲染原生座位组件，props 原样透传并补 renderSlot 替身。
         * 原生条目注册时序不保证：未就位时渲染 null，并订阅座位键的注册变更
         * 等它就位。
         */
        const Wrapper = (props) => {
          const [, force] = React.useReducer((tick) => tick + 1, 0)
          const native = findNativeEntry()
          React.useEffect(() => {
            // 在原生条目已就位时也监听卸载/替换，保持委托组件指向当前条目。
            if (typeof ctx.slots.subscribe === 'function') return ctx.slots.subscribe(SLOT, force)
            if (typeof ctx.on === 'function') {
              return ctx.on('slots/changed', (key) => { if (key === SLOT) force() })
            }
            return undefined
          }, [])
          if (native === undefined) return null
          let face = props
          const nativeInject = entryInject(native)
          if (props[DELEGATE] !== undefined && nativeInject !== undefined) {
            face = { ...nativeInject(props[DELEGATE]) }
          }
          const isSubagent = props[SUBAGENT_FACE] === true
          const originalT = typeof props.t === 'function' ? props.t : (key) => key
          const localizedT = (key, values) => {
            if (isSubagent && key === 'error.action' && typeof values?.message === 'string') {
              const separator = values.message.indexOf(':')
              const code = separator < 0 ? '' : values.message.slice(0, separator)
              if (code === 'gateway/internal' && values.message.includes('model selection could not be saved')) {
                return tSwitch(ERROR_LOCALE_KEYS[code])
              }
            }
            return originalT(key, values)
          }
          return h(native.component, {
            ...props,
            ...face,
            t: localizedT,
            renderSlot: (key, owner, opts) => opts?.fallback ?? null,
          })
        }

        // 连接重置与模型目录相关宿主事件：与原生目录同样的刷新时机。
        ctx.on('connection/reset', () => {
          catalog.resetGeneration()
          for (const { directory, invalidateSelection } of [...liveDirectories]) {
            invalidateSelection()
            directory.resetConnected()
          }
        })
        for (const event of [
          'llm/adapters-updated',
          'llm/models-updated',
          'settings/document-updated',
          'credentials/record-updated',
          'credentials/reference-updated',
        ]) {
          try {
            ctx.remote.$on(event, () => catalog.refresh())
          } catch {
            /* 事件不在转发白名单时跳过该刷新源 */
          }
        }

        // 插件卸载时回收全部会话目录
        ctx.effect(() => () => {
          for (const entry of [...liveDirectories]) {
            liveDirectories.delete(entry)
            try {
              entry.dispose()
            } catch {
              /* 尽力回收 */
            }
          }
        }, 'subagent-model-switch: directories')

        // 自有 Remote 命名空间就位后再注册影子座位，保证选择调用可达
        ctx.inject(['remote.subagentModel'], (scope) => {
          scope.slots.inject(SLOT, () => {
            try {
              return scope.slots.register({
                name: SLOT,
                priority: SHADOW_PRIORITY,
                locale: 'model',
                inject: injectFace,
              }, Wrapper)
            } catch (error) {
              console.error('[subagent-model-switch] seat registration failed', error)
              return () => {}
            }
          })
        })
      },
    }
  },
})
