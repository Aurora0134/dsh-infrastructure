window.__ModuleLoader__.load({
  id: '@aurora0/dsh-infrastructure-optimization',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const packageName = '@aurora0/dsh-infrastructure-optimization'
    const namespace = 'dshInfrastructure'
    const fields = [
      'creatorOverlay', 'subagentModelSwitching', 'directCommands',
      'idleCompactionModel', 'teamMemberRemoval',
    ]
    const dictionaries = {
      en: {
        creatorOverlay: 'Creator mode overlay',
        subagentModelSwitching: 'Subagent model switching',
        directCommands: 'Direct command execution',
        idleCompactionModel: 'Use the selected model for idle compaction',
        teamMemberRemoval: 'Remove team members',
      },
      zh: {
        creatorOverlay: '创造模式叠加',
        subagentModelSwitching: '子代理模型切换',
        directCommands: '命令直连执行',
        idleCompactionModel: '空闲压缩使用新模型',
        teamMemberRemoval: '移除团队成员',
      },
    }

    const styles = `
      .dsh-infrastructure-options {
        border: 1px solid var(--dsw-alias-border-l1);
        border-radius: 10px;
        color: var(--dsw-alias-label-primary);
        background: var(--dsw-alias-bg-layer-1);
      }
      .dsh-infrastructure-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        min-height: 44px;
        padding: 8px 12px;
        box-sizing: border-box;
      }
      .dsh-infrastructure-row + .dsh-infrastructure-row {
        border-top: 1px solid var(--dsw-alias-border-l1);
      }
      .dsh-infrastructure-switch {
        flex: 0 0 34px;
        width: 34px;
        height: 20px;
        border: 0;
        padding: 2px;
        border-radius: 10px;
        background: var(--dsw-alias-state-idle-primary);
        cursor: pointer;
      }
      .dsh-infrastructure-switch[aria-checked='true'] {
        background: var(--dsw-alias-brand-primary);
      }
      .dsh-infrastructure-switch:disabled { opacity: .55; cursor: default; }
      .dsh-infrastructure-switch:focus-visible {
        outline: 2px solid var(--dsw-alias-brand-primary);
        outline-offset: 2px;
      }
      .dsh-infrastructure-knob {
        display: block;
        width: 16px;
        height: 16px;
        border-radius: 50%;
        background: var(--dsw-alias-bg-base);
      }
      .dsh-infrastructure-switch[aria-checked='true'] .dsh-infrastructure-knob {
        transform: translateX(14px);
      }
      .dsh-infrastructure-error { color: var(--dsw-alias-state-error-primary); }
    `

    function createModuleOptions(form, statusText) {
      return function ModuleOptions({ t, view }) {
        const snapshot = React.useSyncExternalStore(
          (listener) => form.subscribe(listener), () => form.getSnapshot(),
        )
        const [saving, setSaving] = React.useState(false)
        const [failed, setFailed] = React.useState(false)
        const pending = React.useRef(false)
        const id = React.useId()

        async function toggle(field, enabled) {
          if (pending.current) return
          pending.current = true
          setSaving(true)
          setFailed(false)
          try {
            setFailed(!await form.mutate([{ op: 'set', path: [field], value: enabled }], snapshot.revision))
          } catch {
            setFailed(true)
          } finally {
            pending.current = false
            setSaving(false)
          }
        }

        if (view !== 'page') return null
        if (snapshot.status !== 'ready') {
          return h('p', { role: 'status' }, statusText(snapshot.status === 'loading' ? 'loading' : 'load.failed'))
        }
        return h(React.Fragment, null,
          h('style', null, styles),
          h('div', { className: 'dsh-infrastructure-options', 'aria-busy': saving }, fields.map((field) => {
            const enabled = snapshot.value?.[field] === true
            const labelId = id + '-' + field
            return h('div', { className: 'dsh-infrastructure-row', key: field },
              h('span', { id: labelId }, t(field)),
              h('button', {
                className: 'dsh-infrastructure-switch', type: 'button', role: 'switch',
                'aria-checked': enabled, 'aria-labelledby': labelId,
                disabled: saving || !snapshot.writable,
                onClick: () => { void toggle(field, !enabled) },
              }, h('span', { className: 'dsh-infrastructure-knob', 'aria-hidden': true })),
            )
          })),
          failed ? h('p', { className: 'dsh-infrastructure-error', role: 'alert' }, statusText('save') + ' — ' + statusText('retry')) : null,
        )
      }
    }

    function followModule(ctx, form, field, load) {
      let active
      let ready = false
      let disposed = false
      let wanted = false
      let tail = Promise.resolve()

      const update = () => {
        const state = form.getSnapshot()
        // Keep the current module through a settings mirror reconnect.
        if (state.status === 'loading') return
        const enable = state.status === 'ready' && state.value?.[field] === true
        if (ready && enable === wanted) return
        ready = true
        wanted = enable
        tail = tail.then(async () => {
          if (disposed) return
          if (!wanted) {
            await active?.dispose()
            active = undefined
            return
          }
          if (active !== undefined) return
          const plugin = await load()
          if (disposed || !wanted) return
          const mounted = ctx.plugin(plugin)
          try {
            active = await mounted
          } catch (error) {
            await mounted.dispose()
            throw error
          }
        }).catch((error) => {
          ready = false
          console.error('[dsh-infrastructure] Browser feature activation failed', field, error)
        })
      }

      return ctx.effect(() => {
        const unsubscribe = form.subscribe(update)
        update()
        return async () => {
          disposed = true
          unsubscribe()
          await tail
          await active?.dispose()
        }
      }, field)
    }

    return {
      inject: ['slots', 'locale', 'configForms'],
      apply(ctx) {
        const form = ctx.configForms.get('dsh-infrastructure')
        ctx.effect(() => ctx.locale.register(namespace, dictionaries), 'dsh-infrastructure: translations')
        const ModuleOptions = createModuleOptions(form, ctx.locale.bind('common'))
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config', key: packageName, locale: namespace,
        }, ModuleOptions))

        followModule(ctx, form, 'creatorOverlay', () => require.async('./client.creator-overlay.js'))
        followModule(ctx, form, 'subagentModelSwitching', () => require.async('./client.subagent-model-switch.js'))
      },
    }
  },
})
