/**
 * 在输入框右侧为可续传子代理追加原生 ModelSelect。
 * 子代理通过 subagentModel.selectModel 写会话记录而不激活代理；
 * 主会话的模型座位、菜单选项和 /model 均由 DSH 原生注册提供。
 *
 * 本文件是合并客户端包（@aurora0/dsh-infrastructure-optimization）的按需分块：主入口经
 * require.async('./client.subagent-model-switch.js') 取出插件对象再挂载，因此
 * 注册落在合并包 id 上；目录缓存与外域订阅都随插件停用整层回收。
 */

window.__ModuleLoader__.load({
  id: '@aurora0/dsh-infrastructure-optimization',
  chunk: 'client.subagent-model-switch.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    /** 基线表里的快照商店工厂；缺失时整个插件降级为不注册。 */
    const createSnapshotStore = safeRequire(require, '@deepseek-ai/dsh-client-store')?.createSnapshotStore
    /** 非基线包（dsh.client.external 声明）：复用其 ModelDirectory。 */
    const ModelDirectory = safeRequire(require, '@deepseek-ai/dsh-client-ui-model-selection/client')?.ModelDirectory

    /** 包名兼模块表 id。 */
    const PACKAGE = 'dsh-subagent-model-switch'
    const RIGHT_SLOT = 'conversation.input.right'
    const NATIVE_SLOT = 'conversation.input.model'
    const NATIVE_LABEL_SLOT = 'conversation.input.model.label'
    const NATIVE_OPTIONS_SLOT = 'conversation.input.model.options'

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

    function safeRequire(req, name) {
      try {
        return req(name)
      } catch {
        return undefined
      }
    }

    const carrierFailure = safeRequire(require, '@deepseek-ai/dsh-api-gateway/client')?.carrierFailure

    function messageOf(error) {
      try {
        return String(error instanceof Error ? error.message : error)
      } catch {
        return typeof error
      }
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
        if (typeof createSnapshotStore !== 'function' || typeof ModelDirectory !== 'function' || typeof carrierFailure !== 'function') {
          console.warn('[subagent-model-switch] required browser modules are unavailable; the subagent model seat stays off')
          return
        }

        // 自有 Remote 命名空间；随插件 fiber 卸载。
        ctx.plugin((owner) => owner.remote.$mount(CONTRIBUTION))

        const catalog = createCatalogShim(ctx)
        // 原生目录也在初始化时预载，使触发器立即显示该会话的当前模型。
        catalog.load().catch(() => { /* 错误由选择器打开后的重试提示呈现 */ })
        /** 目录以 SessionBinding 身份缓存，换代 binding 自动卸载旧实例。 */
        const directories = new WeakMap()
        const liveDirectories = new Set()

        /**
         * 惰性创建子代理会话的共享目录；没有 live 绑定时不显示选择器。
         */
        const directoryFor = (sessionId, selectModel) => {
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
                return selectModel(request).then((result) => {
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
            binding,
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

        const resolveText = (text) => ctx.locale.resolveText(text)
        // 原生条目拥有这两个独占的子槽声明；不要按注册顺序或优先级选组件。
        const getNativeModelSelect = () => ctx.slots.entries(NATIVE_SLOT).find((entry) => (
          typeof entry.component === 'function'
          && entry.children?.[NATIVE_LABEL_SLOT] !== undefined
          && entry.children?.[NATIVE_OPTIONS_SLOT] !== undefined
        ))?.component
        const subscribeNativeModel = (listener) => ctx.slots.subscribe(NATIVE_SLOT, listener)
        // 追加条目不拥有原生子槽。保留内置模型标签，不渲染主会话的菜单扩展。
        const renderSubagentModelSlot = (key, _owner, opts) => (
          key === NATIVE_LABEL_SLOT ? opts?.fallback ?? null : null
        )

        function ContinuableModelSelect({ sessionId, locked, t, selectModel }) {
          const ModelSelect = React.useSyncExternalStore(subscribeNativeModel, getNativeModelSelect)
          if (ModelSelect === undefined) return null
          const directory = directoryFor(sessionId, selectModel)
          if (directory === undefined) return null
          return h(ModelSelect, {
            locked,
            t,
            available: true,
            directory: directory.store,
            load: () => { directory.load().catch(() => { /* 错误落在目录 store 上 */ }) },
            resolveText,
            select: (selection) => directory.select(selection),
            renderSlot: renderSubagentModelSlot,
          })
        }

        function SubagentModelSelect({ sessionId, useSession, t, selectModel }) {
          // 右槽只有在有 input 时才渲染，且不透出 InputBar 的 inert 状态。
          // 与原生一样按 removed 锁定，不因发送中或业务 block 锁定选模。
          const locked = useSession((session) => (
            session.subagent?.address.mode === 'continuable' ? session.removed : undefined
          ))
          if (locked === undefined) return null
          return h(ContinuableModelSelect, { sessionId, locked, t, selectModel })
        }

        // 连接重置与模型目录相关宿主事件：与原生目录同样的刷新时机。
        ctx.on('connection/reset', () => {
          catalog.resetGeneration()
          for (const { directory, invalidateSelection } of [...liveDirectories]) {
            invalidateSelection()
            directory.resetConnected()
          }
        })
        const remoteEventDisposers = []
        // 先登记统一清理，再逐个订阅；某个事件注册失败不影响其余事件。
        ctx.effect(() => () => {
          for (const dispose of remoteEventDisposers.splice(0).reverse()) {
            try { dispose() } catch { /* 继续回收其余远程事件 */ }
          }
        }, 'subagent-model-switch: remote events')
        for (const event of [
          'llm/adapters-updated',
          'llm/models-updated',
          'settings/document-updated',
          'credentials/record-updated',
          'credentials/reference-updated',
        ]) {
          try {
            const dispose = ctx.remote.$on(event, () => catalog.refresh())
            if (typeof dispose === 'function') remoteEventDisposers.push(dispose)
          } catch {
            /* 事件不在转发白名单时跳过该刷新源 */
          }
        }

        // 插件卸载时回收全部会话目录
        ctx.effect(() => () => {
          for (const entry of [...liveDirectories]) {
            liveDirectories.delete(entry)
            // 卸载同样清掉按 binding 缓存的条目：插件停用后重开时，仍存活
            // 的会话绑定不得再取回一个已 dispose 的目录。
            directories.delete(entry.binding)
            try {
              entry.dispose()
            } catch {
              /* 尽力回收 */
            }
          }
        }, 'subagent-model-switch: directories')

        // 自有 Remote 命名空间就位后，在模型座位旁追加一个独立条目。
        ctx.inject(['remote.subagentModel'], (scope) => {
          const selectModel = async (request) => {
            try {
              return await scope.remote.subagentModel.selectModel(request)
            } catch (error) {
              return carrierFailure('subagentModel/selectModel', messageOf(error))
            }
          }
          // 可选滑块从官方服务取目录。只为可续传子代理返回上面同一个目录。
          scope.inject(['modelDirectories'], (models) => {
            const resolver = models.modelDirectories
            const original = resolver.directoryFor
            const descriptor = Object.getOwnPropertyDescriptor(resolver, 'directoryFor')
            function resolveDirectory(sessionId) {
              if (ctx.sessions.subagentAddress(sessionId)?.mode === 'continuable') {
                const directory = directoryFor(sessionId, selectModel)
                if (directory !== undefined) return directory
              }
              return original.call(this, sessionId)
            }
            models.effect(() => {
              Object.defineProperty(resolver, 'directoryFor', {
                configurable: true,
                writable: true,
                value: resolveDirectory,
              })
              return () => {
                if (Object.getOwnPropertyDescriptor(resolver, 'directoryFor')?.value !== resolveDirectory) return
                if (descriptor === undefined) delete resolver.directoryFor
                else Object.defineProperty(resolver, 'directoryFor', descriptor)
              }
            }, 'subagent-model-switch: shared model directory')
          })

          const InjectedSubagentModelSelect = (props) => h(SubagentModelSelect, { ...props, selectModel })
          scope.slots.inject(RIGHT_SLOT, () => scope.slots.register({
            name: RIGHT_SLOT,
            id: PACKAGE,
            locale: 'model',
          }, InjectedSubagentModelSelect))
        })
      },
    }
  },
})
