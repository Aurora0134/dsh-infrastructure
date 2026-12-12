window.__ModuleLoader__.load({
  id: '@aurora0/dsh-infrastructure-optimization',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const packageName = '@aurora0/dsh-infrastructure-optimization'
    const namespace = 'dshInfrastructure'
    const fields = [
      'creatorOverlay', 'subagentModelSwitching', 'directCommands',
      'idleCompactionModel', 'teamMemberRemoval', 'sessionRollback',
      'subagentAllowlistLive', 'networkRecovery',
    ]
    const dictionaries = {
      en: {
        creatorOverlay: 'Creator mode overlay',
        'creatorOverlay.description': 'Adds a Creator toggle beside session mode; existing Creator sessions remain openable when off.',
        subagentModelSwitching: 'Subagent model switching',
        'subagentModelSwitching.description': 'Adds model selection to continuable subagent composers; changes apply to the next request.',
        directCommands: 'Direct command execution',
        'directCommands.description': 'Runs bash and pwsh with your account’s OS permissions, without OS shell confinement.',
        idleCompactionModel: 'Use the selected model for idle compaction',
        'idleCompactionModel.description': 'Uses a pending model selection when an idle session is compacted.',
        teamMemberRemoval: 'Remove team members',
        'teamMemberRemoval.description': 'Lets the team lead remove an idle teammate.',
        sessionRollback: 'Session rollback',
        'sessionRollback.description': 'Rolls back to a user message, removes later conversation, and restores supported file changes.',
        subagentAllowlistLive: 'Live subagent model choice',
        'subagentAllowlistLive.description': 'Applies saved subagent model choices to open conversations immediately.',
        networkRecovery: 'Network recovery',
        'networkRecovery.description': 'Keeps a model request waiting when the network or a gateway stops it being answered, and retries the same step once the connection returns.',
      },
      zh: {
        creatorOverlay: '创造模式叠加',
        'creatorOverlay.description': '在会话模式旁切换创造模式；关闭后仍可打开已有创造模式会话。',
        subagentModelSwitching: '子代理模型切换',
        'subagentModelSwitching.description': '在可续跑子代理会话的输入框中选择模型，新选择从下一次请求生效。',
        directCommands: '命令直连执行',
        'directCommands.description': 'bash 和 pwsh 以当前账户权限执行，不使用系统命令沙箱。',
        idleCompactionModel: '空闲压缩使用新模型',
        'idleCompactionModel.description': '空闲会话压缩时使用尚未应用的模型选择。',
        teamMemberRemoval: '移除团队成员',
        'teamMemberRemoval.description': '队长可移除空闲团队成员。',
        sessionRollback: '会话回退',
        'sessionRollback.description': '回退到指定用户消息，移除之后的对话并还原可恢复的文件改动。',
        subagentAllowlistLive: '子代理可选模型',
        'subagentAllowlistLive.description': '保存模型选择设置后，已打开会话中的子代理可选模型随即更新。',
        networkRecovery: '网络恢复',
        'networkRecovery.description': '模型请求因断网或网关失败未得到应答时保持等待，网络恢复后重发同一步。',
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
      .dsh-infrastructure-copy {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .dsh-infrastructure-label {
        font-size: 14px;
        line-height: 20px;
        font-weight: 500;
      }
      .dsh-infrastructure-description {
        font-size: 12px;
        line-height: 18px;
        color: var(--dsw-alias-label-secondary);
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
            const descriptionId = labelId + '-description'
            return h('div', { className: 'dsh-infrastructure-row', key: field },
              h('div', { className: 'dsh-infrastructure-copy' },
                h('span', { className: 'dsh-infrastructure-label', id: labelId }, t(field)),
                h('span', { className: 'dsh-infrastructure-description', id: descriptionId }, t(field + '.description')),
              ),
              h('button', {
                className: 'dsh-infrastructure-switch', type: 'button', role: 'switch',
                'aria-checked': enabled, 'aria-labelledby': labelId, 'aria-describedby': descriptionId,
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
        followModule(ctx, form, 'sessionRollback', () => require.async('./client.session-rollback.js'))
        followModule(ctx, form, 'networkRecovery', () => require.async('./client.network-recovery.js'))
      },
    }
  },
})
